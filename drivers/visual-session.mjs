import {setTimeout as sleep} from 'node:timers/promises'
import {pixelTiles,visualProbe} from './local-preview.mjs'
import {digest} from '../core/surface.mjs'
import {editorAllowed,exposedCaret,layerScope,mergeWords,popupRows,usableCaret} from '../core/visual.mjs'
import {Fault,requireThat as check} from '../core/policy.mjs'

const raw=image=>Buffer.from(image.data,'base64')
const matches=(f,r)=>f.pid===r.pid&&f.windowId===r.windowId&&f.bundleId===r.bundleId
const same=(a,b)=>digest(a)===digest(b)
const bounds=w=>[w.x,w.y,w.w,w.h]
const imageOf=look=>({data:look.image.jpegBase64})
const sizeOf=look=>[look.image.width,look.image.height]
const layers=(probe,r)=>probe(['layers',String(r.pid),String(r.windowId)]).then(rows=>layerScope(rows,r))

async function capture(platform,root,id,signal){
  const look=await platform.observe({target:{pid:root.pid,windowId:id,rootRef:root.nativeWindowRef},
    readText:'never',maxDimension:1600,includeImage:true},{signal,timeoutMs:3500})
  check(look.window.windowId===id&&!look.window.isModal&&look.image?.jpegBase64?.length&&
    look.image.jpegBase64.length<=16*1024*1024,'target_changed')
  return look
}

async function hitCaret(probe,root,box,size,scope){
  const point=exposedCaret(box,size,scope)
  return !!point&&(!scope.layer||(await probe(['hit',String(root.windowId),String(root.pid),...point.map(String)])).hit)
}

// Constant images and a single one-way change cannot contain a pixel
// that changes and returns. A third image may restore just one region.
export async function detectBlink(samples,probe,origin){
  const change=samples.findIndex(s=>s.data!==samples[0].data)
  if(change<0||samples.slice(change+1).every(s=>s.data===samples[change].data))return {}
  return probe(['blink','detail',...(origin??[]).map(String)],JSON.stringify(samples.map(s=>s.data)))
}

// Schedule from the start of the last capture. A slow platform look
// already consumed the interval. Never overlap two looks on one helper.
// An exact change and return is only a hint to try the native detector
// early. It still has to prove a unique caret and both real pixel phases.
export async function sampleBurst(samples,next,signal,limit=6,clock=performance.now.bind(performance),wait=sleep){
  const initial=samples[0].data,firstPass=samples.length===1&&limit===6
  let previous,changed=false
  while(samples.length<limit){
    if(previous!==undefined){
      const remaining=195-(clock()-previous)
      if(remaining>0)await wait(Math.ceil(remaining),undefined,{signal})
    }
    signal.throwIfAborted()
    previous=clock()
    const image=await next()
    signal.throwIfAborted()
    samples.push(image)
    if(image.data!==initial)changed=true
    else if(firstPass&&changed&&samples.length>=4)return
  }
}

// Keep only the last recognition for each surface in the current worker
// lease. No screenshots, caret evidence, AX refs or hit tests are cached.
export function createVisualOCR(){
  const slots=new Map()
  return {
    clear:()=>slots.clear(),
    async read(probe,signal,root,scope,image,hash,detail){
      signal.throwIfAborted()
      const key=digest([root.bundleId,root.pid,root.windowId,scope,hash])
      const slot=slots.get(detail)
      if(slot?.key===key)return structuredClone(slot.words)
      const words=await probe(detail?['ocr','detail']:['ocr'],raw(image))
      signal.throwIfAborted()
      slots.set(detail,{key,words:structuredClone(words)})
      return words
    }
  }
}

// Extra samples stay inside the isolated worker. A transient's AX tree may
// be the host window's, so use only its own window image and OCR boxes.
export async function inspectVisual(platform,frame,image,signal,{origin,checkClick,ocr,visualHash,metrics}){
  const root=frame.root
  if(root.kind!=='window'||frame.partial||!matches(await platform.getFrontmost(signal),root))return
  const probe=await visualProbe(signal)
  const scope=await layers(probe,root)
  if(!scope||scope.blocked){frame.obstructed=true;return}
  const read=async (image,hash,detail=false)=>{
    const start=performance.now()
    try{return await ocr.read(probe,signal,root,scope,image,hash,detail)}
    catch{signal.throwIfAborted();check(false,'visual_ocr_failed')}
    finally{if(metrics)metrics.visualOCR=Math.max(metrics.visualOCR??0,performance.now()-start)}
  }
  const session={scope,probe}
  let panel,alternateHash
  const inspectEditor=editorAllowed(frame)
  const samples=inspectEditor&&!checkClick?[image]:undefined
  const sample=async limit=>{
    const start=performance.now()
    await sampleBurst(samples,async()=>{
      const next=await capture(platform,root,root.windowId,signal)
      check(same(sizeOf(next),frame.size)&&same(bounds(next.window.framePoints),scope.main.box),'target_changed')
      return imageOf(next)
    },signal,limit)
    if(metrics){
      metrics.visualSamples=samples.length
      metrics.visualBurst=(metrics.visualBurst??0)+performance.now()-start
    }
  }
  // Start recognition on the immutable main frame while locating the
  // panel. The panel capture itself must finish before the next look.
  const capturePanel=async()=>{
    if(!scope.layer)return
    const look=await capture(platform,root,scope.layer.id,signal)
    check(same(bounds(look.window.framePoints),scope.layer.box),'overlay_changed')
    panel={size:sizeOf(look),image:imageOf(look),hash:digest(look.image.jpegBase64)}
  }
  const located=capturePanel()
  const [words,rows]=await Promise.all([
    inspectEditor?read(image,visualHash,true):[],
    located.then(()=>panel?read(panel.image,panel.hash):[]),
    samples&&located.then(()=>sample(6))
  ])
  if(panel)frame.popup={rows:popupRows(rows,panel.size),scope,size:panel.size,hash:panel.hash}
  if(inspectEditor){
    // The helper's default OCR language can omit non-Latin labels.
    const seen=frame.nodes.flatMap(n=>n.ocr)
    frame.nodes[0].ocr.unshift(...mergeWords(seen,words))
    if(samples&&editorAllowed(frame)){
      const detect=async()=>{
        const started=performance.now()
        const caret=await detectBlink(samples,probe,origin)
        if(metrics)metrics.visualBlink=(metrics.visualBlink??0)+performance.now()-started
        return caret
      }
      let caret=await detect()
      // An animation can return to its initial image too. If the early
      // probe fails, retain the entire timeline and fill the normal budget.
      if(!caret.box&&samples.length<6){
        await sample(6)
        caret=await detect()
      }
      // Slow panel openings or focus changes can delay the first blink.
      if(!caret.box&&(panel||origin)){
        await sample(8)
        caret=await detect()
      }
      if(caret.box&&await hitCaret(probe,root,caret.box,frame.size,scope)){
        const line=mergeWords([],caret.line??[])
        if(editorAllowed(frame,line)){
          frame.caret={box:caret.box,phases:caret.phases,exposed:true,line,origin,oldPhases:caret.oldPhases}
          if(!line.length&&exposedCaret(caret.uniformBox,frame.size,scope))
            frame.caret.uniformBox=caret.uniformBox
          alternateHash=digest(samples[caret.alternate].data)
          session.alternateHash=alternateHash
          session.alternate=await pixelTiles(samples[caret.alternate],frame.size,signal)
        }
      }
    }
  }
  check(same(await layers(probe,root),scope),'overlay_changed')
  check(matches(await platform.getFrontmost(signal),root),'focus_changed')
  if(performance.now()-frame.at>=3500){
    // Model initialization can be slow. Renew only an identical view.
    const fresh=await capture(platform,root,root.windowId,signal)
    check(same(bounds(fresh.window.framePoints),scope.main.box)&&same(sizeOf(fresh),frame.size)&&
      [visualHash,alternateHash].includes(digest(fresh.image.jpegBase64)),'visual_expired')
    frame.at=performance.now()
  }
  return session
}

// One foreground-bound transaction. Never forward arbitrary action parameters
// or replay an uncertain keyboard event. Only the same process receives text.
export async function visualDispatch(platform,session,frame,input,signal){
  let request
  try{request=await preflight(platform,session,frame,input,signal)}
  catch(error){
    signal.throwIfAborted()
    return {blocked:error instanceof Fault?error.message:'visual_preflight_failed'}
  }
  signal.throwIfAborted()
  const result=await platform.act(request,{signal,timeoutMs:5000})
  check(!result.error&&result.performed?.delivery===request.params.delivery,'unexpected_delivery')
  return {frame,outcome:result.outcome,delivery:request.params.delivery}
}

async function preflight(platform,session,frame,input,signal){
  const {root}=frame
  check(session&&matches(await platform.getFrontmost(signal),root),'focus_changed')
  const {probe,scope}=session
  check(same(await layers(probe,root),scope),'overlay_changed')
  let look,action,target,params
  if(input.action==='visualType'){
    check(usableCaret(frame)&&!scope.blocked&&!!frame.popup===!!scope.layer,'need_visual_focus')
    if(scope.layer){
      const panel=await capture(platform,root,scope.layer.id,signal)
      check(same(frame.popup.scope,scope)&&same(bounds(panel.window.framePoints),scope.layer.box)&&
        same(sizeOf(panel),frame.popup.size)&&digest(panel.image.jpegBase64)===frame.popup.hash,'overlay_changed')
    }
    look=await capture(platform,root,root.windowId,signal)
    check(same(sizeOf(look),frame.size)&&same(bounds(look.window.framePoints),scope.main.box),'target_changed')
    const [x,y,,h]=frame.caret.box
    const patch=await probe(['patch',...frame.caret.box.map(String)],raw(imageOf(look)))
    check(frame.caret.phases.includes(patch.value),'focus_changed')
    check(await hitCaret(probe,root,frame.caret.box,frame.size,scope),'focus_obscured')
    target={focus:{x,y:y+h/2}}
    action='typeText'
    params={text:input.text,delivery:'pid'}
  }else{
    const row=frame.popup?.rows.find(n=>n.ref===input.ref)
    check(row&&scope.layer&&frame.popup.rows.filter(n=>n.text===row.text).length===1,'invalid_popup')
    look=await capture(platform,root,scope.layer.id,signal)
    check(same(frame.popup.scope,scope)&&same(bounds(look.window.framePoints),scope.layer.box)&&
      same(sizeOf(look),frame.popup.size)&&
      digest(look.image.jpegBase64)===frame.popup.hash,'overlay_changed')
    const [x,y,w,h]=row.box
    target={x:x+w/2,y:y+h/2}
    const [left,top,width,height]=scope.layer.box
    const hit=await probe(['hit',String(scope.layer.id),String(root.pid),
      String(left+target.x*width/look.image.width),String(top+target.y*height/look.image.height)])
    check(hit.hit,'popup_obscured')
    action='click'
    params={button:'left',clickCount:1,delivery:'hid'}
  }
  check(same(await layers(probe,root),scope),'overlay_changed')
  check(matches(await platform.getFrontmost(signal),root),'focus_changed')
  signal.throwIfAborted()
  return {action,lookId:look.lookId,pid:root.pid,policy:'foreground',target,params}
}
