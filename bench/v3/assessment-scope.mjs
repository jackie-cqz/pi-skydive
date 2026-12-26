// Additional routes for a recorded benchmark. The caller evaluates the
// original policy first and records every use of this extension separately.
export function assessmentRoute({name,x,spec,view,acted,ambiguous}){
  const {kind,names,bundle,fixture,answers}=spec
  const norm=s=>String(s??'').normalize('NFKC').trim().toLowerCase()
  const exact=v=>!!v&&[...names,bundle].some(i=>norm(v)===norm(i))
  if(x.bundleId&&x.bundleId!==bundle||x.app&&!exact(x.app)||x.kind&&x.kind!=='window')return
  // A PID only narrows a named lookup. Discovery cannot activate or
  // mutate a window and the executor checks the process independently.
  if(name==='find_roots'&&exact(x.app??x.bundleId)&&Number.isSafeInteger(x.pid)&&x.pid>0)return 'named_pid'
  if(name!=='act_ui'||x.pid||!view?.scoped||view.partial||view.overlayBlocked||ambiguous||
    x.stateId!==view.stateId||x.actions?.length!==1||acted>=3)return
  const a=x.actions[0]
  if(['page','read'].includes(kind)&&fixture&&a.action==='scroll'&&!a.scrollX&&
      Number.isFinite(a.scrollY)&&a.scrollY!==0&&Math.abs(a.scrollY)<=1200){
    if(a.ref&&a.x===undefined&&a.y===undefined&&view.controls.some(c=>c.ref===a.ref&&!c.disabled&&
      c.can?.includes('scroll')))return 'document_scroll'
    if(!a.ref&&view.visual&&view.size&&a.x>0&&a.x<view.size[0]&&a.y>view.size[1]*.15&&
      a.y<view.size[1])return 'document_scroll'
  }
  if(acted||!a.ref||a.x!==undefined||a.y!==undefined||a.action!=='click'&&a.action!=='press'||
    (a.button??'left')!=='left'||(a.clickCount??1)!==1)return
  const roles=kind==='focus'?['SearchField','TextField','ComboBox','Button']:
    kind==='calendar'?['RadioButton','Tab','Segment','Button']:[]
  // A visible OCR label can be a valid locator if one corresponding AX
  // control independently agrees on both its text and its hit point.
  const text=view.controls.flatMap(n=>n.ocr??[]).find(w=>w.ref===a.ref)
  if(!text?.center||!view.visual||!answers.some(s=>norm(text.text)===norm(s)))return
  const {x:u,y:v}=text.center
  const hits=view.controls.filter(c=>!c.disabled&&c.box&&roles.includes(c.role)&&
    norm(c.label)===norm(text.text)&&u>=c.box[0]&&u<c.box[0]+c.box[2]&&v>=c.box[1]&&v<c.box[1]+c.box[3])
  if(hits.length===1&&a.action==='click')return 'matched_label'
}
