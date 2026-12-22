import {executeSchema,executePrompt,restoreV3Schema,v3InputSchema,flowSchema,flowDescription,flowPrompt,ticketSchema,ticketPrompt,runSchema,runPrompt} from './flow.ts'
import {loadRuntime,fingerprint} from '../core/bootstrap.mjs'
import {registerComputerUse} from './computer-use.ts'
import { VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'

export default function (pi: ExtensionAPI) {
  return installDive(pi)
}

export async function installDive(pi: ExtensionAPI, simulation=false,resolveRecipe?:Function,formProbe?:any,metricsSink?:Function) {
  const {settings,dailySettings,effectiveGeneral,userScope,stateStatus,dailyStatus,verifyDaily,build,stepRoles,actions,localCommand,installNestedPrivacy,createSession,
    testedPi,doctor,backend,backendVersion,diagnose,interlock,tools}=await loadRuntime()
  const currentBuild=()=>{try{return build===fingerprint()}catch{return false}}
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

  // Keep the native tools and the old goal planner mutually exclusive.
  const mode=process.env.PI_SKYDIVE_V2??'daily'
  const daily=!simulation&&!formProbe&&mode==='daily'&&VERSION===testedPi&&process.platform==='darwin'
  const native=daily&&(process.env.PI_SKYDIVE_MODE==='native'||!process.env.PI_SKYDIVE_MODE&&
    process.env.PI_SKYDIVE_PLAN===undefined&&process.env.PI_SKYDIVE_GENERAL===undefined)
  const enabled=daily||simulation||['observe','applications'].includes(mode)
  installNestedPrivacy(pi)
  let gate=interlock()
  if(enabled&&!native) pi.on('tool_call',async e=>gate.check(e))
  pi.on('session_start',async()=>{gate.shutdown();gate=interlock()})
  const config=daily?dailySettings():settings()
  const acceleration=daily&&config.plan!=="step"
  const session = createSession(VERSION,daily?{sink:metricsSink,config}:undefined)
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
    const result=await session.desktopTask({...options(),ctx,raw,localCommand:true,vision:/^(识图|OCR)\s+/iu.test(raw.goal)})
    ctx.ui.notify(result.content[0].text,result.details.reason?'warning':'info')
    return true
  }
  if(native)registerComputerUse(pi,{session,currentBuild,options,build,gate:()=>gate})
  else if(daily){
    pi.on('before_agent_start',(event,ctx)=>{
      session.flow.reset()
      if(ctx.mode==='tui'&&pi.getActiveTools().includes('dive_task'))
        event.systemPromptOptions.appendSystemPrompt+=flowPrompt+(session.flow.config.plan==='auto'?ticketPrompt:'')+(session.flow.config.general?executePrompt:'')
    })
    pi.on('tool_call',e=>{
      if(e.toolName==='dive_task'&&session.flow.halted)
        return {block:true,terminate:true,reason:'no_progress'}
    })
    pi.on('context',({messages})=>session.flow.context(messages))
    const schema=()=>v3InputSchema(actions,session.flow.config.plan,!!session.flow.config.general)
    pi.on('before_provider_request',({payload})=>{
      const restored=restoreV3Schema(payload,schema())
      return session.flow.answerRequest(restored??payload)??restored
    })
    pi.on('agent_end',async()=>{await session.flow.reset()})
    pi.on('model_select',async()=>{await session.stop()})
  }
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
      const rows=session.history().map((r,i)=>[i+1,r.state,'核验 '+r.verified,r.recovered?'回读恢复 '+r.recovered:null,
        '未确认 '+r.unknown,r.ms+' ms',r.reason].filter(Boolean).join(' · '))
      ctx.ui.notify(rows.join('\n')||'暂无记录','info')
    }
  })
  pi.registerCommand('dive-doctor', {
    description: '只读检查 Pi、模型配置及本机助手',
    async handler(_, ctx) {
      if(daily&&['','v2','v3'].includes(_.trim())){
        const status=dailyStatus()
        const current=currentBuild()
        const active=session.flow.config
        const pilots=[active.sidebar&&'侧栏分区',active.reuse!=='off'&&active.directReuse&&'复用回读',
          active.reuse!=='off'&&!active.fixedReadback&&active.earlyReadback&&'提前回读'].filter(Boolean)
        let ready=false
        try{await verifyDaily(AbortSignal.timeout(6000));ready=true}catch{}
        ctx.ui.notify(['Pi '+VERSION+' · 日常桌面入口 · '+build.slice(0,12)+(current?'':' · 请运行 /reload'),
          '启动与切换 · '+(status.applications?'已安装':'组件缺失'),
          '隔离后端 · '+(ready?'已核对 0.5.1 及助手签名':'文件缺失或校验失败'),
          native?'0.15 · 原生 Computer Use · 当前模型直接选择桌面工具':'V3 · 兼容规划模式',
          ...(native?['复用 '+active.reuse+' · 按状态编号逐步核验 · 内层规划关闭']:[
          '复用 '+active.reuse+' · 规划 '+active.plan+' · 自主 '+(active.autonomous??'off')+' · 统计 '+active.trace,
          '通用执行 '+(active.general??'off')+' · 生效 '+(effectiveGeneral(active.general,ctx.model?.provider)??'off')+
            ' · 规划模型 '+(ctx.model&&ctx.modelRegistry?.hasConfiguredAuth?.(ctx.model)!==false?'可用':'缺失或未配置')+' · 上次停止原因 '+(session.flow.lastStop??'无'),
          '同帧索引 '+(active.index===false?'关':'开')+' · 连续填写回读 '+(active.fixedReadback||active.plan==='step'?'固定':'自适应')+
            ' · 已配置的试点 '+(pilots.join('、')||'无')]),
          '运行时权限 · 执行时检查，停止键 Ctrl+Shift+X',
          '可选数字控件状态 · '+({trusted:'已授权',untrusted:'未授权',unavailable:'未安装或校验失败'}[await stateStatus()]),
          '本机 OCR · '+(status.vision?'已安装':'未安装'),
          process.env.PI_SKYDIVE_IMAGES==='1'&&ctx.model?.input?.includes('image')?'当前模型可接收单窗图像':'当前模型接收界面文字，图像仅在本机处理'].join('\n'),ready&&current?'info':'warning')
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
  pi.registerCommand('dive-fallback',{
    description:'停止并在当前扩展加载周期内关闭加速 · reuse、plan 或 all',
    async handler(args,ctx){
      const part=args.trim()||'all'
      if(!['all','reuse','plan'].includes(part))return ctx.ui.notify('请指定 reuse、plan 或 all。','warning')
      await session.rollback(part)
      const active=session.flow.config
      ctx.ui.notify('本轮已停止，未重放。复用 '+active.reuse+' · 规划 '+active.plan+'。','info')
    }
  })
  pi.registerCommand('dive-stop', {description:'停止当前桌面任务', async handler() { session.stop() }})
  pi.registerCommand('dive-export', {
    description:'导出最近一次脱敏统计',
    async handler(_, ctx) { await session.exportTrace(ctx) }
  })
  pi.registerCommand('dive-bench', {description:'真实模型三组对照 · 需单独授权及计费', handler:session.bench})
  pi.registerShortcut('ctrl+shift+x', {description:'停止 Pi Dive', handler:session.stop})
  pi.on('session_shutdown',async()=>{await session.shutdown();gate.shutdown()})
  if(native)return
  // Keep fixed tuples here. TypeBox loses the union's static type if
  // conditional arrays are spread before the first schema.
  const v2=Type.Object({
    version:Type.Literal(2),op:Type.Union(['open','apps','windows','task','observe','watch','act','apply'].map(v=>Type.Literal(v))),
    windowTitle:Type.Optional(Type.String({minLength:1,maxLength:512,description:'Exact user-supplied full window title for observe, watch, act, apply or task. Otherwise omit.'})),
    preview:Type.Optional(Type.Boolean({description:'Set true only to preview without desktop access.'})),
    goal:Type.String({maxLength:1024}),appHint:Type.Optional(Type.String({minLength:1,maxLength:80,description:'Target application name or bundle ID. Required except when listing all apps.'})),
    constraints:Type.Optional(Type.Array(Type.String({maxLength:160}),{maxItems:8,description:'Only separate constraints such as 只读 or 重名停止. Put field conditions directly in steps.'})),
    until:Type.Optional(Type.String({maxLength:160})),
    steps:Type.Optional(Type.Array(stepSchema,{minItems:1,maxItems:32}))
  },{additionalProperties:false})
  const legacy=Type.Object({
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
  }, {additionalProperties:false})
  const v3=flowSchema(actions,true)
  const parameters=!daily?Type.Union([v2,legacy]):acceleration?
    Type.Union([v3,...(config.general?[executeSchema,runSchema]:[]),config.plan==='auto'?ticketSchema:runSchema,v2,legacy]):Type.Union([v3,v2,legacy])
  pi.registerTool({
    name:'dive_task', label:'Pi Dive',
    description:daily?(config.general?executePrompt:'')+flowDescription+(acceleration?(config.plan==='auto'?ticketPrompt:runPrompt):''):`Use dive_task for macOS desktop requests. Interpret the user's own words and issue one structured version 2 operation. Keep goal verbatim for local review. appHint is ONLY the target application's actual name or bundle ID, without possessives, verbs or Dock locations. Ask if ambiguous. Never substitute another app.
open = launch, show or bring ONE named app to foreground (including 打开、唤起、切换、调出来). No steps, constraints or until. apps = list installed apps locally, optional appHint filter. windows = list windows ONLY when explicitly requested. For control inspection call observe directly. For a literal text wait call watch with until directly. No preliminary windows call.
act = ordered steps, apply = independent fields, task = steps with barriers. Translate natural language into explicit steps. set field/search/document always requires old (old="" for a blank field) and value. toggle check uses 0/1 strings. wait uses role and label. press button last needs a new visible text receipt. Use only user-specified labels, values and conditions. Without steps task can only preview. Never guess missing evidence. No shell, credentials, destructive operations or sending. Open and list directly without asking for confirmation, including translated names and aliases. Window operations run directly on the unique eligible window. Use windowTitle only for an exact title supplied by the user. Never guess a title or request confirmation. Set preview=true for a requested preview. Stop on pause, denial or preview. app_active verifies foreground only.
Legacy only: goal form for the fixed sample, 7+2 for a calculation, desktop with desktop.app and desktop.steps for explicit P5.`,
    promptSnippet:'Use dive_task for macOS applications, local lists and direct window operations.',
    exposure:'model-only', executionMode:'sequential',
    reachesTools:args=>args.version!==2?[]:simulation?tools:formProbe?['find_roots','observe_ui','act_ui']:
      enabled && process.env.PI_SKYDIVE_V2==='observe' && typeof args.op==='string' && ['observe','watch'].includes(args.op)?['find_roots','observe_ui']:[],
    parameters,
    async execute(id, args, signal, onUpdate, ctx) {
      if(!currentBuild()){
        session.stop()
        const text='执行器文件已更新，本轮停止。请在 Pi 中运行 /reload。'
        ctx.ui.notify(text,'warning')
        return {content:[{type:'text',text}],details:{state:'paused',reason:'reload_required'},terminate:true}
      }
      if(daily&&session.flow.readOnly&&(!('version' in args)||args.version!==3))
        return {content:[{type:'text',text:'本轮桌面写入已停止，请勿重试。'}],details:{state:'paused',reason:'read_only'}}
      // Never fall back to the model's goal when an original message is absent.
      const entry=ctx.sessionManager.getBranch().findLast(e=>e.type==='message'&&e.message.role==='user')
      const content=entry?.type==='message'&&entry.message.role==='user'?entry.message.content:undefined
      const userText=typeof content==='string'?content:content?.map(c=>c.type==='text'?c.text:'').join('\n')
      if('version' in args) {
        if(args.version===3){
          const result=await session.desktopTask({id,raw:args,signal,userText,userEntry:entry?.id,update:onUpdate,ctx,...options()})
          if(result.details)result.details.build=build.slice(0,12)
          return result
        }
        return session.desktopTask({id,raw:args,userText,signal,update:onUpdate,ctx,...options()})
      }
      if(userScope(userText)!=='normal')
        return {content:[{type:'text',text:'用户原话限制了操作，保持只读。'}],details:{state:'paused',reason:'user_restricted'}}
      if (args.goal==='desktop' || args.desktop) {
        if (args.goal!=='desktop' || args.appHint || !args.desktop) throw new Error('invalid_desktop_plan')
        return session.desktop(args.desktop,ctx,signal,onUpdate)
      }
      return session.execute(args.goal, ctx, signal, onUpdate, args.appHint)
    }
  })
}
