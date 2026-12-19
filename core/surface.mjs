import {canonicalAction,findShortcut,findWindow} from './action.mjs'
import {observationLayers,usableCaret,visualAction,searchFocus,queryMatch,searchSuggestions} from './visual.mjs'
import {digest,identity} from './frame-id.mjs'
export {digest,identity} from './frame-id.mjs'
import {requireThat as check} from './policy.mjs'
import {normal,rootKey,safeId} from './observe.mjs'
import {protectedApp} from './daily.mjs'

const clean=(s,n=256)=>String(s??'').replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,n)
const valid=s=>typeof s==='string'&&!s.includes('\0')&&s.length<=65536
const secret=/securetext|password|passcode|密码|验证码|private key|api[ _-]?key|one.time.code/i
const rect=r=>r&&[r.x,r.y,r.w,r.h].every(Number.isFinite)?[r.x,r.y,r.w,r.h].map(Math.round):undefined
function ocrWord({text,box}){
  const [x,y,w,h]=box??[]
  const center=w>0&&h>0?{x:x+Math.floor(w/2),y:y+Math.floor(h/2)}:undefined
  return {text:clean(text),box,center}
}

// A missing CG title can yield only the on-screen bonus (10) even
// when a standard AX main window matches the screen geometry exactly.
export function singleMain(d,q){
  const w=d.windows?.[0], b=w?.framePoints
  return q.kind==='window'&&!q.text&&q.pid&&q.pid===w?.pid&&q.bundleId===w?.bundleId&&
    d.totalMatches===1&&d.returned===1&&d.windows.length===1&&d.hasMore===false&&
    w.kind==='window'&&w.isMain===true&&w.isOnscreen===true&&w.isMinimized===false&&
    w.isModal===false&&w.sheetCount===0&&w.role==='AXWindow'&&w.subrole==='AXStandardWindow'&&
    w.pairing?.confidence==='low'&&w.pairing.score===10&&w.windowId>0&&
    b&&[b.x,b.y,b.w,b.h].every(Number.isFinite)&&b.w>=100&&b.h>=80?w:undefined
}

export async function verifyMain(w,front,probe,reading=false){
  const {pid,bundleId,windowId,framePoints:{x,y,w:width,h:height}}=w
  const matches=f=>f?.pid===pid&&f.bundleId===bundleId&&f.windowId===windowId
  if(!matches(await front()))return false
  const layers=await probe(['layers',String(pid),String(windowId)])
  const rows=reading?observationLayers(layers,w):layers
  const main=rows[0]
  if(rows.length!==1||main.id!==windowId||main.layer!==0||
    digest(main.box)!==digest([x,y,width,height]))return false
  const hit=await probe(['hit',String(windowId),String(pid),String(x+width/2),String(y+height/2)])
  return hit.hit===true&&matches(await front())
}

// @r and native refs belong to one helper. Never carry either across processes.
export function flowRoots(d,q){
  check((q.bundleId||q.app)&&Array.isArray(d.windows)&&d.returned===d.windows.length,'invalid_root')
  const seen=new Set()
  return d.windows.filter(w=>w.windowId>0).map(w=>{
    check(w.kind===q.kind&&safeId(w.bundleId)&&valid(w.app)&&valid(w.windowTitle)&&
      (!q.bundleId||q.bundleId===w.bundleId)&&(!q.app||normal(q.app)===normal(w.app))&&
      (!q.pid||q.pid===w.pid)&&[w.pid,w.windowId].every(n=>Number.isSafeInteger(n)&&n>0)&&
      /^@r\d+$/.test(w.windowRef)&&!seen.has(w.windowRef),'invalid_root')
    seen.add(w.windowRef)
    check(!protectedApp(w.app,w.bundleId),'protected_app')
    const reason=w.isMinimized?'window_minimized':w.isOnscreen!==true?'window_offscreen':
      w.browserUseAllowed===false?'browser_restricted':w.pairing?.confidence==='low'&&
        !(d.mainVerified===true&&singleMain(d,q)===w)?'window_uncertain':
      w.sheetCount?'sheet_present':undefined
    return {app:w.app,bundleId:w.bundleId,pid:w.pid,windowId:w.windowId,kind:w.kind,title:w.windowTitle,
      ref:w.windowRef,nativeWindowRef:w.nativeWindowRef,focused:w.isFocused===true,
      available:!reason,reason}
  })
}

// The model sees a paged view of visible content. Wire handles, helper logs,
// hidden values and offscreen descendants never go into that view.
export function surface(d,root,previous){
  check(d.status==='ok'&&d.target&&rootKey(d.target)===rootKey(root)&&
    /^@r\d+$/.test(d.target.windowRef)&&valid(d.target.windowTitle),'target_changed')
  const id=d.capture?.stateId
  check(safeId(id)&&id!==previous?.id&&(d.view==='full'||(d.view==='diff'&&previous&&d.baseStateId===previous.id)),'stale_state')
  const nodes=[],seen=new Set(),stack=[[d.outline?.root,undefined]]
  let partial=false,hidden=false
  while(stack.length){
    const [n,parent]=stack.pop()
    check(n&&/^@e\d+$/.test(n.ref)&&!seen.has(n.ref)&&Array.isArray(n.children)&&
      [n.role,n.subrole,n.title,n.description,n.identifier,n.value].every(valid)&&
      seen.size+stack.length+n.children.length<20000,'malformed_outline')
    seen.add(n.ref)
    if(n.offscreen){hidden=true;continue}
    const editable=n.isTextInput||n.canSetValue||/TextField|TextArea|ComboBox/.test(n.role)
    check(!secret.test(n.subrole)&&!secret.test(n.role)&&
      !(editable&&[n.identifier,n.title,n.description].some(v=>secret.test(v))),'protected_control')
    if(n.truncated)partial=true
    const role=n.role.replace(/^AX/,'')
    const label=n.title||n.description||''
    const disabled=n.enabled===false||n.isEnabled===false||n.disabled===true
    const can=disabled?[]:[n.canPress&&'press',n.canSetValue&&'setText',n.canScroll&&'scroll',n.isTextInput&&'typeText'].filter(Boolean)
    const ocr=(n.text??[]).filter(t=>valid(t.string)&&t.string).map(t=>({text:t.string,box:rect(t.rect)}))
    const row={ref:n.ref,role,disabled,expanded:n.expanded??n.isExpanded,selectable:n.actions?.includes('AXSelect')===true,subrole:n.subrole,parent,label,value:n.value,identifier:n.identifier,box:rect(n.rect),can,
      focus:n.focused===true,selected:n.selected===true||n.isSelected===true,picture:n.pictureOnly===true,ocr}
    nodes.push(row)
    for(let i=n.children.length-1;i>=0;i--)stack.push([n.children[i],n.ref])
  }
  const size=d.capture.width?[d.capture.width,d.capture.height]:nodes[0]?.box?.slice(2)??[]
  const target={...root,ref:d.target.windowRef,title:d.target.windowTitle}
  // AppKit lazily adds empty decoration groups under window buttons.
  // Keep them in the view, but only bind them when explicitly targeted.
  const stable=nodes.filter(n=>n.role!=='Group'||n.can.length||n.label||n.value||n.focus||n.ocr.length)
  return {root:target,id,nodes,size,partial,hidden,at:performance.now(),hash:digest([identity(target),stable,size,partial])}
}

export function page(frame,{query='',offset=0,textOffset=0}={}){
  check(Number.isSafeInteger(textOffset)&&textOffset>=0&&Number.isSafeInteger(offset)&&offset>=0,'invalid_offset')
  const needle=query&&normal(query)
  const matches=s=>normal(s).includes(needle)
  const items=query?frame.nodes.filter(n=>n.ref===query||matches(n.label)||matches(n.role)||
    matches(n.value)||matches(n.identifier)||n.ocr.some(t=>matches(t.text))):frame.nodes
  const controls=[]
  let budget=18000
  for(const n of items.slice(offset,offset+120)){
    const start=query===n.ref?textOffset:0
    const end=start+2048
    const row={ref:n.ref,role:n.role,parent:n.parent,label:clean(n.label.slice(start,end),2048)||undefined,
      value:n.value&&n.value!==n.label?n.value.slice(start,end):undefined,
      nextText:Math.max(n.label.length,n.value.length)>end?end:undefined,
      identifier:clean(n.identifier,100)||undefined,box:n.box,can:n.can.length?n.can:undefined,
      disabled:n.disabled||undefined,expanded:n.expanded,focus:n.focus||undefined,selected:n.selected||undefined,picture:n.picture||undefined,
      ocr:n.ocr.length?n.ocr.slice(0,80).map(ocrWord):undefined}
    budget-=JSON.stringify(row).length
    if(budget<0&&controls.length)break
    controls.push(row)
  }
  const next=offset+controls.length
  // Bind only complete, unique labels actually included in this page.
  // Numbering is local to this observation, never a native handle.
  if(frame.visual&&!frame.partial&&!frame.popup&&!frame.obstructed){
    const counts=new Map()
    for(const n of frame.nodes)for(const t of n.ocr)counts.set(t.text,(counts.get(t.text)??0)+1)
    let index=0
    for(const n of controls)for(const t of n.ocr??[]){
      if(t.center&&t.text.trim()&&counts.get(t.text)===1)t.ref='@t'+(++index)
    }
  }
  return {windowId:frame.root.windowId,title:clean(frame.root.title),size:frame.size,
    searchFocus:searchFocus(frame,controls),
    queryMatch:queryMatch(frame),
    visualFocus:usableCaret(frame)?{box:frame.caret.box,action:'visualType',
      uniformBox:frame.caret.uniformBox,
      evidence:frame.caret.uniformBox?'no_visible_text_near_caret':undefined,
      line:frame.caret.line?.slice(0,12).map(({text,box})=>({text:clean(text),box}))}:undefined,
    // Popup boxes belong to a separate scale and cannot be used as window
    // coordinates. Preserve reading order and keep native hit points local.
    popup:frame.popup?{items:frame.popup.rows.map(({ref,text})=>({ref,text,action:'click'}))}:undefined,
    overlayBlocked:frame.obstructed||undefined,
    partial:frame.partial,total:items.length,next:next<items.length?next:undefined,controls}
}

// A focused window is not the focused editor. Do not let the native driver
// redirect Unicode or editing keys to whichever child happens to receive them.
export function focusedEditor(frame,node){
  return !!node?.focus&&!node.picture&&!frame.partial&&node.can.includes('typeText')&&
    !['Window','Application','Dialog','Sheet'].includes(node.role)&&
    frame.nodes.filter(n=>n.focus&&n.can.includes('typeText')).length===1
}

export const needsDrive=action=>['click','moveMouse','scroll','drag'].includes(action)
export const actions=['visualType','press','click','setText','typeText','keypress','scroll','drag','moveMouse']

// A model-picked ref proves which node it chose, not which of two
// identically named editors the user meant. Count disabled peers too.
export function ambiguousField(frame,label){
  const name=normal(label??'')
  if(!name)return false
  let matches=0
  for(const n of frame.nodes){
    if(!['TextField','TextArea','ComboBox','SearchField'].includes(n.role)&&
      !n.can?.includes('setText')&&!n.can?.includes('typeText'))continue
    if(normal(n.label??'')===name&&++matches>1)return true
  }
  return false
}
// Reconstruct native arguments from a narrow typed vocabulary, never forward a
// model-provided stateId, delivery policy, script or backend request.
export function prepare(frame,a){
  // Private navigation only. The external action decoder excludes this op.
  if(a?.action==='confirmSearch'){
    check(searchSuggestions(frame,a.text),'need_visual_focus')
    return {action:'confirmSearch',text:a.text}
  }
  a=canonicalAction(a)
  check(actions.includes(a.action),'invalid_action')
  if(a.action==='keypress'&&a.ref===undefined&&findShortcut(a.keys))a={...a,ref:findWindow(frame)}
  const visual=visualAction(frame,a)
  if(visual)return visual
  check(!frame.popup&&!frame.obstructed,'overlay_present')
  const node=frame.nodes.find(n=>n.ref===a.ref)
  const ref=node?.ref
  if(a.ref!==undefined)check(ref,'missing_target')
  const point=p=>{
    check(frame.visual&&[p.x,p.y].every((v,i)=>Number.isFinite(v)&&v>=0&&v<frame.size[i]),'need_visual_point')
    return {x:p.x,y:p.y}
  }
  const action=a.action
  if(action==='press'){
    check(node?.can.includes(action)&&!node.picture,'not_pressable')
    return {action,ref}
  }
  if(action==='click'){
    const {button='left',clickCount=1}=a
    check(['left','middle','right'].includes(button)&&[1,2,3].includes(clickCount),'invalid_action')
    check(!ref||(a.x===undefined&&a.y===undefined),'invalid_action')
    if(ref&&(!node.can.includes('press')||clickCount!==1||button!=='left')){
      check(node.box,'missing_geometry')
      const [x,y,w,h]=node.box
      return {action,...point({x:x+w/2,y:y+h/2}),button,clickCount}
    }
    return {action,...(ref?{ref}:point(a)),button,clickCount}
  }
  if(action==='moveMouse')return {action,...point(a)}
  if(action==='drag'){
    check(Array.isArray(a.path)&&a.path.length>=2&&a.path.length<=256,'invalid_action')
    return {action,path:a.path.map(point)}
  }
  if(action==='scroll'){
    const {scrollX=0,scrollY=0}=a
    check([scrollX,scrollY].every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)&&(scrollX||scrollY),'invalid_action')
    if(ref)check(!node.picture&&a.x===undefined&&a.y===undefined,'invalid_action')
    return {action,...(ref?{ref}:point(a)),scrollX,scrollY}
  }
  check(ref&&!node.picture,'missing_target')
  if(action==='setText'||action==='typeText'||action==='keypress'&&node.can.includes('typeText'))
    check(!ambiguousField(frame,node.label),'ambiguous_target')
  if(action==='keypress'){
    check(Array.isArray(a.keys)&&a.keys.length&&a.keys.length<=8&&a.keys.every(k=>valid(k)&&k.length&&k.length<=32),'invalid_keys')
    const keys=a.keys.map(k=>k.trim().toLowerCase())
    const shortcut=keys.length>1&&['cmd','command','meta','ctrl','control'].some(k=>keys.includes(k))
    const editing=['a','v','x','z'].includes(keys.at(-1))&&shortcut
    if(editing||!shortcut||['return','enter','delete','backspace','forwarddelete'].includes(keys.at(-1)))
      check(node.focus&&!['Window','Application','Dialog','Sheet'].includes(node.role),'need_focused_control')
    return {action,ref,keys:a.keys}
  }
  if(action==='typeText'){
    check(focusedEditor(frame,node),'need_focused_editor')
    check(a.text?.length,'invalid_text')
  }
  check(valid(a.text)&&(action!=='setText'||node.can.includes(action)&&
    !['Window','Application','Dialog','Sheet'].includes(node.role)),'invalid_text')
  return {action,ref,text:a.text}
}
