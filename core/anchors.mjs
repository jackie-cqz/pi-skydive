import {sameCaret} from './visual.mjs'
import {digest,identity} from './surface.mjs'

const same=(a,b)=>digest(a)===digest(b)
const shape=n=>[n.role,n.identifier,n.label,n.value,n.focus,n.selected,n.can,n.picture,n.box]
const scope=frame=>frame.nodes.filter(n=>n.focus||n.selected||n.can.includes('setText')||n.can.includes('typeText')||
  /^(Sheet|Dialog|Menu|Popover|Drawer|Alert|Heading|Header|TabGroup|Toolbar)$/.test(n.role)).map(shape)

export function compatible(before,now){
  return !before.partial&&!now.partial&&same(identity(before.root),identity(now.root))&&
    same(before.size,now.size)&&same(scope(before),scope(now))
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
