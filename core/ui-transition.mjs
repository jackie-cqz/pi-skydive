import {digest,identity} from './frame-id.mjs'
import {sameSubject} from './anchors.mjs'
import {business} from './effects.mjs'

const equal=(a,b)=>digest(a)===digest(b)
const toggles=['RadioButton','Tab','Segment','CheckBox','Switch','Row','ListItem','Cell']
const text=n=>['StaticText','Label','text'].includes(n.role)&&!n.editableAncestor
const label=n=>n.label||n.value
const status=n=>text(n)&&/^(?:waiting|pending|ready|idle|loading|等待|待定|就绪|加载中)[.…。]*$/iu.test(label(n))
const named=n=>[n.role,n.subrole,n.identifier,n.label,n.box]
const sensitive=/recipient|customer|account|order|收件|联系人|账户|客户|订单|编号/iu
const on=n=>n.selected||n.value==='1'
function path(frame,node){
  const byRef=new Map(frame.nodes.map(n=>[n.ref,n])),out=[]
  for(let n=byRef.get(node.parent);n;n=byRef.get(n.parent))out.push(named(n))
  return out
}
function target(frame,a){
  const hits=frame.nodes.filter(n=>a.ref?n.ref===a.ref:n.box&&
    (toggles.includes(n.role)||n.role==='Button')&&a.x>=n.box[0]&&a.y>=n.box[1]&&
    a.x<n.box[0]+n.box[2]&&a.y<n.box[1]+n.box[3])
  if(hits.length===1)return hits[0]
}
const clean=f=>f.id&&!f.popup&&!f.obstructed&&!f.partial&&!f.visualIssue
const comparable=(a,b)=>clean(a)&&clean(b)&&a.id!==b.id&&
  equal(identity(a.root),identity(b.root))&&equal(a.size,b.size)&&!!a.visual===!!b.visual

// A successor is never a new preflight. Only the exact activated control,
// its previous selection peer and one adjacent status may change here.
export function uiTransition(before,after,a){
  if(!comparable(before,after)||!['press','click'].includes(a.action)||
    (a.clickCount??1)!==1||(a.button??'left')!=='left')return
  const n=target(before,a)
  if(!n?.box||!n.label||n.disabled||n.picture||business.test([n.label,n.identifier].join(' ')))return
  const button=n.role==='Button'
  if(!button&&!toggles.includes(n.role))return
  const match=m=>m.role===n.role&&m.label===n.label&&m.identifier===n.identifier
  const peers=after.nodes.filter(match)
  if(before.nodes.filter(match).length!==1||peers.length!==1)return
  const m=peers[0]
  if(m.disabled||m.picture||!equal(named(n),named(m))||!equal(path(before,n),path(after,m)))return
  const selection=!n.selected&&m.selected
  const toggle=['CheckBox','Switch','RadioButton'].includes(n.role)&&[n.value,m.value].sort().join(',')==='0,1'
  if(!button&&!selection&&!toggle)return
  if(!toggle&&n.value!==m.value)return
  const sibling=(x,y)=>x.parent&&y.parent===x.parent&&x.role===y.role&&x!==y
  const removeBefore=new Set([n]),removeAfter=new Set([m])
  let switched=false
  if(on(m)&&!on(n)&&!['CheckBox','Switch'].includes(n.role)){
    const prior=before.nodes.filter(x=>sibling(n,x)&&on(x))
    if(prior.length>1||after.nodes.some(x=>sibling(m,x)&&on(x)))return
    if(prior.length){
      const old=prior[0],now=after.nodes.filter(x=>sibling(m,x)&&equal(named(x),named(old)))
      if(!old.label||now.length!==1||on(now[0]))return
      switched=true
      removeBefore.add(old);removeAfter.add(now[0])
    }
  }
  const nearby=x=>text(x)&&x.box&&Math.abs(x.box[1]-m.box[1])<=Math.max(80,3*m.box[3])&&
    !sensitive.test([x.identifier,x.label,x.value].join(' '))
  const existing=new Set(before.nodes.filter(text).map(x=>digest([x.label,x.value])))
  const news=after.nodes.filter(x=>nearby(x)&&label(x)&&!existing.has(digest([x.label,x.value])))
  if(button&&(news.length!==1||!n.can.includes('press')))return
  if(news.length===1){
    const item=news[0]
    const old=before.nodes.filter(x=>nearby(x)&&status(x)&&Math.abs(x.box[0]-item.box[0])<=4&&
      Math.abs(x.box[1]-item.box[1])<=4&&x.role===item.role&&x.identifier===item.identifier&&
      equal(path(before,x),path(after,item)))
    if(old.length===1)removeBefore.add(old[0])
    removeAfter.add(item)
  }
  // A segmented view switch legitimately replaces the panel. Verify the
  // whole selector and its ancestry, plus persistent identity evidence.
  if(switched&&['Tab','RadioButton','Segment'].includes(n.role)&&
      path(before,n).some(([role])=>['Toolbar','TabGroup','RadioGroup','SegmentedControl'].includes(role))){
    const structure=(f,t)=>f.nodes.filter(x=>x.parent===t.parent&&x.role===t.role).map(x=>[named(x),x.disabled,x.can])
    const fixed=f=>f.nodes.filter(x=>sensitive.test([x.identifier,x.label,x.value].join(' '))||
      x.can.includes('setText')||x.can.includes('typeText')||x.selected&&x.parent!==(f===before?n:m).parent)
      .map(x=>[named(x),x.value,x.selected,path(f,x)])
    if(equal(structure(before,n),structure(after,m))&&equal(fixed(before),fixed(after)))return 'selection_changed'
  }
  const reduced=(frame,omit)=>({...frame,nodes:frame.nodes.filter(x=>!omit.has(x))})
  if(!sameSubject(reduced(before,removeBefore),reduced(after,removeAfter)))return
  return button?'output_changed':selection?'selection_changed':'value_changed'
}

export function confirmedTransition(before,first,last,a){
  if(!comparable(first,last)||!comparable(before,last)||!sameSubject(first,last))return
  const change=uiTransition(before,first,a)
  if(change&&uiTransition(before,last,a)===change)return change
}
