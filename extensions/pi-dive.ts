import { VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { createSession, testedPi } from '../core/session.mjs'
import { doctor } from '../drivers/runtime.mjs'

export default function (pi: ExtensionAPI) {
  const session = createSession(VERSION)
  pi.registerCommand('dive-desktop', {
    description:'P5 本机窗口 · apps 查看配置，默认预览。示例 finder 选择 "项目草稿"',
    async handler(args,ctx) {
      const result = await session.desktop(args,ctx)
      ctx.ui.notify(result.content[0].text,result.details.reason?'warning':'info')
    }
  })
  pi.registerCommand('dive', {
    description: '本机受限任务 · /dive form 或 /dive 7+2，默认预览',
    async handler(args, ctx) {
      const result = await session.execute(args, ctx)
      ctx.ui.notify(result.content[0].text, 'info')
    }
  })
  pi.registerCommand('dive-doctor', {
    description: '只读检查 Pi、模型配置及本机助手',
    async handler(_, ctx) {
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
  pi.on('session_shutdown', session.shutdown)
  pi.registerTool({
    name:'dive_task', label:'Pi Dive',
    description:'Locally confirmed form sample (goal form), Calculator (goal 7+2), or goal desktop with desktop.app and desktop.steps. Desktop uses exact control labels and private local readback. Preview never executes. No shell, credentials, destructive actions, or sending.',
    exposure:'model-only', executionMode:'sequential',
    parameters:Type.Object({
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
    }, {additionalProperties:false}),
    async execute(_, args, signal, onUpdate, ctx) {
      if (args.goal==='desktop' || args.desktop) {
        if (args.goal!=='desktop' || args.appHint || !args.desktop) throw new Error('invalid_desktop_plan')
        return session.desktop(args.desktop,ctx,signal,onUpdate)
      }
      return session.execute(args.goal, ctx, signal, onUpdate, args.appHint)
    }
  })
}
