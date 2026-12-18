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

// Extra samples stay inside the isolated worker. A transient's AX tree may
// be the host window's, so use only its own window image and OCR boxes.
export async function inspectVisual(platform,frame,image,signal,origin,checkClick=false){
  const root=frame.root
  if(root.kind!=='window'||frame.partial||!matches(await platform.getFrontmost(signal),root))return
  const probe=await visualProbe(signal)
  const scope=await layers(probe,root)
  if(!scope||scope.blocked){frame.obstructed=true;return}
  const read=async (image,detail=false)=>{
    try{return await probe(detail?['ocr','detail']:['ocr'],raw(image))}
    catch{signal.throwIfAborted();check(false,'visual_ocr_failed')}
  }
  const session={scope,probe}
  let panel
  if(scope.layer){
    const look=await capture(platform,root,scope.layer.id,signal)
    check(same(bounds(look.window.framePoints),scope.layer.box),'overlay_changed')
    panel={size:sizeOf(look),image:imageOf(look)}
  }
  let alternateHash
  const inspectEditor=editorAllowed(frame)
  // Keep capture calls sequential. OCR and hashing only consume immutable
  // samples and can overlap the real time needed to see a blink cycle.
  const sample=async(samples,count)=>{
    for(let i=0;i<count;i++){
      if(i)await sleep(195,undefined,{signal})
      const next=await capture(platform,root,root.windowId,signal)
      check(same(sizeOf(next),frame.size)&&same(bounds(next.window.framePoints),scope.main.box),'target_changed')
      samples.push(imageOf(next))
    }
    return samples
  }
  const [rows,words,samples]=await Promise.all([
    panel?read(panel.image):[],inspectEditor?read(image,true):[],
    inspectEditor&&!checkClick?sample([image],5):undefined
  ])
  if(panel)frame.popup={rows:popupRows(rows,panel.size),scope,size:panel.size,hash:digest(panel.image.data)}
  if(inspectEditor){
    // The helper's default OCR language can omit non-Latin labels.
    const seen=frame.nodes.flatMap(n=>n.ocr)
    frame.nodes[0].ocr.unshift(...mergeWords(seen,words))
    if(samples&&editorAllowed(frame)){
      const args=['blink','detail',...(origin??[]).map(String)]
      const blink=()=>probe(args,JSON.stringify(samples.map(s=>s.data)))
      let caret=await blink()
      // A panel opening can delay the first blink. Extend the same
      // observation once, without a second model call or another click.
      if(!caret.box&&(panel||origin)){
        await sample(samples,2)
        caret=await blink()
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
      [digest(image.data),alternateHash].includes(digest(fresh.image.jpegBase64)),'visual_expired')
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
    check(same(bounds(look.window.framePoints),scope.layer.box)&&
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
