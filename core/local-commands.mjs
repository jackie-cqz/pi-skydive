// Offline /dive syntax and fixed test templates. Never used to interpret Pi chat.
import {compileTask} from './task-v2.mjs'
import {requireThat} from './policy.mjs'
import {normal} from './observe.mjs'

export function namedApplication(goal) {
  const m=/^(?:请|帮我|请帮我)?(?:打开|启动|显示|切换到|open |launch |activate )\s*(?:(?:我的?)?(?:底下栏|底部栏|程序坞|Dock)(?:里|上)?的?\s*)?[「“"]?([^"「」“”。]+)[」”"]?。?$/iu.exec(goal)
  if(!m) return
  const name=m[1].trim()
  requireThat(name && !/第.{1,6}个|左数|右数|某一个|某个|任意|然后|并且|接着|^(?:底下栏|程序坞|Dock)$/iu.test(name),'unclear_app')
  return name
}

export function localCommand(text){
  const scoped=/^窗口「([^」]+)」\s+(.+)$/u.exec(text.trim())
  if(!scoped)return parseCommand(text)
  const raw=parseCommand(scoped[2])
  requireThat(raw&&!['open','apps','windows'].includes(raw.op),'invalid_request')
  return {...raw,windowTitle:scoped[1]}
}

function parseCommand(text){
  const goal=text.trim().replace(/。$/u,'')
  if(!goal||goal.length>1024||/[\r\n]/.test(goal))return
  const task=(appHint,op='task',extra={})=>({version:2,op,appHint,goal,...extra})
  const app=namedApplication(goal)
  if(app){
    return task(app,'open')
  }
  const ocr=/^(?:识图|OCR)\s+(.+)$/iu.exec(goal)
  if(ocr)return task(ocr[1].trim(),'observe')
  const observe=/^(?:请|帮我|请帮我)?(?:观察|查看控件|读取窗口)\s*(?:「([^」]+)」|([^「」。，]+?))(?:的窗口|的控件)?$/u.exec(goal)
  if(observe)return task((observe[1]??observe[2]).trim(),'observe')
  const watch=/^(?:请|帮我|请帮我)?等待\s*「?([^「」]+?)」?(?:中|里)?出现「([^」]+)」$/u.exec(goal)
  if(watch)return task(watch[1].trim(),'watch',{until:watch[2]})
  const scoped=/^(?:请|帮我|请帮我)?在\s*「?([^「」，。]+?)」?(?:中|里)[，, ]*(.+)$/u.exec(goal)
  if(!scoped)return
  const [,hint,action]=scoped
  const set=/^(?:在)?「([^」]+)」(?:中)?(?:填写|填入)「([^」]+)」$/u.exec(action)
  const toggle=/^(勾选|取消勾选)「([^」]+)」$/u.exec(action)
  const press=/^点击「([^」]+)」[，,]核对「([^」]+)」$/u.exec(action)
  const steps=set?[{op:'set',role:'field',label:set[1],old:'',value:set[2]}]:
    toggle?[{op:'toggle',role:'check',label:toggle[2],old:toggle[1]==='勾选'?'0':'1',value:toggle[1]==='勾选'?'1':'0'}]:
    press?[{op:'press',role:'button',label:press[1],receipt:press[2]}]:null
  if(steps)return task(hint.trim(),'act',{steps})
  return task(hint.trim(),'task',{goal:action})
}

export function compileLocalTask(raw) {
  return compileTask(raw,localTemplate)
}

function localTemplate(spec,safe) {
  const {goal,query,constraints,until}=spec
  let steps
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
  if(change){
    const raw=goal.slice(goal.lastIndexOf(change[3])-1)
    const quoted=/^(?:「[^」]*」|“[^”]*”|"[^"]*")$/u.test(raw)||/^"[^"]*"$/u.test(change[3])
    if(!quoted&&/[，,；;。]|然后|接着|之后|并且|再(?:点|按|填|改|打|切|去)|并(?:点|按|填|改|打|切)|\b(?:then|and click)\b/iu.test(change[3]))return
    steps=[{op:'set',role:'field',label:change[1],old:change[2],value:change[3].replace(/^"([^"]*)"$/u,'$1')}]
  }
  return {steps}
}
