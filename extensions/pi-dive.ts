import {dailyStatus,verifyDaily} from '../drivers/daily.mjs'
import {dailyRequest} from '../core/daily.mjs'
import {installNestedPrivacy} from '../core/nested-privacy.mjs'
import { VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { createSession, testedPi } from '../core/session.mjs'
import { doctor } from '../drivers/runtime.mjs'

import { backend, version as backendVersion, diagnose, interlock, tools } from '../drivers/pi-computer-use.mjs'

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
  async function localInput(text,ctx,explicit=false){
    if(!daily||ctx.mode!=='tui'||!ctx.hasUI)return false
    let raw
    try{raw=dailyRequest(text,{explicit})}catch{
      ctx.ui.notify('桌面任务的应用或目标不明确，未执行。','warning')
      return true
    }
    if(!raw)return false
    const result=await session.v2({...options(),ctx,raw,vision:explicit&&/^(识图|OCR)\s+/iu.test(text.trim())})
    ctx.ui.notify(result.content[0].text,result.details.reason?'warning':'info')
    return true
  }
  if(daily)pi.on('input',async(event,ctx)=>{
    if(event.source!=='interactive'||event.images?.length||event.streamingBehavior||event.text.startsWith('/'))return
    if(await localInput(event.text,ctx))return {action:'handled'}
  })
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
      if(await localInput(args,ctx,true))return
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
          '只读和写入 · 手动选窗，写入前核对步骤，默认预览',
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
    description:'Use dive_task for macOS desktop requests, including opening or switching apps (打开微信), observing windows, waiting for text and editing labelled controls. Always preserve the user request. The user approves locally. For a natural language desktop goal use version 2 with op task, appHint and the original goal. Only specify steps if exact labels and old values are known. Never invent evidence. Locally confirmed form sample (goal form), Calculator (goal 7+2), or goal desktop with desktop.app and desktop.steps. Desktop uses exact control labels and private local readback. Preview never executes. No shell, credentials, destructive actions, or sending.',
    exposure:'model-only', executionMode:'sequential',
    reachesTools:args=>args.version!==2?[]:simulation?tools:formProbe?['find_roots','observe_ui','act_ui']:
      enabled && process.env.PI_SKYDIVE_V2==='observe' && ['observe','watch'].includes(args.op)?['find_roots','observe_ui']:[],
    parameters:Type.Union([Type.Object({
      version:Type.Literal(2),op:Type.Union(['task','observe','watch','act','apply'].map(v=>Type.Literal(v))),
      goal:Type.String({maxLength:1024}),appHint:Type.String({maxLength:80}),
      constraints:Type.Optional(Type.Array(Type.String({maxLength:160}),{maxItems:8})),
      until:Type.Optional(Type.String({maxLength:160})),
      steps:Type.Optional(Type.Array(Type.Object({
        op:Type.String({description:'set, toggle, press, verify or wait'}),
        role:Type.String(),label:Type.String(),parent:Type.Optional(Type.String()),value:Type.Optional(Type.String()),
        old:Type.Optional(Type.String()),receipt:Type.Optional(Type.String())
      },{additionalProperties:false}),{minItems:1,maxItems:32}))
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
      if('version' in args) return session.v2({id,raw:args,signal,update:onUpdate,ctx,...options()})
      if (args.goal==='desktop' || args.desktop) {
        if (args.goal!=='desktop' || args.appHint || !args.desktop) throw new Error('invalid_desktop_plan')
        return session.desktop(args.desktop,ctx,signal,onUpdate)
      }
      return session.execute(args.goal, ctx, signal, onUpdate, args.appHint)
    }
  })
}
