import {appGoal,namedApplication} from '../drivers/applications.mjs'
import {compileTask} from './task-v2.mjs'
import {profiles} from './desktop.mjs'
import {normal} from './observe.mjs'

// A slash command is explicit. For ordinary chat only handle unambiguous
// application names and scoped desktop requests. Leave unrelated prose to Pi.
export function dailyRequest(text,{explicit=false}={}){
  const goal=text.trim().replace(/。$/u,'')
  if(!goal||goal.length>1024||/[\r\n]/.test(goal))return
  const task=(appHint,op='task',extra={})=>({version:2,op,appHint,goal,...extra})
  const app=namedApplication(goal)
  if(app){
    const known=['微信','wechat','计算器','calculator',...profiles.flatMap(p=>[p.id,p.name,p.bundle].filter(Boolean))]
    if(!explicit&&!known.some(n=>normal(n)===normal(app))&&!/程序坞|底下栏|底部栏|Dock|「/iu.test(goal))return
    const raw=task(app)
    appGoal(raw)
    return raw
  }
  if(explicit){
    const ocr=/^(?:识图|OCR)\s+(.+)$/iu.exec(goal)
    if(ocr)return task(ocr[1].trim(),'observe')
  }
  const observe=/^(?:请|帮我|请帮我)?(?:观察|查看控件|读取窗口)\s*(?:「([^」]+)」|([^「」。，]+?))(?:的窗口|的控件)?$/u.exec(goal)
  if(observe&&(explicit||/窗口|控件|「/.test(goal)))return task((observe[1]??observe[2]).trim(),'observe')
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
  const raw=task(hint.trim(),'task',{goal:action})
  if(!explicit){
    const parsed=compileTask(raw)
    if(parsed.previewOnly||parsed.recipe)return
  }
  return raw
}

export function dailyChoice(task,daily){
  if(!daily?.ready||task.previewOnly||task.recipe)return
  if(task.writes)return '选择窗口 · 核对后执行'
  return '选择窗口 · 只读'
}

export function dailyWindowAllowed(w){
  const blocked=/^(?:com\.apple\.(?:terminal|systempreferences|securityagent|keychainaccess|loginwindow|passwords|authkituiagent)|com\.googlecode\.iterm2|com\.agilebits\.|com\.1password\.|com\.bitwarden\.)/i
  return w.kind==='window'&&w.available&&
    !blocked.test(w.bundleId)&&!/密码|钥匙串|系统设置|终端|password|terminal|keychain|system settings|iterm/i.test(w.app)
}
