import {digest,identity} from './frame-id.mjs'
import {rebind} from './anchors.mjs'
import {normal} from './observe.mjs'

// A local document anchor, independent of helper refs, field values and focus.
// For browsers an AXWebArea title alone cannot distinguish two URLs. Only
// accept the address from browser chrome outside every web subtree.
const browser=/chrome|safari|firefox|chromium|browser|msedge|brave|vivaldi|opera/i
const overlays=new Set(['Dialog','Sheet','Menu','Popover','Alert','Drawer'])
const sensitive=/search|query|password|passcode|login|sign[ -]?in|secret|token|otp|secure|address bar|url bar|autocomplete|credit.?card|pay(?:ment)?\b|submit|send|confirm|publish|delete|transfer|auto.?save|auto.?submit|搜索|查找|地址栏|密码|密钥|登录|验证|信用卡|支付|付款|转账|发送|提交|删除|授权|发布|自动保存/iu
const address=/地址和搜索栏|地址栏|网址栏|address (?:and search )?bar|location bar|smart search field|智能搜索栏|urlbar|omnibox/iu
const label=n=>[n.identifier,n.label,n.subrole].join(' ')
export const complete=f=>!f.visual&&!f.obstructed&&!f.popup&&!f.partial&&!f.hidden&&
  !f.nodes.some(n=>n.picture||overlays.has(n.role))

export function documentScope(f){
  const {root,nodes}=f
  if(!root.processStart||!root.documentKey||root.kind!=='window'||!complete(f))return
  const areas=nodes.filter(n=>n.role==='WebArea')
  if(!areas.length){
    if(browser.test(root.bundleId)||nodes.some(n=>n.role==='TabGroup'&&!nodes.some(t=>t.parent===n.ref&&t.selected)))return
    const selected=nodes.filter(n=>n.selected).map(n=>[n.role,n.label,n.identifier,n.value])
    return {key:digest([identity(root),selected])}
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
export function independentFields(f){
  const scope=documentScope(f)
  if(!scope)return []
  const {web}=scope,profile=f.root.profile
  if(!profile&&f.nodes.some(n=>(!web||web.has(n.ref))&&
    (n.can.includes('typeText')&&sensitive.test(label(n))||
      n.can.includes('press')&&/支付|转账|购买|删除|授权|登录|自动提交|checkout|payment|purchase|delete|auto.?submit|login/iu.test(label(n)))))return []
  const fields=f.nodes.filter(n=>n.role==='TextField'&&n.can.includes('setText')&&
    (web?web.has(n.ref)&&n.can.includes('typeText'):!n.can.includes('press'))&&
    n.label.trim()&&n.label.length<=96&&!/[\p{Cc}\p{Cf}]/u.test(n.label)&&!sensitive.test(label(n))&&
    (profile?Object.hasOwn(profile.fields,n.identifier)&&profile.fields[n.identifier]===n.label:
      n.can.includes('typeText')&&n.box?.[2]>0&&n.box?.[3]>0))
  if(fields.length>32)return []
  return fields.filter(n=>f.nodes.filter(other=>(n.identifier&&other.identifier===n.identifier)||
    other.role===n.role&&normal(other.label)===normal(n.label)).length===1&&rebind(f,f,n.ref))
}
