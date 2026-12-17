import {setTimeout as sleep} from 'node:timers/promises'
import {pixelTiles,visualProbe} from './local-preview.mjs'
import {digest} from '../core/surface.mjs'
import {editorAllowed,layerScope,popupRows} from '../core/visual.mjs'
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

// Extra samples stay inside the isolated worker. A transient's AX tree may
// be the host window's, so use only its own window image and OCR boxes.
export async function inspectVisual(platform,frame,image,signal){
  const root=frame.root
  if(root.kind!=='window'||frame.partial||!matches(await platform.getFrontmost(signal),root))return
  const probe=await visualProbe(signal)
  const scope=await layers(probe,root)
  if(!scope||scope.blocked){frame.obstructed=true;return}
  const read=async image=>{
    try{return await probe(['ocr'],raw(image))}
    catch{signal.throwIfAborted();check(false,'visual_ocr_failed')}
  }
  const session={scope,probe}
  if(scope.layer){
    const look=await capture(platform,root,scope.layer.id,signal)
    check(same(bounds(look.window.framePoints),scope.layer.box),'overlay_changed')
    const size=sizeOf(look),layer=imageOf(look)
    const rows=popupRows(await read(layer),size)
    frame.popup={rows,scope,size,hash:digest(layer.data)}
  }
  if(editorAllowed(frame)){
    // The helper's default OCR language can omit non-Latin labels.
    const words=await read(image)
    if(words.length){
      const seen=frame.nodes.flatMap(n=>n.ocr)
      frame.nodes[0].ocr.push(...words.filter(t=>!seen.some(n=>n.box&&
        Math.abs(n.box[0]-t.box[0])<8&&Math.abs(n.box[1]-t.box[1])<8&&
        (n.text===t.text||!/[\p{Script=Han}]/u.test(t.text)))))
    }
    if(!frame.popup&&editorAllowed(frame)){
      const samples=[image]
      for(let i=0;i<5;i++){
        if(i)await sleep(195,undefined,{signal})
        const next=await capture(platform,root,root.windowId,signal)
        check(same(sizeOf(next),frame.size)&&same(bounds(next.window.framePoints),scope.main.box),'target_changed')
        samples.push(imageOf(next))
      }
      const caret=await probe(['blink'],JSON.stringify(samples.map(s=>s.data)))
      if(caret.box){
        frame.caret={box:caret.box,phases:caret.phases}
        session.alternate=await pixelTiles(samples[caret.alternate],frame.size,signal)
      }
    }
  }
  check(same(await layers(probe,root),scope),'overlay_changed')
  check(matches(await platform.getFrontmost(signal),root),'focus_changed')
  if(performance.now()-frame.at>=3500){
    // Model initialization can be slow. Renew only an identical view.
    const fresh=await capture(platform,root,root.windowId,signal)
    check(same(bounds(fresh.window.framePoints),scope.main.box)&&
      digest(fresh.image.jpegBase64)===digest(image.data),'visual_expired')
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
    check(frame.caret&&!scope.layer&&!scope.blocked,'need_visual_focus')
    look=await capture(platform,root,root.windowId,signal)
    check(same(sizeOf(look),frame.size)&&same(bounds(look.window.framePoints),scope.main.box),'target_changed')
    const [x,y,,h]=frame.caret.box
    const patch=await probe(['patch',...frame.caret.box.map(String)],raw(imageOf(look)))
    check(frame.caret.phases.includes(patch.value),'focus_changed')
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
