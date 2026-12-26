import {confirmedTransition,uiTransition} from './ui-transition.mjs'
import {rebind,compatible} from './anchors.mjs'
import {page,identity,focusedEditor,prepare} from './surface.mjs'
import {digest} from './frame-id.mjs'
import {requireThat as check} from './policy.mjs'
import {canonicalAction,findShortcut} from './action.mjs'

const same=(a,b)=>digest(a)===digest(b)
const center=([x,y,w,h])=>({x:x+Math.floor(w/2),y:y+Math.floor(h/2)})
const contains=([x,y,w,h],p)=>p.x>=x&&p.y>=y&&p.x<x+w&&p.y<y+h

// Expose visible glyphs as controls, without guessing an intended action
// from the user's words. An animated bar alone never defines a target.
export function transportControl(frame){
  if(!frame.visual||frame.obstructed||frame.partial||frame.popup||frame.footer?.length!==2)return
  const [a,b]=frame.footer
  if(a.play&&a.pause||b.play&&b.pause)return
  const name=a.pause?'pause':'play',box=a[name]
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||
     !b[name]||!same(box,b[name])||a.bars.length!==1||b.bars.length!==1)return
  const [[y,h,start]]=a.bars,[[top,height,end]]=b.bars
  const [x,v,w,d]=box,[width,high]=frame.size
  if(y!==top||h!==height||x<width/4||x+w>width*.75||v<high-100||v+d>high||
    w<6||w>42||d<10||d>42||v<y+h||v-y>80||start<3||end>=width)return
  if(name==='pause'?(end-start<2||end-start>width*.06):end!==start)return
  return {ref:'@i1',role:'VisualIcon',label:name,input:{action:'click',ref:'@i1'},
    box,center:center(box),can:['click'],progress:[start,end]}
}

// An explicit AX action can shed visual evidence only if its target is
// a genuine named native control. Never convert coordinates or OCR refs.
export function semanticTarget(ticket,action){
  const f=ticket.frame
  if(!f.visual||f.partial||f.obstructed||f.popup||f.visualIssue||!/^@e\d+$/.test(action.ref)||
      !['press','setText'].includes(action.action)||!ticket.refs.has(action.ref))return
  const n=f.nodes.find(n=>n.ref===action.ref)
  if(!n||n.picture||n.disabled||!n.can.includes(action.action)||!(n.label||n.identifier)||
    f.nodes.some(x=>x.role==='WebArea'||x.picture))return
  if(action.action==='setText'&&n.role!=='TextField')return
  // Native AX boxes in a visual outline use screenshot pixels. Only use
  // the independently measured point size of THAT observation. Inferring
  // scale from the successor would hide an intervening window resize.
  const size=f.pointSize
  if(!size||size.length!==2||!size.every(v=>Number.isSafeInteger(v)&&v>0))return
  const scale=f.size[0]/size[0]
  if(!Number.isSafeInteger(scale)||scale<1||scale!==f.size[1]/size[1])return
  if(f.nodes.some(x=>x.box?.some(v=>v%scale!==0)))return
  const nodes=f.nodes.map(x=>({...x,box:x.box?.map(v=>v/scale),ocr:[]}))
  // Force normal re-binding on the complete projected tree. Never reuse
  // the pixel frame's hash or map a coordinate action across modes.
  return {...ticket,frame:{...f,visual:false,size,nodes,hash:digest(['points',size,f.hash])}}
}

export function needsVision(frame,query){
  if(frame.partial||frame.obstructed||frame.popup)return false
  const controls=frame.nodes.filter(n=>!n.disabled&&!n.picture&&
    !['Close','Minimize','Zoom','关闭','最小化','缩放'].includes(n.label))
  if(query)return !controls.some(n=>[n.ref,n.role,n.label,n.identifier,n.value].some(
    value=>value&&value.toLowerCase().includes(query.toLowerCase())))
  return !controls.some(n=>n.can.length&&(n.label||n.identifier||n.value||n.focus)&&
    !['Window','Application'].includes(n.role))
}

// Index only the controls already visible on the requested page. A match
// is evidence for the planner, never authorization or a chosen action.
const plain=s=>(s??'').normalize('NFC').trim().toLowerCase()
const fact=n=>JSON.stringify([n.role,n.label||'',n.value||''])
function evidence(data,userText,before){
  const text=plain(userText),rows=data.controls.filter(n=>!n.picture&&!n.nextText)
  const refs=items=>items.length?items.slice(0,12).map(n=>n.ref):undefined
  const mentioned=rows.filter(n=>{
    const label=plain(n.label)
    return label&&text.includes(label)
  })
  const collapsed=rows.filter(n=>n.expanded===false&&n.can?.includes('press'))
  const selected=rows.filter(n=>n.selected||n.role==='RadioButton'&&n.value==='1')
  const previous=before&&new Set(before.nodes.map(fact))
  const changed=previous?rows.filter(n=>['StaticText','Heading','Label','Header','text'].includes(n.role)&&
    (n.value||n.label)&&!previous.has(fact(n))):[]
  return {mentioned:refs(mentioned),collapsed:refs(collapsed),selected:refs(selected),newText:refs(changed)}
}

// Helper refs are ephemeral. Compare the visible hierarchy by page order,
// while retaining exact geometry, values, capabilities and image evidence.
function pageIdentity(frame,snapshot,request,visualHash){
  const positions=new Map(snapshot.controls.map((n,i)=>[n.ref,i]))
  const controls=snapshot.controls.map(({ref,parent,input,...n})=>[positions.get(parent)??parent,n])
  return digest([identity(frame.root),(request.query??'').normalize('NFKC').trim().toLowerCase(),request.offset??0,visualHash,
    {...snapshot,controls,editable:undefined}])
}

export function nativeView(sample,token,request={},userText='',before){
  const {frame}=sample
  const data=page(frame,request)
  const icon=transportControl(frame)
  if(!frame.visual&&!frame.partial&&!frame.obstructed){
    const fields=data.controls.filter(n=>n.can?.includes('setText')&&!n.picture&&n.label)
    if(fields.length)data.editable=fields.map(n=>n.ref)
  }
  const refs=new Set([...data.controls,...(data.popup?.items??[])].map(n=>n.ref))
  const words=new Map(data.controls.flatMap(n=>n.ocr??[]).filter(w=>w.ref).map(w=>[w.ref,w]))
  const ready=!frame.partial&&!frame.obstructed&&!frame.popup&&!frame.visualIssue
  const hints=ready?evidence(data,userText,before):{}
  // Only annotate targets present on this page. These are examples of
  // valid arguments, not grants to act or guesses about user intent.
  if(ready){
    for(const n of data.controls){
      if(!n.disabled&&!n.picture&&n.can?.includes('press')&&!n.can.includes('setText')&&!n.can.includes('typeText'))
        n.input={action:'press',ref:n.ref}
      else if(!n.disabled&&!n.picture&&n.can?.includes('setText')&&['TextField','TextArea','ComboBox'].includes(n.role))
        n.input={action:'setText',ref:n.ref}
      else if(!n.disabled&&!n.picture&&n.box&&n.label&&['Row','ListItem','Cell'].includes(n.role))
        n.input={action:'click',ref:n.ref}
      for(const word of n.ocr??[])if(word.ref)word.input={action:'click',ref:word.ref}
    }
  }
  if(!frame.obstructed&&!frame.partial)for(const item of data.popup?.items??[])
    item.input={action:'click',ref:item.ref}
  const snapshot={visual:frame.visual,visualIssue:frame.visualIssue,...(icon?{icons:[icon]}:{}),...data}
  const pageKey=ready&&(!frame.visual||sample.visualHash)?
    pageIdentity(frame,snapshot,request,sample.visualHash):undefined
  return {ticket:{...sample,refs,words,icon,token,pageKey,expires:performance.now()+30000},
    data:{stateId:token,...hints,...snapshot}}
}

// Resolve implicit text targets only from the visible, focused editor.
// Never convert a top-level window into a text target.
export function nativeAction(previous,input){
  // The planned interface accepts some legacy aliases. Native calls
  // must select the verb advertised for this class of visual target.
  if(/^@[itp]\d+$/.test(input?.ref))check(input.action==='click','invalid_action')
  const a=canonicalAction(input)
  check(!['navigate','confirmSearch'].includes(a.action),'invalid_action')
  if(a.ref==='@i1'){
    check(previous.icon&&a.action==='click'&&(a.clickCount??1)===1&&(a.button??'left')==='left'&&
      a.x===undefined&&a.y===undefined,'invalid_action')
    return {action:'click',...previous.icon.center}
  }
  if(!a.ref&&(a.action==='typeText'||a.action==='keypress'&&!findShortcut(a.keys))){
    const nodes=previous.frame.nodes.filter(n=>n.focus&&previous.refs.has(n.ref)&&
      !['Window','Application','Dialog','Sheet'].includes(n.role)&&!n.picture&&!n.disabled)
    if(nodes.length===1&&(a.action==='keypress'||focusedEditor(previous.frame,nodes[0])))return {...a,ref:nodes[0].ref}
    if(a.action==='typeText'&&previous.frame.caret)return {action:'visualType',text:a.text}
    check(false,'need_focused_control')
  }
  return a
}

export function nativeChange(before,after,a){
  if(!after||after.id===before.id||after.partial||after.obstructed||!same(identity(before.root),identity(after.root)))return
  if(a.action==='click'&&!a.ref){
    const icon=transportControl(before)
    if(icon&&contains(icon.box,a)){
      const next=transportControl(after)
      if(next&&next.label!==icon.label&&Math.hypot(next.center.x-icon.center.x,next.center.y-icon.center.y)<=4)
        return 'icon_changed'
      return
    }
    if(after.caret&&!before.caret&&Math.abs(a.y-after.caret.box[1])<=after.caret.box[3]*1.5&&
      Math.abs(a.x-after.caret.box[0])<=after.caret.box[3]*5)return 'caret_focused'
  }
  if(!['click','press'].includes(a.action))return
  const matches=before.nodes.filter(n=>a.ref?n.ref===a.ref:n.box&&contains(n.box,a)&&n.can.includes('press'))
  if(matches.length!==1)return
  const n=matches[0]
  const peers=after.nodes.filter(r=>r.role===n.role&&r.label===n.label&&r.identifier===n.identifier&&
    r.box&&n.box&&same(r.box,n.box))
  if(peers.length!==1)return
  const next=peers[0]
  if(['CheckBox','RadioButton','Switch'].includes(n.role)&&[n.value,next.value].sort().join(',')==='0,1')return 'value_changed'
  if(!n.selected&&next.selected)return 'selection_changed'
  if(typeof n.expanded==='boolean'&&next.expanded===!n.expanded)return 'expansion_changed'
  if(!n.focus&&focusedEditor(after,next))return 'editor_focused'
}

// Only the verified UI transition can release a reserved action. A receipt
// for a focus change says nothing about a business operation such as Send.
export function nativeEffects(effects,record){
  return {reserve(frame,a){
    const reservation=effects.reserve(frame,a)
    if(!reservation)return
    return {...reservation,
      candidate:after=>uiTransition(frame,after,a),
      corroborate:(first,last)=>confirmedTransition(frame,first,last,a),
      settle(after,receipt,proof){
      const change=proof??nativeChange(frame,after,a)
      if(change==='output_changed'){
        // A changed output proves only the UI result. Keep duplicate
        // protection for the original button and alternate commit routes.
        if(!reservation.confirmOutput())return false
        record(change)
        return true
      }
      if(change&&reservation.confirmUI()){
        record(change)
        return true
      }
      return reservation.settle(after,receipt)
    }}
  }}
}

// A semantic single click on a non-pressable item needs a real visual
// preflight. Compare in points and dispatch using only the fresh pixels.
export function pointTarget(source,current,a){
  const f=current.frame,old=source.frame
  check(a.action==='click'&&source.refs.has(a.ref)&&(a.clickCount??1)===1&&
    (a.button??'left')==='left'&&a.x===undefined&&a.y===undefined,'invalid_action')
  const n=old.nodes.find(x=>x.ref===a.ref)
  check(n?.box&&!n.disabled&&!n.picture&&n.label&&
    ['Row','Cell','ListItem','StaticText','Image','Icon','OutlineRow'].includes(n.role),'need_visual_point')
  check(!old.visual&&!old.popup&&!old.obstructed&&f.visual&&!f.popup&&!f.obstructed&&!f.visualIssue&&
    f.pointSize&&same(f.pointSize,old.size),'target_changed')
  const scale=f.size[0]/old.size[0]
  check(Number.isSafeInteger(scale)&&scale>0&&f.size[1]===old.size[1]*scale,'target_changed')
  const projected={...f,size:old.size,visual:false,nodes:f.nodes.map(x=>({...x,box:x.box?.map(v=>v/scale)}))}
  check(compatible(old,projected),'tree_changed')
  const fresh=rebind(old,projected,a.ref)
  check(fresh?.box&&fresh.box[2]>0&&fresh.box[3]>0,'target_changed')
  return prepare(f,{...a,ref:fresh.ref})
}
