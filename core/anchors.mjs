import {sameCaret} from './visual.mjs'
import {digest,identity} from './surface.mjs'

const same=(a,b)=>digest(a)===digest(b)
const shape=n=>[n.role,n.identifier,n.label,n.value,n.focus,n.selected,n.can,n.picture,n.box]
const scope=frame=>frame.nodes.filter(n=>n.focus||n.selected||n.can.includes('setText')||n.can.includes('typeText')||
  /^(Sheet|Dialog|Menu|Popover|Drawer|Alert|Heading|Header|TabGroup|Toolbar)$/.test(n.role)).map(shape)

export function compatible(before,now){
  return sameSubject(before,now)&&!before.partial&&!now.partial&&same(identity(before.root),identity(now.root))&&
    same(before.size,now.size)&&same(scope(before),scope(now))
}

// AppKit resigns the first responder while a window is hidden. Permit only
// the loss of text focus, never a transfer to another control. This is used
// exclusively after an independently re-opened read-only AX connection.
export function afterVisibilityLoss(before,now){
  if(now.nodes.some(n=>n.focus))return before
  return {...before,nodes:before.nodes.map(n=>n.focus&&n.role==='TextField'?{...n,focus:false}:n)}
}

// Web setText shifts focus from the document (or the previous editor) to
// the written input. Only accept that exact transition on the same page.
export function afterWebEdit(before,now,ref){
  const target=before.nodes.find(n=>n.ref===ref)
  if(target?.role!=='TextField'||!target.can.includes('typeText'))return before
  const path=chain(before,target)
  const area=path.find(n=>n.role==='WebArea')
  if(!area)return before
  const fresh=locate(now,path),focused=now.nodes.filter(n=>n.focus)
  if(!fresh||focused.length!==1||focused[0]!==fresh)return before
  const old=before.nodes.filter(n=>n.focus)
  if(old.length>1||old.some(n=>n!==area&&(n.role!=='TextField'||!chain(before,n).includes(area))))return before
  return {...before,nodes:before.nodes.map(n=>n.focus||n===target?{...n,focus:n===target}:n)}
}

// A helper-local ref is not an identity. Match a unique named control within
// the same ancestor chain, and separately verify state and geometry. A second
// matching name cannot be disambiguated by its position or current focus.
function locate(frame,target){
  const keys=new Map()
  const key=pathFor(target)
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
  const nodes=new Map(frame.nodes.map(n=>[n.ref,n]))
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
  if(!sameSubject(before,now,{allowNew:afterText}))return
  const prior=before.nodes.find(n=>n.ref===ref)
  if(!prior)return
  const old=chain(before,prior)
  let fresh
  if(afterText&&!(prior.identifier||prior.label)){
    fresh=now.nodes.find(n=>n.ref===ref)
  }else{
    if(!(prior.identifier||prior.label)||!locate(before,old))return
    fresh=locate(now,old)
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
function facts(frame){
  const paths=new Map(),rows=[]
  let identifier=false
  for(const n of frame.nodes){
    const parent=paths.get(n.parent?.ref??n.parent)??''
    const label=(n.label??'').normalize('NFC').trim()
    const value=(n.value??'').normalize('NFC').trim()
    const path=digest([parent,n.role,n.identifier,label])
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
}
export function sameSubject(before,now,{allowNew=false}={}){
  const a=facts(before),b=facts(now)
  if(!allowNew)return same(a,b)
  let i=0
  for(const item of b)if(item===a[i])i++
  return i===a.length
}
