import { profiles } from './desktop.mjs'
import { normal } from './observe.mjs'
import { requireThat } from './policy.mjs'

export const stepRoles=Object.freeze({
  set:['field','search','document'],toggle:['check'],press:['button'],
  wait:['row','text','field','button','check','search'],verify:['field','text','search','cell','check','document']
})

const plain = (value,max,empty)=>{
  requireThat(typeof value==='string' && (empty||normal(value)) && Buffer.byteLength(value)<=max &&
    !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(value),'invalid_request')
  return value
}
const safe = (value,max=160,empty=false)=>{
  plain(value,max,empty)
  requireThat(!/密码|凭据|支付|转账|发送|删除|验证码|安装|终端|授权|脚本|password|passcode|token|api[_ -]?key|secret|checkout|delete|purchase|submit|send|terminal|sk-[\w-]{12,}/iu.test(normal(value)),'sensitive')
  return value
}
function shape(value,keys) {
  requireThat(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).every(k=>keys.includes(k)),'invalid_request')
}
const applications=[
  ...profiles.filter(p=>p.bundle),
  {id:'wechat',name:'微信',bundle:'com.tencent.xinWeChat'},
  {id:'calculator',name:'计算器',bundle:'com.apple.calculator'}
]
export function selector(app) {
  const key=normal(safe(app))
  const p=applications.find(p=>[p.id,p.bundle,p.name].some(a=>normal(a)===key))
  if(p) return {kind:'window',bundleId:p.bundle}
  requireThat(!/^\.*$/.test(key) && /^[\p{L}\p{N} ._-]{1,80}$/u.test(app) && !/系统设置|钥匙串|system settings|keychain|iterm/i.test(key),'invalid_app')
  if(/^[a-z][\w-]*(?:\.[a-z][\w-]*){2,}$/i.test(app))return {kind:'window',bundleId:app}
  return {kind:'window',app:app.trim()}
}

// Only the local command, preview and isolated fixtures pass a template compiler.
// A model request supplies a typed operation. Its goal is descriptive, never code.
export function compileTask(raw,template) {
  shape(raw,['version','op','appHint','goal','constraints','until','steps','preview','windowTitle'])
  requireThat(raw.preview===undefined||typeof raw.preview==='boolean','invalid_request')
  const {version,op,appHint,goal,constraints=[],until,windowTitle}=raw
  requireThat(version===2 && ['open','apps','windows','task','observe','watch','apply','act'].includes(op),'invalid_request')
  const query=op==='apps' && appHint===undefined ? {} : selector(appHint)
  // Catalog queries never execute. Descriptive text can mention installed applications.
  if(op==='apps')plain(goal,1024,false)
  else safe(goal,1024)
  requireThat(Array.isArray(constraints) && constraints.length<=8,'invalid_request')
  for(const s of constraints) safe(s)
  if(until!=null) safe(until)
  if(windowTitle!==undefined){
    requireThat(!['open','apps','windows'].includes(op),'invalid_request')
    safe(windowTitle,512)
  }
  const spec={op,query,appHint,goal,constraints,until,windowTitle}
  if(['open','apps','windows'].includes(op)) {
    requireThat(raw.steps===undefined && raw.until===undefined && !constraints.length,'invalid_request')
    return {...spec,rules:[],writes:0}
  }
  if(op==='observe') {
    requireThat(!raw.steps && !until,'invalid_request')
    return {...spec,rules:[],previewOnly:constraints.every(c=>['只读','仅当前窗口'].includes(c))?null:'unsupported_constraint'}
  }
  let steps=raw.steps
  if(op==='watch') {
    requireThat(!steps && until,'invalid_request')
    steps=[{op:'wait',role:'text',label:until}]
  }
  if(op==='task' && !steps) {
    if(template) {
      const result=template(spec,safe)
      if(result?.recipe)return result
      steps=result?.steps
    }
    if(!steps) return {...spec,rules:[],previewOnly:'missing_local_conditions'}
  }
  requireThat(Array.isArray(steps) && steps.length>=1 && steps.length<=32,'invalid_request')
  const seen=new Set()
  const rules=steps.map((step,i)=>{
    shape(step,['op','role','label','parent','value','old','receipt'])
    const {op,role,label,parent,old,value,receipt}=step
    requireThat(Object.hasOwn(stepRoles,op) && stepRoles[op].includes(role),'invalid_action')
    const target={role,label:safe(label),...(parent===undefined?{}:{parent:safe(parent)})}
    const key=JSON.stringify([op,role,normal(label),normal(parent??'')])
    requireThat(!seen.has(key),'duplicate_target')
    seen.add(key)
    const id='s'+(i+1)
    if(op==='set'||op==='toggle') {
      if(role==='document'){
        for(const text of [old,value]){
          requireThat(typeof text==='string'&&Buffer.byteLength(text)<=1024,'invalid_request')
          safe(text.replace(/\r?\n/g,' '),1024,text===old)
        }
      }else {safe(old,1024,true);safe(value,1024)}
      if(op==='toggle') requireThat(['0','1'].includes(old)&&['0','1'].includes(value),'invalid_action')
    } else requireThat(old===undefined,'invalid_action')
    if(op==='verify') safe(value,1024,true)
    if(op==='wait'||op==='press') requireThat(value===undefined,'invalid_action')
    if(op==='press') {
      requireThat(i===steps.length-1 && /^(搜索|筛选|预览|展开|search|filter|preview|expand)$/iu.test(label) &&
        normal(safe(receipt))!==normal(label),'invalid_action')
    } else requireThat(receipt===undefined,'invalid_action')
    const intent=op==='wait'?{op,condition:id}:{op,target,...(value===undefined?{}:{valueRef:id})}
    // Fixed order for act, and barriers around waits, assertions and buttons.
    const after=Array.from({length:i},(_,j)=>j).filter(j=>raw.op==='act'||!['toggle','set'].includes(op)||
      !['toggle','set'].includes(steps[j].op))
    return {id,intent,target,old,value,after,receipt:receipt?{role:'text',label:receipt}:undefined}
  })
  const writes=rules.filter(r=>['set','toggle','press'].includes(r.intent.op)).length
  const supported=constraints.every(c=>['重名停止','仅当前窗口','只读'].includes(c) && (c!=='只读'||!writes))
  return {...spec,rules,writes,receipt:until?{role:'text',label:until}:undefined,
    previewOnly:supported?null:'unsupported_constraint'}
}

export function describeTask(task,userText) {
  const original=userText&&userText!==task.goal?'原始请求 · '+userText.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,1024):''
  const action=({open:'启动或切到前台',apps:'本机查找应用',windows:'本机列出窗口'})[task.op]??task.op
  return [original,(task.appHint??'全部应用')+' · '+action+' · '+task.goal,task.windowTitle&&'窗口 · '+task.windowTitle,...task.constraints,task.preview,
    ...task.rules.map(r=>[r.id,r.intent.op,r.target.parent,r.target.label,r.old===undefined?null:JSON.stringify(r.old),
      r.value===undefined?null:'→ '+JSON.stringify(r.value),r.receipt?.label].filter(Boolean).join(' ')),
    task.until?'核对 '+task.until:''].filter(Boolean).join('\n')
}
