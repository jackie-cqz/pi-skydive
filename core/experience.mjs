import { requireThat } from './policy.mjs'
import { rootKey } from './observe.mjs'
import { digest } from './office.mjs'

export function imagePolicy({mode='semantic',model,consent={},capabilities={}}={}) {
  requireThat(['semantic','visual','fused','screenOnly'].includes(mode),'invalid_mode')
  if(mode==='semantic') return {capture:false,ocr:false,send:false,retain:false}
  requireThat(consent.capture===true && capabilities.windowOnly===true,'no_image_permission')
  if(mode==='screenOnly')requireThat(capabilities.noAX===true,'screen_only_unverified')
  const send=consent.send===true && model?.input?.includes('image')===true &&
    capabilities.cropped===true && capabilities.redacted===true
  return {capture:true,send,ocr:consent.ocr===true && capabilities.localOCR===true,retain:false}
}
const finite=(...v)=>v.every(Number.isFinite)
const inside=(r,width,height)=>r && finite(r.x,r.y,r.width,r.height,width,height) &&
  r.x>=0 && r.y>=0 && r.width>0 && r.height>0 && r.x+r.width<=width && r.y+r.height<=height

// Display coordinates never leave this module. All actions use screenshot
// pixels relative to the original, uncropped window.
export function projectMarker(snapshot,current,box,now) {
  requireThat(snapshot.windowOnly===true && snapshot.stateId && snapshot.stateId===current.stateId &&
    snapshot.screen!=null && Number.isFinite(snapshot.at) && Number.isFinite(now) &&
    rootKey(snapshot.root)===rootKey(current.root) && snapshot.screen===current.screen &&
    snapshot.scale===current.scale && snapshot.scale>0 && snapshot.scale<=4 &&
    ['x','y','width','height'].every(k=>Number.isFinite(snapshot.bounds[k])&&snapshot.bounds[k]===current.bounds[k]) &&
    now>=snapshot.at && now-snapshot.at<=500 && current.obscured===false,'stale_geometry')
  const {width,height,scale,crop}=snapshot
  requireThat(width===Math.round(snapshot.bounds.width*scale) && height===Math.round(snapshot.bounds.height*scale) &&
    inside(crop,width,height) && inside(box,crop.width,crop.height),'invalid_geometry')
  return {x:Math.floor(crop.x+box.x+box.width/2),y:Math.floor(crop.y+box.y+box.height/2)}
}

// Local test vectors only. No tool invocation and no global keyboard or
// pointer fallback. Point boxes are taken from the same approved crop.
export function inputProbe({action,snapshot,current,boxes=[],node,key,text,now,mode}) {
  requireThat(mode==='drive' && current?.front===true && snapshot?.root &&
    rootKey(snapshot.root)===rootKey(current.root) && snapshot.stateId &&
    snapshot.stateId===current.stateId && Number.isFinite(snapshot.at) &&
    now>=snapshot.at && now-snapshot.at<=500,'stale_input')
  if(['click','moveMouse','drag'].includes(action)) {
    requireThat(action==='drag'?boxes.length>=2 && boxes.length<=16:boxes.length===1,'invalid_path')
    const path=Array.from(boxes,b=>projectMarker(snapshot,current,b,now))
    return action==='drag'?{action,path}:{action,...path[0]}
  }
  requireThat(['keypress','typeText'].includes(action),'unsupported_action')
  requireThat(node && current.nodes?.includes(node) && node.focused && node.visible && node.canSet &&
    ['field','document'].includes(node.role) && /^@e\d+$/.test(node.ref),'unproven_focus')
  if(action==='keypress') {
    requireThat(['left','right','up','down'].includes(key),'unsupported_key')
    return {action,ref:node.ref,keys:[key]}
  }
  requireThat(typeof text==='string' && text.length>0 && text.length<=1024 &&
    !/[\p{Cc}\p{Cf}]/u.test(node.role==='document'?text.replace(/\r?\n/g,''):text),'unsupported_text')
  return {action,ref:node.ref,text}
}

// Static guide. Use a local, already redacted thumbnail supplied by the UI.
// No label text or window title becomes markup.
export function guide(snapshot,current,boxes,now) {
  const {crop,thumbnail}=snapshot
  requireThat(snapshot.redacted===true && /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(thumbnail) &&
    thumbnail.length<=2000000 && boxes.length>0 && boxes.length<=24,'invalid_guide')
  const missing=[]
  const items=boxes.map((box,i)=>{
    if(!box){missing.push(i+1);return ''}
    projectMarker(snapshot,current,box,now)
    return '<rect x="'+box.x+'" y="'+box.y+'" width="'+box.width+'" height="'+box.height+
      '" fill="none" stroke="#ff5800" stroke-width="3"/><text x="'+box.x+'" y="'+(box.y+15)+'">'+(i+1)+'</text>'
  })
  requireThat(missing.length<boxes.length,'missing_markers')
  return {svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+crop.width+' '+crop.height+'">'+
    '<image width="100%" height="100%" href="'+thumbnail+'"/>'+items.join('')+'</svg>',missing}
}

export function checkBackground(before,after,execution) {
  requireThat(execution?.delivery==='ax' && !execution.backgroundAttempt && execution.outcome==='worked',
    'foreground_fallback')
  for(const key of ['frontPID','focus','selection','cursor','pointer','clipboardDigest','editorDigest']) {
    requireThat(before[key]!=null && after[key]!=null && digest(before[key])===digest(after[key]),'background_interference')
  }
  return true
}

export function voiceDraft() {
  let turn=0,phase='idle',draft
  const cancel=()=>{turn++;draft=undefined;phase='idle'}
  return {
    start({mic,transcription,root}) {
      requireThat(phase==='idle' && mic && transcription && root,'voice_denied')
      phase='recording';draft={target:rootKey(root)};return ++turn
    },
    release(id) {
      requireThat(turn===id && phase==='recording','stale_voice')
      phase='transcribing'
    },
    finish(id,text) {
      requireThat(turn===id && phase==='transcribing' && typeof text==='string' &&
        text.trim() && text.length<=1024 && !/[\p{Cf}\p{Cc}]/u.test(text),'invalid_transcript')
      phase='review';draft.text=text
      return text
    },
    confirm(id,root,approved) {
      requireThat(turn===id && phase==='review','stale_voice')
      const saved=draft
      cancel()
      requireThat(approved===true && saved.target===rootKey(root),'voice_cancelled')
      return saved.text
    },cancel
  }
}
