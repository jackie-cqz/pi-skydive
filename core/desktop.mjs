import { readFileSync } from 'node:fs'
import { Fault, requireThat } from './policy.mjs'
import { decodeLine } from './stream.mjs'

export const profiles = Object.freeze(JSON.parse(readFileSync(new URL('./desktop-profiles.json',import.meta.url),'utf8')).map(Object.freeze))
const actions = {
  inspect:[], expect:['label'], watch:['label'], verify:['label','value'], select:['label'], fill:['label','value'],
  append:['label','value'], replace:['label','old','value'], toggle:['label','value'],
  press:['label','receipt'], scroll:['label','value'], cell:['label','old','value']
}
export const readonly = op => ['inspect','expect','watch','verify'].includes(op)
const families = {
  files:['select','scroll','fill'], document:['select','scroll','fill','append','replace'],
  sheet:['select','scroll','cell','fill'], slides:['select','scroll','fill','replace'],
  office:['select','scroll','fill','replace','append','cell'],
  browser:['select','scroll','fill','replace','append','toggle','press'],
  generic:['select','scroll','fill','replace','append','toggle','press','cell']
}
const valid = condition => requireThat(condition,'invalid_desktop_plan')
const sensitive = /密码|口令|验证码|支付|转账|提交|发送|删除|授权|安装|运行脚本|终端|password|passcode|secret|token|credit card|payment|checkout|purchase|delete|send|submit|sign in|login|publish|authorize|install|download|execute|terminal|api[_ -]?key|\botp\b/i
const clean = text => text.normalize('NFKC').replace(/[\s\p{Cf}]+/gu,' ').trim()
function exact(obj, keys) {
  valid(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k)))
}
export function profileFor(app) {
  valid(typeof app==='string')
  const p = profiles.find(x=>x.id===app.toLowerCase() || x.name===app || (x.bundle && x.bundle===app))
  requireThat(p,'unknown_profile')
  return p
}

export function compileDesktop(input) {
  exact(input,['app','steps'])
  const profile = profileFor(input.app)
  valid(Array.isArray(input.steps) && input.steps.length>=1 && input.steps.length<=12)
  const seen = new Set()
  const steps = input.steps.map((raw,i)=>{
    const op = raw?.op
    valid(typeof op==='string' && Object.hasOwn(actions,op))
    const keys = actions[op]
    exact(raw,['op',...keys])
    requireThat(readonly(op) || families[profile.family].includes(op),'unsupported_action')
    for (const k of keys) {
      const v = raw[k]
      valid(typeof v==='string' && (v.length>0 || (k==='old' && op==='cell')) &&
        Buffer.byteLength(v)<= (['label','receipt'].includes(k)?160:4096) &&
        !/[\p{Cf}\p{Cs}\x00-\x09\x0b-\x1f\x7f-\x9f]/u.test(v))
      if (['label','receipt'].includes(k)) valid(clean(v).length && !/[\n\u2028\u2029]/u.test(v))
      requireThat(!sensitive.test(clean(v)) && !/sk-[\w-]{12,}|-----BEGIN .*PRIVATE KEY/i.test(v),'sensitive')
    }
    if (op==='inspect') valid(input.steps.length===1)
    if (raw.label && clean(raw.label).startsWith('@')) {
      valid(['@document','@search','@vertical','@horizontal'].includes(raw.label))
    }
    if (profile.family==='files' && op==='fill') valid(raw.label==='@search')
    if (op==='toggle') valid(['on','off'].includes(raw.value))
    if (op==='scroll') valid(['up','down','left','right'].includes(raw.value))
    if (op==='cell') valid(/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(raw.label) && !/^[=+@-]/.test(clean(raw.value)))
    if (op==='press') valid(i===input.steps.length-1 && clean(raw.label)!==clean(raw.receipt) &&
      /^(?:搜索|筛选|预览|展开|收起|刷新|下一页|上一页|search|filter|preview|expand|collapse|refresh|next|previous)$/i.test(raw.label))
    if (!readonly(op)) {
      const key = clean(raw.label).toLowerCase()
      requireThat(!seen.has(key),'ambiguous')
      seen.add(key)
    }
    return Object.freeze({...raw})
  })
  const spec = Object.freeze({app:profile.id,steps:Object.freeze(steps)})
  valid(Buffer.byteLength(JSON.stringify(spec))<=16384)
  const writes = steps.filter(s=>!readonly(s.op)).length
  return {kind:'desktop',spec,profile,writes,
    steps:steps.map((_,i)=>({op:'desktop',ref:'d'+(i+1)}))}
}

// Quoted strings remain data. No separators, shell expansion, or free-form key sequences.
export function parseDesktop(raw) {
  valid(typeof raw==='string' && raw.length<=16384)
  const text = raw.trim()
  if (text.startsWith('{')) return compileDesktop(decodeLine(text,16384))
  const m = /^([^\s]+)(?:\s+([^\s]+)(?:\s+([\s\S]+))?)?$/u.exec(text)
  valid(m)
  const [,app,verb='inspect',rest=''] = m
  const aliases = {查看:'inspect',检查:'expect',核对:'verify',等待:'watch',选择:'select',填写:'fill',追加:'append',
    替换:'replace',开关:'toggle',点击:'press',滚动:'scroll',单元格:'cell'}
  const op = Object.hasOwn(aliases,verb) ? aliases[verb] : verb.toLowerCase()
  valid(Object.hasOwn(actions,op))
  const values = []
  let tail = rest
  while (tail) {
    const quoted = /^"(?:[^"\\]|\\.)*"(?:\s+|$)/u.exec(tail)
    valid(quoted && values.length<3)
    try { values.push(JSON.parse(quoted[0].trim())) } catch { throw new Fault('invalid_desktop_plan') }
    tail = tail.slice(quoted[0].length)
  }
  valid(values.length===actions[op].length)
  return compileDesktop({app,steps:[{op,...Object.fromEntries(actions[op].map((key,i)=>[key,values[i]]))}]})
}

export function describeDesktop(task) {
  return task.profile.name+' · '+task.spec.steps.length+' 步，最多 '+task.writes+' 次写入\n'+
    task.spec.steps.map((s,i)=>(i+1)+'. '+s.op+' '+actions[s.op].map(k=>JSON.stringify(s[k])).join(' ')).join('\n')
}
