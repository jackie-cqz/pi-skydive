import { profiles } from './desktop.mjs'
import { normal } from './observe.mjs'
import { requireThat } from './policy.mjs'

const safe = (value,max=160,empty=false)=>{
  requireThat(typeof value==='string' && (empty||normal(value)) && Buffer.byteLength(value)<=max &&
    !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(value),'invalid_request')
  requireThat(!/密码|凭据|支付|转账|发送|删除|验证码|安装|终端|授权|脚本|password|passcode|token|api[_ -]?key|secret|checkout|delete|purchase|submit|send|terminal|sk-[\w-]{12,}/iu.test(normal(value)),'sensitive')
  return value
}
function shape(value,keys) {
  requireThat(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).every(k=>keys.includes(k)),'invalid_request')
}
export function selector(app) {
  const key=normal(safe(app))
  const p=profiles.find(p=>p.bundle && [p.id,p.bundle,p.name].some(a=>normal(a)===key))
  if(['微信','wechat'].includes(key))return {kind:'window',bundleId:'com.tencent.xinWeChat'}
  if(['计算器','calculator'].includes(key))return {kind:'window',bundleId:'com.apple.calculator'}
  if(p) return {kind:'window',bundleId:p.bundle}
  requireThat(/^[\p{L}\p{N} ._-]{1,80}$/u.test(app) && !/系统设置|钥匙串|system settings|keychain|iterm/i.test(key),'invalid_app')
  return {kind:'window',app}
}

export function compileTask(raw) {
  shape(raw,['version','op','appHint','goal','constraints','until','steps'])
  const {version,op,appHint,goal,constraints=[],until}=raw
  requireThat(version===2 && ['task','observe','watch','apply','act'].includes(op),'invalid_request')
  const query=selector(appHint)
  safe(goal,1024)
  requireThat(Array.isArray(constraints) && constraints.length<=8,'invalid_request')
  for(const s of constraints) safe(s)
  if(until!=null) safe(until)
  const spec={op,query,appHint,goal,constraints,until}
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
    const bookmark=/^(?:请)?(?:把|将)([^，。]+?)中的([^，。]+?)改(?:为|成)([^，。]+)$/u.exec(goal)
    if(bookmark && query.bundleId==='com.google.Chrome' &&
       constraints.every(c=>['网址不变','重名停止','只保存一次'].includes(c)) &&
       (!until||until==='重新打开后名称正确，原网址和分组未变')) {
      const [,folder,old,value]=bookmark
      ;[folder,old,value].forEach(x=>safe(x))
      requireThat(normal(old)!==normal(value),'no_change')
      return {...spec,rules:[],recipe:{kind:'bookmark',folder,old,value},writes:7,
        preview:'核对分组和网址 → 修改唯一名称 → 保存一次 → 重开核对名称、分组和网址'}
    }
    const find=/^(?:请)?在([^，。]+?)中(?:查找|搜索)并选择([^，。]+)$/u.exec(goal)
    if(find && query.bundleId==='com.apple.finder' && !until && constraints.every(c=>c==='重名停止')) {
      return {...spec,rules:[],recipe:{kind:'finder',folder:safe(find[1]),name:safe(find[2])},writes:2,
        preview:'核对范围 → 搜索 → 等待唯一结果 → 核对所属目录后选择'}
    }
    const form=/^(?:请)?在「([^」]+)」填写「([^」]+)」，等(?:待)?「([^」]+)」出现后(?:再)?填写「([^」]+)」(?:，(?:再)?点击「(预览)」，核对「([^」]+)」)?。?$/u.exec(goal)
    if(form) {
      const [,first,a,second,b,button,receipt]=form
      requireThat(normal(first)!==normal(second),'duplicate_target')
      steps=[{op:'set',role:'field',label:first,old:'',value:a},
        {op:'wait',role:'field',label:second},{op:'set',role:'field',label:second,old:'',value:b}]
      if(button)steps.push({op:'press',role:'button',label:button,receipt})
    }
    const change=/^(?:请)?(?:把|将)[「“]?([^」”]+?)[」”]?从[「“]?([^」”]+?)[」”]?改(?:为|成)[「“]?([^」”]+)[」”]?$/u.exec(goal)
    if(change) steps=[{op:'set',role:'field',label:change[1],old:change[2],value:change[3]}]
    if(!steps) return {...spec,rules:[],previewOnly:'missing_local_conditions'}
  }
  requireThat(Array.isArray(steps) && steps.length>=1 && steps.length<=32,'invalid_request')
  const seen=new Set()
  const rules=steps.map((step,i)=>{
    shape(step,['op','role','label','parent','value','old','receipt'])
    const {op,role,label,parent,old,value,receipt}=step
    const roles={set:['field','search','document'],toggle:['check'],press:['button'],wait:['row','text','field','button','check','search'],
      verify:['field','text','search','cell','check','document']}
    requireThat(Object.hasOwn(roles,op) && roles[op].includes(role),'invalid_action')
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

export function describeTask(task) {
  return [task.appHint+' · '+task.op+' · '+task.goal,...task.constraints,task.preview,
    ...task.rules.map(r=>[r.id,r.intent.op,r.target.parent,r.target.label,r.old===undefined?null:JSON.stringify(r.old),
      r.value===undefined?null:'→ '+JSON.stringify(r.value),r.receipt?.label].filter(Boolean).join(' ')),
    task.until?'核对 '+task.until:''].filter(Boolean).join('\n')
}
