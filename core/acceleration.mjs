import {digest,identity} from './frame-id.mjs'
import {perFrame,rebind} from './anchors.mjs'
import {normal} from './observe.mjs'

// A local document anchor, independent of helper refs, field values and focus.
// For browsers an AXWebArea title alone cannot distinguish two URLs. Only
// accept the address from browser chrome outside every web subtree.
const browser=/chrome|safari|firefox|chromium|browser|msedge|brave|vivaldi|opera/i
const overlays=new Set(['Dialog','Sheet','Menu','Popover','Alert','Drawer'])
const sensitive=/search|query|password|passcode|login|sign[ -]?in|secret|token|otp|secure|address bar|url bar|autocomplete|credit.?card|pay(?:ment)?\b|submit|send|confirm|publish|delete|transfer|auto.?save|auto.?submit|搜索|查找|地址栏|密码|密钥|登录|验证|信用卡|支付|付款|转账|发送|提交|删除|授权|发布|自动保存/iu
const address=/地址和搜索栏|地址栏|网址栏|address (?:and search )?bar|location bar|smart search field|智能搜索栏|urlbar|omnibox/iu
const label=n=>[n.identifier,n.label,n.subrole].join(' ')
export const complete=perFrame(f=>!f.visual&&!f.obstructed&&!f.popup&&!f.partial&&!f.hidden&&
  !f.nodes.some(n=>n.picture||overlays.has(n.role)))

const documentInfo=perFrame(f=>{
  const {root,nodes}=f
  if(!root.processStart||!root.documentKey||root.kind!=='window'||!complete(f))return
  const areas=nodes.filter(n=>n.role==='WebArea')
  if(!areas.length){
    if(browser.test(root.bundleId))return
    const selected=nodes.filter(n=>n.selected)
    const parents=new Set(selected.map(n=>n.parent))
    if(nodes.some(n=>n.role==='TabGroup'&&!parents.has(n.ref)))return
    return {key:digest([identity(root),selected.map(n=>[n.role,n.label,n.identifier,n.value])])}
  }
  if(areas.length!==1)return
  const web=new Set(),toolbar=new Set(),bars=[]
  for(const n of nodes){
    if(n===areas[0]||web.has(n.parent))web.add(n.ref)
    else if(n.role==='Toolbar'||toolbar.has(n.parent)){
      toolbar.add(n.ref)
      if(n.role==='TextField'&&address.test(label(n)))bars.push(n)
    }
  }
  if(bars.length!==1||bars[0].focus)return
  const raw=bars[0].value
  if(!raw||/[\s…\p{Cc}\p{Cf}]/u.test(raw)||raw.endsWith('...'))return
  let url
  try{url=new URL(raw.includes('://')?raw:'https://'+raw)}catch{return}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||
    !url.hostname.includes('.')&&url.hostname!=='localhost'&&url.hostname!=='[::1]')return
  return {key:digest([identity(root),raw,areas[0].label]),web,url}
})

export function documentScope(f){
  const info=documentInfo(f)
  if(!info)return
  if(!info.web)return {key:info.key}
  // Do not expose the cached Set or URL to callers. Most checks only need
  // the key, including verification immediately before and after a write.
  return {key:info.key,get web(){return new Set(info.web)},get url(){return new URL(info.url)}}
}

// pi-computer-use 0.5.1 uses PID-directed keyboard events under AXWebArea,
// even for setText. A native control must still report AX. Do not accept a
// foreground fallback, a second step or an unverified keyboard replacement.
export function expectedDelivery(frame,input,execution,flow){
  const step=execution?.steps?.[0]
  if(execution?.steps?.length!==1||execution.escalatedToForeground||execution.backgroundAttempt||
    step.deliveryPolicy!=='ax_only'||step.backgroundAttempt||step.escalatedToForeground)return false
  if(flow&&input.action==='setText'){
    const nodes=new Map(frame.nodes.map(n=>[n.ref,n]))
    const field=nodes.get(input.ref)
    for(let n=field;n;n=nodes.get(n.parent))if(n.role==='WebArea'){
      return field.can.includes('typeText')&&step.delivery==='pid'&&step.outcome==='worked'&&
        step.performed?.grounding==='keyboard-events'&&step.evidence?.value===input.text
    }
  }
  return step.delivery===(flow&&['typeText','keypress'].includes(input.action)?'pid':'ax')
}

// Accelerate only direct, distinct value assignments. A web text input
// also exposes AXPress to focus it. Never translate that capability into a click.
function findFields(f,sidebarSearch){
  const scope=documentInfo(f)
  if(!scope)return []
  const {web}=scope,profile=f.root.profile
  if(!profile&&f.nodes.some(n=>(!web||web.has(n.ref))&&
    (n!==sidebarSearch&&n.can.includes('typeText')&&sensitive.test(label(n))||
      n.can.includes('press')&&/支付|转账|购买|删除|授权|登录|自动提交|checkout|payment|purchase|delete|auto.?submit|login/iu.test(label(n)))))return []
  const fields=f.nodes.filter(n=>n!==sidebarSearch&&!n.disabled&&n.role==='TextField'&&n.can.includes('setText')&&
    (web?web.has(n.ref)&&n.can.includes('typeText'):!n.can.includes('press'))&&
    n.label.trim()&&n.label.length<=96&&!/[\p{Cc}\p{Cf}]/u.test(n.label)&&!sensitive.test(label(n))&&
    (profile?Object.hasOwn(profile.fields,n.identifier)&&profile.fields[n.identifier]===n.label:
      n.can.includes('typeText')&&n.box?.[2]>0&&n.box?.[3]>0))
  if(!fields.length||fields.length>32)return []
  // A disabled or ineligible control is still a competitor. IDs compete
  // across roles, normalized labels only among text fields.
  const ids=new Map(),names=new Map()
  const count=(map,key)=>map.set(key,(map.get(key)??0)+1)
  for(const n of f.nodes){
    if(n.identifier)count(ids,n.identifier)
    if(n.role==='TextField')count(names,normal(n.label))
  }
  return fields.filter(n=>(!n.identifier||ids.get(n.identifier)===1)&&
    names.get(normal(n.label))===1&&rebind(f,f,n.ref))
}

const fieldsFor=perFrame(f=>findFields(f))
export function independentFields(f){
  return fieldsFor(f).slice()
}

const inside=(box,outer)=>box?.length===4&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0&&
  box[0]>=outer[0]&&box[1]>=outer[1]&&box[0]+box[2]<=outer[0]+outer[2]&&box[1]+box[3]<=outer[1]+outer[3]

// Opt-in Direct exception for one idle native search control in a separate
// pane. Keep the original tree, including all competitors and subject facts.
const splitForm=perFrame(f=>{
  const page=documentInfo(f)
  if(!page||page.web||f.root.profile)return
  const searches=f.nodes.filter(n=>n.subrole==='AXSearchField')
  const search=searches[0]
  if(searches.length!==1||search.role!=='TextField'||!search.can.includes('typeText')||
    search.disabled||search.value||search.selected||search.focus||search.can.includes('press')||
    !search.identifier?.trim()||!/^(?:search|搜索|查找)$/iu.test(search.label.trim())||
    sensitive.test(search.identifier.replace(/search|搜索|查找/giu,'')))return
  const splits=f.nodes.filter(n=>n.role==='SplitGroup')
  if(splits.length!==1||f.nodes[0].role!=='Window'||splits[0].parent!==f.nodes[0].ref)return
  const panes=f.nodes.filter(n=>n.parent===splits[0].ref&&n.role!=='Splitter')
  if(panes.length!==2||panes[0].identifier===panes[1].identifier||
    !panes.every(n=>['Group','ScrollArea'].includes(n.role)&&n.identifier?.trim()&&
      !n.disabled&&inside(n.box,[0,0,...f.size])))return
  const [a,b]=panes.map(n=>n.box)
  if(a[0]+a[2]>b[0]&&b[0]+b[2]>a[0])return
  const owners=new Map(panes.map(n=>[n.ref,n]))
  for(const n of f.nodes)if(owners.has(n.parent))owners.set(n.ref,owners.get(n.parent))
  const side=owners.get(search.ref),main=panes.find(n=>n!==side)
  if(!side||!inside(search.box,side.box))return
  const focus=f.nodes.filter(n=>n.focus)
  if(focus.length>1)return
  for(const n of f.nodes){
    if(n===search)continue
    if(n.identifier===search.identifier)return
    if(!n.can.includes('typeText')&&!n.can.includes('setText')&&!['TextField','TextArea','ComboBox'].includes(n.role))continue
    if(owners.get(n.ref)!==main||sensitive.test(label(n)))return
  }
  const fields=findFields(f,search).filter(n=>owners.get(n.ref)===main&&inside(n.box,main.box))
  if(fields.length>=2&&(!focus.length||fields.includes(focus[0])))return {search,fields}
})

export function directFields(frame,allowSidebar){
  const fields=independentFields(frame)
  if(!fields.length&&allowSidebar){
    const area=splitForm(frame)
    if(area)return {search:area.search,fields:area.fields.slice()}
  }
  return {fields}
}
