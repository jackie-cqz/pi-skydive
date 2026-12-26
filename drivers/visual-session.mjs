import {slowProgress,extendProgress} from '../core/playback.mjs'
import {setTimeout as sleep} from 'node:timers/promises'
import {localPixels} from '../core/anchors.mjs'
import {transportControl} from '../core/native-view.mjs'
import {pixelTiles,visualProbe} from './local-preview.mjs'
import {digest} from '../core/surface.mjs'
import {atCaret,exactEcho,editorAllowed,exposedCaret,layerScope,observationLayers,mergeWords,popupRows,usableCaret} from '../core/visual.mjs'
import {Fault,requireThat as check} from '../core/policy.mjs'

const raw=image=>Buffer.from(image.data,'base64')
const matches=(f,r)=>f.pid===r.pid&&f.windowId===r.windowId&&f.bundleId===r.bundleId
const same=(a,b)=>digest(a)===digest(b)
const bounds=w=>[w.x,w.y,w.w,w.h]
const imageOf=look=>({data:look.image.jpegBase64})
const sizeOf=look=>[look.image.width,look.image.height]
const layers=(probe,r,reading=false)=>probe(['layers',String(r.pid),String(r.windowId)])
  .then(rows=>layerScope(reading?observationLayers(rows,r,reading===true?undefined:reading):rows,r))

async function capture(platform,root,id,signal){
  const look=await platform.observe({target:{pid:root.pid,windowId:id,rootRef:root.nativeWindowRef},
    readText:'never',maxDimension:1600,includeImage:true},{signal,timeoutMs:3500}).catch(error=>{
      signal.throwIfAborted()
      if(error instanceof Fault)throw error
      throw new Fault('capture_failed')
    })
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
export async function sampleBurst(samples,next,signal,limit=6,clock=performance.now.bind(performance),wait=sleep,ready=()=>false){
  const initial=samples[0].data,firstPass=samples.length===1&&limit===6
  let previous,changed=false
  while(samples.length<limit){
    if(previous!==undefined){
      const remaining=195-(clock()-previous)
      if(remaining>0)await wait(Math.ceil(remaining),undefined,{signal})
    }
    signal.throwIfAborted()
    if(ready())return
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
    async read(probe,signal,root,scope,image,hash,detail,size,bands=false){
      signal.throwIfAborted()
      const key=digest([root.bundleId,root.pid,root.windowId,scope,hash,size,bands])
      const slot=slots.get(detail)
      if(slot?.key===key)return structuredClone(slot.words)
      let words,regions
      const surface=digest([root.bundleId,root.pid,root.windowId,scope,size,bands])
      if(detail&&size){
        const previous=slot?.surface===surface?slot.regions??[]:[]
        const args=bands?['regions','bands']:['regions']
        const result=await probe([...args,...previous.map(t=>t.key)],raw(image)).catch(()=>null)
        signal.throwIfAborted()
        const expected=Math.ceil(Math.min(size[0],1600)/288)+(bands?Math.ceil(size[1]/320):0)
        if(result?.regions?.length===expected&&Array.isArray(result.words)){
          regions=result.regions.map((tile,i)=>{
            if(Array.isArray(tile.words))return tile
            check(tile.key&&tile.key===previous[i]?.key,'visual_ocr_failed')
            return previous[i]
          })
          words=result.words.concat(...regions.map(t=>t.words))
        }
      }
      words??=await probe(detail?['ocr','detail']:['ocr'],raw(image))
      signal.throwIfAborted()
      // Keep region references private even when a caller annotates a word.
      slots.set(detail,{key,surface,regions,words})
      return structuredClone(words)
    }
  }
}

// A moving bar can prove playback early. A stationary bar needs the
// full interval. Never replace a changed glyph with an older observation.
export async function sampleTransport(frame,first,take,signal,clock=()=>performance.now(),wait=sleep){
  const start=frame.at??clock()
  const sample=async deadline=>{
    const remaining=deadline-(clock()-start)
    if(remaining>0)await wait(Math.ceil(remaining),undefined,{signal})
    signal.throwIfAborted()
    const last=await take()
    signal.throwIfAborted()
    return last
  }
  if(first?.pause&&first.bars?.length===1){
    const early=await sample(280)
    if(!early?.pause||early.play||!same(first.pause,early.pause))return early
    if(transportControl({...frame,footer:[first,early]})?.label==='pause')return early
    // Extend only a plausible slow tick, never conflicting evidence.
    const [y,h,x]=first.bars[0],bar=early.bars?.[0]
    if(early.bars?.length!==1||bar[0]!==y||bar[1]!==h||bar[2]<x||bar[2]-x>=2)return early
  }
  return sample(710)
}

// Extra samples stay inside the isolated worker. A transient's AX tree may
// be the host window's, so use only its own window image and OCR boxes.
export async function inspectVisual(platform,frame,image,signal,{origin,checkClick,ocr,visualHash,metrics,sequence,queryText,probe,footer,mediaStage,statusProbe,native=false,iconScan}){
  const root=frame.root
  if(root.kind!=='window'||frame.partial)return
  const front=await platform.getFrontmost(signal)
  if(!matches(front,root)){
    if(native)frame.visualIssue='not_frontmost'
    if(sequence!==undefined)check(false,front.pid!==root.pid?'front_process_changed':front.windowId!==root.windowId?'front_window_changed':'front_bundle_changed')
    return
  }
  probe??=await visualProbe(signal)
  const scope=await layers(probe,root,true)
  if(!scope||scope.blocked){frame.obstructed=true;return}
  if(native)frame.pointSize=scope.main.box.slice(2)
  const read=async (image,hash,detail=false)=>{
    const start=performance.now()
    try{return await ocr.read(probe,signal,root,scope,image,hash,detail,frame.size,native&&detail)}
    catch{signal.throwIfAborted();check(false,'visual_ocr_failed')}
    finally{if(metrics)metrics.visualOCR=Math.max(metrics.visualOCR??0,performance.now()-start)}
  }
  const session={scope,probe}
  let panel,alternateHash
  const inspectEditor=!iconScan&&mediaStage!=='results'&&editorAllowed(frame)
  // A bound glyph is revalidated by shape, motion, local pixel tiles,
  // window and hit tests. Initial and successor views still carry OCR.
  // A focused semantic editor suppresses visual typing. The lookup still
  // needs independent title OCR to bind a read-only AX value to its page.
  const destination=sequence===3&&frame.nodes.some(n=>n.focus&&n.can.includes('typeText'))
  const needText=(inspectEditor||footer||destination)&&!(native&&iconScan==='verify'&&!scope.layer)
  const samples=(footer||inspectEditor)&&!checkClick?[image]:undefined
  const sample=async limit=>{
    const start=performance.now()
    await sampleBurst(samples,async()=>{
      const next=await capture(platform,root,root.windowId,signal)
      check(same(sizeOf(next),frame.size)&&same(bounds(next.window.framePoints),scope.main.box),'target_changed')
      return imageOf(next)
    },signal,limit,undefined,undefined,()=>!!frame.queryEcho)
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
  const status=async (img,reader=probe)=>{
    // Native observations already read the window once. Geometry and motion
    // don't require OCR on every overlapping strip of every sample.
    const result=await reader([native?'transport':'footer'],raw(img)).catch(()=>null)
    signal.throwIfAborted()
    if(Array.isArray(result?.bars)&&Array.isArray(result?.words))
      return {bars:result.bars,words:mergeWords([],result.words),play:result.play,pause:result.pause}
  }
  const initial=(mediaStage==='results'||native&&footer)&&!scope.layer?status(image,statusProbe):undefined
  let first
  const recognize=async()=>{
    const [words,rows,initialStatus]=await Promise.all([
      needText?read(image,visualHash,true):[],
      located.then(()=>panel?read(panel.image,panel.hash):[]),
      initial
    ])
    if(footer&&samples&&!panel&&(!mediaStage||mediaStage==='results')){
      first=initialStatus??await status(image)
      if(first)words.unshift(...first.words)
    }
    if(panel)frame.popup={rows:popupRows(rows,panel.size),scope,size:panel.size,hash:panel.hash}
    if(inspectEditor||footer||destination){
      const seen=frame.nodes.flatMap(n=>n.ocr)
      frame.nodes[0].ocr.unshift(...mergeWords(seen,words))
      if(sequence===2)frame.queryEcho=exactEcho(frame,origin,queryText)
    }
  }
  let shortBurst=false,noGlyph=false
  const [,endStatus]=await Promise.all([recognize(),samples&&located.then(async()=>{
    const glyph=native&&!inspectEditor&&initial?await initial:undefined
    if(iconScan==='locate'&&(panel||glyph&&(!glyph.pause&&!glyph.play||glyph.bars.length!==1))){
      noGlyph=true
      return
    }
    if(!panel&&(mediaStage==='results'||glyph?.bars.length===1&&(glyph.pause||glyph.play))){
      shortBurst=true
      // Progress needs two independently timed images, not a blink burst.
      // The second capture also rechecks the main window dimensions.
      const take=async()=>{
        const next=await capture(platform,root,root.windowId,signal)
        check(same(sizeOf(next),frame.size)&&same(bounds(next.window.framePoints),scope.main.box),'target_changed')
        samples.push(imageOf(next))
        return status(samples.at(-1),statusProbe)
      }
      if(native)return sampleTransport(frame,await initial,take,signal)
      await sleep(710,undefined,{signal})
      return take()
    }
    await sample(6)
  })])
  if(inspectEditor){
    if(samples&&!frame.queryEcho&&editorAllowed(frame)){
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
      if(!caret.box&&(panel||origin||mediaStage==='entry'||sequence===1||sequence===3)){
        // The extension starts a new burst. Space its first capture too,
        // otherwise fast helpers see virtually the same sixth frame twice.
        await sleep(145,undefined,{signal})
        await sample(8)
        caret=await detect()
      }
      if(caret.box&&await hitCaret(probe,root,caret.box,frame.size,scope)){
        const line=mergeWords([],caret.line??[])
        if(editorAllowed(frame,line)){
          frame.caret={box:caret.box,phases:caret.phases,searchStart:caret.searchStart===true,exposed:true,line,origin,oldPhases:caret.oldPhases}
          if(Number.isInteger(caret.lensStart))frame.caret.lensStart=caret.lensStart
          if(!line.length&&exposedCaret(caret.uniformBox,frame.size,scope))
            frame.caret.uniformBox=caret.uniformBox
          alternateHash=digest(samples[caret.alternate].data)
          session.alternateHash=alternateHash
          const toolbar={...frame,caret:{...frame.caret,line:[]}}
          if(mediaStage==='echo'&&origin&&queryText&&!atCaret(toolbar,queryText)){
            // The blinking end caret may merge with the last glyph. Only
            // use the exact query on the same line in its other phase.
            const other=await read(samples[caret.alternate],alternateHash,true)
            const hits=other.filter(t=>t.text===queryText&&Math.abs(t.box[0]-origin[0])<=origin[3]*.35&&
              atCaret({...toolbar,nodes:[{ocr:[t]}]},queryText))
            if(hits.length===1)frame.nodes[0].ocr.push(...mergeWords(frame.nodes.flatMap(n=>n.ocr),hits))
          }
          if(sequence===undefined&&!mediaStage)session.alternate=await pixelTiles(samples[caret.alternate],frame.size,signal)
        }
      }
    }
  }
  if(mediaStage==='echo'&&queryText&&origin&&atCaret(frame,queryText))frame.searchEcho=queryText
  if(mediaStage==='entry'&&!frame.caret?.searchStart&&samples&&!panel){
    first=await status(image)
    if(first)frame.nodes[0].ocr.push(...mergeWords(frame.nodes.flatMap(n=>n.ocr),first.words))
  }
  if(first&&samples.length>=(shortBurst?2:4)&&(native||first.bars.length&&first.words.length)){
    let last=endStatus??await status(samples.at(-1))
    if(slowProgress(first,last,frame.size[0])&&performance.now()-frame.at<2050){
      const left=1250-(performance.now()-frame.at)
      if(left>0)await sleep(Math.ceil(left),undefined,{signal})
      const look=await capture(platform,root,root.windowId,signal)
      check(same(sizeOf(look),frame.size)&&same(bounds(look.window.framePoints),scope.main.box),'target_changed')
      const extra=await status(imageOf(look),statusProbe)
      last=extendProgress(first,last,extra,frame.size[0])
    }
    if(last)frame.footer=[first,last]
    // Tiny footer labels can disappear in full-window OCR. The inset
    // pass uses the original image and its original coordinate system.
    if(native&&!iconScan&&!checkClick&&last&&(last.pause||last.play)&&
        !frame.nodes.some(n=>n.ocr.some(w=>w.box?.[1]>=frame.size[1]-100))){
      const inset=await probe(['footer'],raw(image)).catch(()=>null)
      signal.throwIfAborted()
      if(inset?.words?.length)frame.nodes[0].ocr.push(...mergeWords(frame.nodes.flatMap(n=>n.ocr),inset.words))
    }
  }
  if(native&&footer&&!panel&&!frame.footer&&!checkClick&&!noGlyph)frame.visualIssue='sampling_unavailable'
  await confirmScope(platform,probe,root,scope,signal,true)
  if(performance.now()-frame.at>=3500){
    // Model initialization can be slow. Renew only an identical view.
    const fresh=await capture(platform,root,root.windowId,signal)
    check(same(bounds(fresh.window.framePoints),scope.main.box)&&same(sizeOf(fresh),frame.size)&&
      [visualHash,alternateHash].includes(digest(fresh.image.jpegBase64)),'visual_expired')
    frame.at=performance.now()
  }
  return session
}

async function confirmScope(platform,probe,root,scope,signal,reading=false){
  const [current,front]=await Promise.all([layers(probe,root,reading),platform.getFrontmost(signal)])
  check(same(current,scope),'overlay_changed')
  check(matches(front,root),'focus_changed')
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
  check(session,'missing_visual_session')
  const {probe,scope}=session
  const typing=['visualType','confirmSearch'].includes(input.action)
  const caret=typing&&frame.caret?.box
  const point=caret?{size:frame.size,input:{x:caret[0],y:caret[1]+caret[3]/2},caret}:
    input.action==='click'&&!input.ref?{size:frame.size,input}:false
  await confirmScope(platform,probe,root,scope,signal,point)
  let look,action,target,params
  if(input.action==='visualType'||input.action==='confirmSearch'){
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
    if(!scope.layer)check((await probe(['hit',String(root.windowId),String(root.pid),
      ...exposedCaret(frame.caret.box,frame.size,scope).map(String)])).hit,'focus_obscured')
    if(input.action==='confirmSearch'){
      check(!scope.layer,'focus_obscured')
      action='keypress'
      params={keys:['return'],delivery:'pid'}
    }else{
      action='typeText'
      params={text:input.text,delivery:'pid'}
    }
  }else if(!input.ref&&input.action==='click'){
    check(!scope.layer&&!scope.blocked&&session.tiles&&input.button==='left'&&[1,2].includes(input.clickCount),'invalid_action')
    look=await capture(platform,root,root.windowId,signal)
    check(same(sizeOf(look),frame.size)&&same(bounds(look.window.framePoints),scope.main.box),'target_changed')
    const tiles=await pixelTiles(imageOf(look),frame.size,signal)
    check(localPixels({frame,tiles:session.tiles},{frame,tiles},input),'pixels_changed')
    const [left,top,width,height]=scope.main.box
    const hit=await probe(['hit',String(root.windowId),String(root.pid),
      String(left+input.x*width/frame.size[0]),String(top+input.y*height/frame.size[1])])
    check(hit.hit,'focus_obscured')
    target={x:input.x,y:input.y}
    action='click'
    params={button:'left',clickCount:input.clickCount,delivery:'hid'}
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
  await confirmScope(platform,probe,root,scope,signal,point)
  signal.throwIfAborted()
  return {action,lookId:look.lookId,pid:root.pid,policy:'foreground',target,params}
}
