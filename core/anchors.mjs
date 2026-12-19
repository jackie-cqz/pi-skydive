import {sameCaret} from './visual.mjs'
import {digest,identity} from './surface.mjs'

const same=(a,b)=>digest(a)===digest(b)
// Only finalized IPC observations are eligible. Derived frames (filtered
// lists, expected values, focus changes) never inherit the original index.
const indexes=new WeakMap()
export function indexFrame(frame){
  if(indexes.has(frame))return
  for(const n of frame.nodes){
    if(n.box)Object.freeze(n.box)
    Object.freeze(n.can)
    Object.freeze(n)
  }
  Object.freeze(frame.nodes)
  Object.freeze(frame.root)
  Object.freeze(frame.size)
  Object.freeze(frame)
  indexes.set(frame,{})
}

// Cache derived values only for observations finalized by indexFrame.
// A frozen-looking clone or an identical stateId does not qualify.
export function perFrame(compute){
  const results=new WeakMap()
  return frame=>{
    if(!indexes.has(frame))return compute(frame)
    if(!results.has(frame))results.set(frame,compute(frame))
    return results.get(frame)
  }
}

function pathsFor(frame){
  const index=indexes.get(frame)
  if(!index||index.paths)return index
  const keys=new Map(),paths=new Map(),refs=new Map()
  // surface() emits unique refs and parents before children.
  for(const n of frame.nodes){
    const key=digest([keys.get(n.parent)??'',n.role,n.identifier,n.label])
    keys.set(n.ref,key)
    refs.set(n.ref,n)
    // A third duplicate must not turn an ambiguous path back into a match.
    paths.set(key,paths.has(key)?undefined:n)
  }
  Object.assign(index,{keys,paths,refs})
  return index
}

const shape=n=>[n.role,n.subrole,n.identifier,n.label,n.value,n.focus,n.selected,n.can,n.disabled,n.picture,n.box]
const scoped=perFrame(frame=>frame.nodes.filter(n=>n.focus||n.selected||n.can.includes('setText')||n.can.includes('typeText')||
  /^(Sheet|Dialog|Menu|Popover|Drawer|Alert|Heading|Header|TabGroup|Toolbar)$/.test(n.role)))

export function compatible(before,now,expected){
  // Ordinary editable values are not subject evidence. Project them only
  // into the control comparison. Selected fields also contribute to facts,
  // so keep the full comparison in that case.
  const controls=scoped(before)
  const project=n=>expected?.has(n.ref)?{...n,value:expected.get(n.ref)}:n
  if(expected&&controls.some(n=>expected.has(n.ref)&&(n.role!=='TextField'||n.selected)))
    return compatible({...before,nodes:before.nodes.map(project)},now)
  return sameSubject(before,now)&&!before.partial&&!now.partial&&same(identity(before.root),identity(now.root))&&
    same(before.size,now.size)&&same(controls.map(n=>shape(project(n))),scoped(now).map(shape))
}

function withFocus(frame,nodes){
  const adjusted={...frame,nodes}
  if(indexes.has(frame))indexFrame(adjusted)
  return adjusted
}

// AppKit resigns the first responder while a window is hidden. Permit only
// the loss of text focus, never a transfer to another control. This is used
// exclusively after an independently re-opened read-only AX connection.
export function afterVisibilityLoss(before,now){
  if(now.nodes.some(n=>n.focus))return before
  return withFocus(before,before.nodes.map(n=>n.focus&&n.role==='TextField'?{...n,focus:false}:n))
}

// Project only a move to the exact control just operated on. Refs are
// snapshot-local. The caller still verifies the value and entire layout.
function focusOn(before,now,target,fresh,area){
  if(!fresh?.focus||fresh.disabled||now.nodes.filter(n=>n.focus).length!==1)return before
  const old=before.nodes.filter(n=>n.focus)
  if(old.length>1||old[0]===target)return before
  if(old.length&&old[0]!==area){
    const prior=old[0]
    if(prior.disabled||!['TextField','CheckBox','RadioButton'].includes(prior.role)||
      area&&!chain(before,prior).includes(area))return before
  }
  return withFocus(before,before.nodes.map(n=>n.focus||n===target?{...n,focus:n===target}:n))
}

// The checkbox/radio bindings are unique and the postcondition has already
// been proved. Do not normalize a toolbar action into a document action.
export function afterPress(before,now,target,fresh){
  if(!['CheckBox','RadioButton'].includes(target.role)||!fresh?.focus)return before
  const area=chain(before,target).find(n=>n.role==='WebArea')
  if(!area&&before.nodes.some(n=>n.role==='WebArea'))return before
  return focusOn(before,now,target,fresh,area)
}

export function afterWebEdit(before,now,ref){
  const target=before.nodes.find(n=>n.ref===ref)
  if(target?.role!=='TextField'||!target.can.includes('typeText'))return before
  const path=chain(before,target)
  const area=path.find(n=>n.role==='WebArea')
  if(!area)return before
  const fresh=locate(now,pathsFor(before)?.keys.get(ref)??pathFor(path))
  return focusOn(before,now,target,fresh,area)
}

// A helper-local ref is not an identity. Match a unique named control within
// the same ancestor chain, and separately verify state and geometry. A second
// matching name cannot be disambiguated by its position or current focus.
function locate(frame,key){
  const index=pathsFor(frame)
  if(index)return index.paths.get(key)
  const keys=new Map()
  let match
  // surface() emits parents before children.
  for(const n of frame.nodes){
    const candidate=digest([keys.get(n.parent)??'',n.role,n.identifier,n.label])
    keys.set(n.ref,candidate)
    if(candidate!==key)continue
    if(match)return
    match=n
  }
  return match
}
function pathFor(chain){
  let key=''
  for(const n of chain)key=digest([key,n.role,n.identifier,n.label])
  return key
}
function chain(frame,node){
  const nodes=pathsFor(frame)?.refs??new Map(frame.nodes.map(n=>[n.ref,n]))
  const list=[]
  for(let n=node;n;n=nodes.get(n.parent))list.push(n)
  return list.reverse()
}
function descendants(frame,node){
  const refs=new Set([node.ref]),children=[]
  for(const n of frame.nodes)if(refs.has(n.parent)){
    refs.add(n.ref)
    children.push(shape(n))
  }
  return children
}
export function rebind(before,now,ref,afterText=false){
  const index=pathsFor(before)
  if(index&&before===now&&!afterText){
    const n=index.refs.get(ref)
    if(n&&(n.identifier||n.label)&&index.paths.get(index.keys.get(ref))===n)return n
    return
  }
  if(!sameSubject(before,now,{allowNew:afterText}))return
  const prior=index?index.refs.get(ref):before.nodes.find(n=>n.ref===ref)
  if(!prior)return
  const old=chain(before,prior)
  let fresh
  if(afterText&&!(prior.identifier||prior.label)){
    fresh=now.nodes.find(n=>n.ref===ref)
  }else{
    const key=index?.keys.get(ref)??pathFor(old)
    if(!(prior.identifier||prior.label)||!locate(before,key))return
    fresh=locate(now,key)
  }
  if(!fresh)return
  const current=chain(now,fresh)
  if(!same(old.slice(0,-1).map(shape),current.slice(0,-1).map(shape)))return
  if(afterText){
    if(!same(identity(before.root),identity(now.root))||now.partial||
      !same(shape({...prior,value:fresh.value,focus:fresh.focus}),shape(fresh)))return
  }else if(!same(shape(prior),shape(fresh))||!same(descendants(before,prior),descendants(now,fresh)))return
  return fresh
}

// Pixel-only commands are bound to the same screenshot scale, underlying AX
// controls, and every tile in the neighbourhood. Drag covers the bounding box.
export function localPixels(before,now,action,report={}){
  const a=before.tiles,b=now.tiles
  if(!a||!b||!same(before.frame.size,now.frame.size))return false
  const [w,h]=now.frame.size
  const cols=Math.ceil(w/64),rows=Math.ceil(h/64)
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==cols*rows||b.length!==a.length)return false
  const path=action.path??[action]
  const xs=path.map(p=>p.x),ys=path.map(p=>p.y)
  const left=Math.max(0,Math.min(...xs)-32),right=Math.min(w-1,Math.max(...xs)+32)
  const top=Math.max(0,Math.min(...ys)-32),bottom=Math.min(h-1,Math.max(...ys)+32)
  const nearby=frame=>frame.nodes.filter(n=>{
    if(!n.box)return false
    const [x,y,width,height]=n.box
    return x<=right&&x+width>=left&&y<=bottom&&y+height>=top
  }).map(shape)
  if(!same(nearby(before.frame),nearby(now.frame)))return false
  const blink=sameCaret(before.frame,now.frame)&&before.alternate?.length===a.length&&now.alternate?.length===a.length
  for(let y=Math.floor(top/64);y<=Math.floor(bottom/64);y++)
    for(let x=Math.floor(left/64);x<=Math.floor(right/64);x++){
      const i=y*cols+x
      if(!a[i]||!b[i])return false
      if(a[i]===b[i])continue
      if(!blink||a[i]!==now.alternate[i]||b[i]!==before.alternate[i])return false
      report.blink=true
      const [cx,cy,cw,ch]=now.frame.caret.box
      if(x*64>cx+cw+16||x*64+64<cx-16||y*64>cy+ch+16||y*64+64<cy-16)return false
    }
  return true
}

// Include the ancestry and location of static business evidence. Volatile
// counters are excluded only if they are not a labelled ID (including an ID
// following a separate label). Receipt additions don't erase prior evidence.
const staticRoles=new Set(['StaticText','Heading','Header','text','Label','Link'])
const facts=perFrame(frame=>{
  const raw=pathsFor(frame)?.keys
  const paths=new Map(),rows=[]
  let identifier=false
  for(const n of frame.nodes){
    const parent=paths.get(n.parent?.ref??n.parent)??''
    const label=(n.label??'').normalize('NFC').trim()
    const value=(n.value??'').normalize('NFC').trim()
    // Subject paths normalize labels. Reuse a binding path only when
    // neither this label nor any ancestor changed under normalization.
    const path=raw&&label===n.label&&parent===(raw.get(n.parent)??'')
      ?raw.get(n.ref):digest([parent,n.role,n.identifier,label])
    paths.set(n.ref,path)
    if(n.visible===false)continue
    if(n.selected||staticRoles.has(n.role)){
      const id=n.identifier??''
      const volatile=!identifier&&!n.selected&&(!id||/^(?:clock|counter|timer|sky-clock)$/i.test(id))&&
        [label,value].every(x=>!x||/^(?:\d+\.\d+|\d{1,2}:\d{2}(?::\d{2})?|(?:计时|计数|tick|clock|counter)\s*[:：]?\s*[\d.:]+)$/iu.test(x)||
          /^(clock|counter|timer|sky-clock)$/i.test(id)&&/^\d+$/.test(x))
      identifier=/收件|订单|编号|联系人|客户|订单号|recipient|order|account|^id$|customer/iu.test(id+' '+label+' '+value)
      if(!volatile&&(label||value||n.selected))rows.push(digest([path,value,n.box,n.selected===true]))
    }
  }
  return rows
})
export function sameSubject(before,now,{allowNew=false}={}){
  const a=facts(before),b=facts(now)
  if(!allowNew)return a===b||a.length===b.length&&a.every((v,i)=>v===b[i])
  let i=0
  for(const item of b)if(item===a[i])i++
  return i===a.length
}
