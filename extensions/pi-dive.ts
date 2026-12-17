import {dailyStatus,verifyDaily} from '../drivers/daily.mjs'
import {stepRoles} from '../core/task-v2.mjs'
import {localCommand} from '../core/local-commands.mjs'
import {installNestedPrivacy} from '../core/nested-privacy.mjs'
import { VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { createSession, testedPi } from '../core/session.mjs'
import { doctor } from '../drivers/runtime.mjs'

import { backend, version as backendVersion, diagnose, interlock, tools } from '../drivers/pi-computer-use.mjs'

const step=(op:string,fields:Record<string,ReturnType<typeof Type.String>>={})=>Type.Object({
  op:Type.Literal(op),role:Type.Union(stepRoles[op].map(role=>Type.Literal(role))),
  label:Type.String({minLength:1}),parent:Type.Optional(Type.String({minLength:1})),...fields
},{additionalProperties:false})
const stepSchema=Type.Union([
  step('set',{old:Type.String({description:'Exact prior text. Use the empty string for a blank field.'}),value:Type.String()}),
  step('toggle',{old:Type.String({pattern:'^[01]$'}),value:Type.String({pattern:'^[01]$'})}),
  step('wait'),step('verify',{value:Type.String()}),
  step('press',{receipt:Type.String({description:'New static text proving the result.'})})
])

export default function (pi: ExtensionAPI) {
  installDive(pi)
}

export function installDive(pi: ExtensionAPI, simulation=false,resolveRecipe?:Function,formProbe?:any) {
  // Default daily sessions expose only the high-level tool. The existing
  // dedicated probe and preview modes retain their original restrictions.
  const mode=process.env.PI_SKYDIVE_V2??'daily'
  const daily=!simulation&&!formProbe&&mode==='daily'&&VERSION===testedPi&&process.platform==='darwin'
  const enabled=daily||simulation||['observe','applications'].includes(mode)
  installNestedPrivacy(pi)
  let gate=interlock()
  if(enabled) pi.on('tool_call',async e=>gate.check(e))
  pi.on('session_start',async()=>{gate.shutdown();gate=interlock()})
  const session = createSession(VERSION)
  const options=()=>({registered:()=>pi.getAllTools(),gate,enabled,simulation,resolveRecipe,formProbe,
    daily:daily?dailyStatus():undefined})
  async function localInput(text,ctx){
    if(!daily||ctx.mode!=='tui'||!ctx.hasUI)return false
    let raw
    const preview=/^预览\s+/u.test(text)
    try{raw=localCommand(preview?text.replace(/^预览\s+/u,''):text)}catch{
      ctx.ui.notify('桌面任务的应用或目标不明确，未执行。','warning')
      return true
    }
    if(!raw)return false
    if(preview)raw.preview=true
    const result=await session.v2({...options(),ctx,raw,localCommand:true,vision:/^(识图|OCR)\s+/iu.test(raw.goal)})
    ctx.ui.notify(result.content[0].text,result.details.reason?'warning':'info')
    return true
  }
  if(daily)pi.on('before_agent_start',(event,ctx)=>{
    if(ctx.mode!=='tui'||!pi.getActiveTools().includes('dive_task'))return
    event.systemPromptOptions.appendSystemPrompt+=`\nDesktop control on this Mac:
For desktop requests use only dive_task version 2. Do not use bash, osascript, file searches or other tools to discover, open or control macOS applications, even if only listing them. Never retry a denial or bypass a preview.
查找或列出本机应用用 apps，可用 appHint 按名称筛选。只在用户询问有哪些窗口时用 windows。要查看或读取窗口内的控件时直接一次 observe。等待指定文字出现时直接一次 watch 并设置 until。两者均自动查找窗口，无需先调用 windows 或 apps。控件列表只在本机展示。启动、显示、切到前台用 open。仅执行用户直接请求的桌面操作。打开、列出、读取、等待和写入均直接调用，不要求用户确认。优先使用用户给出的应用名称，支持本地化名称。仅预览时使用 preview=true。仅指定 Dock 位置时先问应用名。应用、字段和条件明确时直接一次 act，省略 windows、observe 等预查询，自动绑定唯一可用窗口。用户明确给出完整窗口标题时使用 windowTitle。目标不唯一时停止，禁止猜测。先填后等待再操作时按顺序传 steps，空字段设值必须有 old="" 和 value，只有需要等的输入框使用 wait + role field，用 press + role button + receipt 核对新文字。goal 保留用户原话。用户只问原理或讨论代码时不要操作桌面。`
  })
  // Ordinary chat always reaches Pi's selected model. Only /dive invokes local syntax.
  pi.registerCommand('dive-desktop', {
    description:'P5 本机窗口 · apps 查看配置，默认预览。示例 finder 选择 "项目草稿"',
    async handler(args,ctx) {
      const result = await session.desktop(args,ctx)
      ctx.ui.notify(result.content[0].text,result.details.reason?'warning':'info')
    }
  })
  pi.registerCommand('dive', {
    description: '桌面任务 · /dive 打开微信、/dive 观察 访达、/dive form、/dive 7+2',
    async handler(args, ctx) {
      if(await localInput(args,ctx))return
      const result = await session.execute(args, ctx)
      ctx.ui.notify(result.content[0].text, 'info')
    }
  })
  pi.registerCommand('dive-voice',{description:'本机语音草稿，独立许可，不自动提交',handler:session.voice})
  pi.registerCommand('dive-history',{
    description:'最近 20 条本会话脱敏结果',
    async handler(_,ctx) {
      const rows=session.history().map((r,i)=>[i+1,r.state,'核验 '+r.verified,'未确认 '+r.unknown,r.ms+' ms',r.reason].filter(Boolean).join(' · '))
      ctx.ui.notify(rows.join('\n')||'暂无记录','info')
    }
  })
  pi.registerCommand('dive-doctor', {
    description: '只读检查 Pi、模型配置及本机助手',
    async handler(_, ctx) {
      if(daily&&['','v2'].includes(_.trim())){
        const status=dailyStatus()
        let ready=false
        try{await verifyDaily(AbortSignal.timeout(6000));ready=true}catch{}
        ctx.ui.notify(['Pi '+VERSION+' · 日常桌面入口',
          '启动与切换 · '+(status.applications?'已安装':'组件缺失'),
          '隔离后端 · '+(ready?'已核对 0.5.1 及助手签名':'文件缺失或校验失败'),
          '日常窗口读写 · 自动匹配唯一可用窗口，目标不唯一时停止',
          '运行时权限 · 执行时检查，停止键 Ctrl+Shift+X',
          '本机 OCR · '+(status.vision?'已安装':'未安装'),
          '桌面图像外发关闭 · 不注册底层桌面工具'].join('\n'),ready?'info':'warning')
        return
      }
      if(_.trim()==='v2') {
        const registry=pi.getAllTools()
        const v2=diagnose(registry,undefined,['find_roots','observe_ui'])
        const registered=tools.filter(name=>registry.some(t=>t.name===name))
        ctx.ui.notify(['Pi '+VERSION+(VERSION===testedPi?'':' · 未验证'),
          '目标后端 · '+backend+'@'+backendVersion,'选窗与观察 · '+v2.status,
          '已注册 · '+(registered.join(', ')||'无'),
          '完整接口来源 · '+diagnose(registry,undefined,tools).status,
          '入口 · '+(enabled?process.env.PI_SKYDIVE_V2??'模拟':'仅预览'),
          '模型输入 · '+(ctx.model?.input?.join(', ')||'未知'),'真实工具可调用性、权限、后台与停止 · 未验证',
          '图像外发关闭 · 实窗控件写入关闭'].join('\n'),'info')
        return
      }
      const result = await doctor()
      const available = ctx.model && ctx.modelRegistry.hasConfiguredAuth(ctx.model)
      ctx.ui.notify([
        'Pi ' + VERSION + (VERSION === testedPi ? '' : ' · 版本未验证，禁用写入'),
        '模型配置 ' + (available ? '已找到' : '未确认'), '助手 V1 · ' + result.status,
        '运行模式 ' + ctx.mode
      ].join('\n'), 'info')
    }
  })
  pi.registerCommand('dive-stop', {description:'停止当前桌面任务', async handler() { session.stop() }})
  pi.registerCommand('dive-export', {
    description:'导出最近一次脱敏统计',
    async handler(_, ctx) { await session.exportTrace(ctx) }
  })
  pi.registerCommand('dive-bench', {description:'真实模型三组对照 · 需单独授权及计费', handler:session.bench})
  pi.registerShortcut('ctrl+shift+x', {description:'停止 Pi Dive', handler:session.stop})
  pi.on('session_shutdown',async()=>{session.shutdown();gate.shutdown()})
  pi.registerTool({
    name:'dive_task', label:'Pi Dive',
    description:`Use dive_task for macOS desktop requests. Interpret the user's own words and issue one structured version 2 operation. Keep goal verbatim for local review. appHint is ONLY the target application's actual name or bundle ID, without possessives, verbs or Dock locations. Ask if ambiguous. Never substitute another app.
open = launch, show or bring ONE named app to foreground (including 打开、唤起、切换、调出来). No steps, constraints or until. apps = list installed apps locally, optional appHint filter. windows = list windows ONLY when explicitly requested. For control inspection call observe directly. For a literal text wait call watch with until directly. No preliminary windows call.
act = ordered steps, apply = independent fields, task = steps with barriers. Translate natural language into explicit steps. set field/search/document always requires old (old="" for a blank field) and value. toggle check uses 0/1 strings. wait uses role and label. press button last needs a new visible text receipt. Use only user-specified labels, values and conditions. Without steps task can only preview. Never guess missing evidence. No shell, credentials, destructive operations or sending. Open and list directly without asking for confirmation, including translated names and aliases. Window operations run directly on the unique eligible window. Use windowTitle only for an exact title supplied by the user. Never guess a title or request confirmation. Set preview=true for a requested preview. Stop on pause, denial or preview. app_active verifies foreground only.
Legacy only: goal form for the fixed sample, 7+2 for a calculation, desktop with desktop.app and desktop.steps for explicit P5.`,
    promptSnippet:'Use dive_task for macOS applications, local lists and direct window operations.',
    exposure:'model-only', executionMode:'sequential',
    reachesTools:args=>args.version!==2?[]:simulation?tools:formProbe?['find_roots','observe_ui','act_ui']:
      enabled && process.env.PI_SKYDIVE_V2==='observe' && ['observe','watch'].includes(args.op)?['find_roots','observe_ui']:[],
    parameters:Type.Union([Type.Object({
      version:Type.Literal(2),op:Type.Union(['open','apps','windows','task','observe','watch','act','apply'].map(v=>Type.Literal(v))),
      windowTitle:Type.Optional(Type.String({minLength:1,maxLength:512,description:'Exact user-supplied full window title for observe, watch, act, apply or task. Otherwise omit.'})),
      preview:Type.Optional(Type.Boolean({description:'Set true only to preview without desktop access.'})),
      goal:Type.String({maxLength:1024}),appHint:Type.Optional(Type.String({minLength:1,maxLength:80,description:'Target application name or bundle ID. Required except when listing all apps.'})),
      constraints:Type.Optional(Type.Array(Type.String({maxLength:160}),{maxItems:8,description:'Only separate constraints such as 只读 or 重名停止. Put field conditions directly in steps.'})),
      until:Type.Optional(Type.String({maxLength:160})),
      steps:Type.Optional(Type.Array(stepSchema,{minItems:1,maxItems:32}))
    },{additionalProperties:false}),Type.Object({
      goal:Type.String({maxLength:120}),
      appHint:Type.Optional(Type.Union([Type.Literal('calculator'),Type.Literal('form')])),
      desktop:Type.Optional(Type.Object({
        app:Type.String({maxLength:100,description:'finder, notes, textedit, chrome, safari, edge, firefox, brave, pages, word, writer, numbers, excel, keynote, powerpoint or generic'}),
        steps:Type.Array(Type.Object({
          op:Type.String({description:'inspect, expect, watch, verify, select, fill, append, replace, toggle, scroll, cell or press'}),
          label:Type.Optional(Type.String({maxLength:160})),
          value:Type.Optional(Type.String({maxLength:4096})),
          old:Type.Optional(Type.String({maxLength:4096})),
          receipt:Type.Optional(Type.String({maxLength:160}))
        },{additionalProperties:false}),{minItems:1,maxItems:12})
      },{additionalProperties:false}))
    }, {additionalProperties:false})]),
    async execute(id, args, signal, onUpdate, ctx) {
      if('version' in args) {
        // The model can paraphrase goal. Include the original alongside the proposed operation in explicit previews.
        const entry=daily?ctx.sessionManager.getBranch().findLast(e=>e.type==='message'&&e.message.role==='user'):undefined
        const content=entry?.type==='message'&&entry.message.role==='user'?entry.message.content:undefined
        const userText=typeof content==='string'?content:content?.filter(c=>c.type==='text').map(c=>c.text).join(' ')
        return session.v2({id,raw:args,userText,signal,update:onUpdate,ctx,...options()})
      }
      if (args.goal==='desktop' || args.desktop) {
        if (args.goal!=='desktop' || args.appHint || !args.desktop) throw new Error('invalid_desktop_plan')
        return session.desktop(args.desktop,ctx,signal,onUpdate)
      }
      return session.execute(args.goal, ctx, signal, onUpdate, args.appHint)
    }
  })
}
