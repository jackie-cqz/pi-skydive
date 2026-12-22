import {createEffects} from './effects.mjs'
import {operation} from './trace.mjs'
import {createFlow} from './flow.mjs'
import {createComputerUse} from './computer-use.mjs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Fault, requireThat, taskFor, publicState } from './policy.mjs'
import { fixturePlanner, modelPlanner } from './planner.mjs'
import { run } from './controller.mjs'
import { Simulation } from '../drivers/simulated.mjs'
import { doctor, openNative, openDesktop } from '../drivers/runtime.mjs'
import { compileDesktop, parseDesktop, describeDesktop, profiles } from './desktop.mjs'
import { benchmark } from '../bench/p4/live.mjs'

export const testedPi = '1.4.0'
const choices = ['本地预览 · 不联网', '模型预览 · 不写入', '执行 · 整段', '执行 · 流式（试验）', '执行 · 逐步', '取消']
const titles = {paused:'已暂停', cancelled:'已取消', unverified:'存在未确认写入', preview:'预览通过', verified:'已核验'}
const answer = (text, details = {}) => ({content:[{type:'text', text}], details})

export function createSession(version, services = {doctor, openNative, openDesktop}) {
  let current, last
  let lifecycle=0
  const effects=createEffects()
  const flow=createFlow(services.api,{effects,config:services.config,sink:services.sink})
  const computer=createComputerUse({api:services.api,effects,config:services.config,sink:services.sink})
  const history=[]
  const commitReceipts=new Set()
  function remember(report,exported=report) {
    last=JSON.stringify(exported,null,2)+'\n'
    history.unshift({operationId:report.operationId,attempts:report.attempts??report.sent??0,
      skipped:report.skipped??0,recovered:report.recovered??0,
      requests:report.modelRequests??report.rounds??0,usage:report.usage??null,state:report.state,verified:report.verified??0,unknown:report.unknown??(report.state==='unverified'?1:0),
      ms:Math.round(report.times?.total??0),reason:report.reason??report.stopReason??null})
    if(history.length>20) history.pop()
  }
  async function desktopTask(options) {
    const {ctx,signal}=options
    if(ctx.mode!=='tui'||!ctx.hasUI) return answer('仅限 Pi 交互终端，未执行。')
    if(current) return answer('已有任务，请先停止。')
    const local=current=new AbortController()
    const active=AbortSignal.any([signal,ctx.signal,local.signal].filter(Boolean))
    last=undefined
    const op=operation(),session=lifecycle
    const save=report=>{
      const row=op.finish(report,active.aborted)
      if(row&&session===lifecycle)remember(row,options.raw.version===2&&!active.aborted?report:row)
    }
    const cancel=()=>{effects.stop();if(!options.native)save();void flow.stop();void computer.stop()}
    active.addEventListener('abort',cancel,{once:true})
    try {
      active.throwIfAborted()
      if(options.raw.version===3){
        requireThat(options.enabled&&options.daily&&version===testedPi,'backend_disabled')
        ctx.ui.setStatus('dive','操作桌面 · Ctrl+Shift+X 停止')
        const result=await (options.native?computer:flow).run({...options,stats:op.stats,signal:active,
          images:process.env.PI_SKYDIVE_IMAGES==='1'&&ctx.model?.input?.includes('image')===true})
        save(result.details)
        return result
      }
      await flow.release?.()
      const {executeV2}=await import('./session-v2.mjs')
      const result=await executeV2({...options,effects,stats:op.stats,commitReceipts,signal:active,enabled:options.enabled&&version===testedPi})
      save(result.details)
      return result
    } catch(e){
      const reason=active.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
      const details={state:op.stats.unknown?'unverified':active.aborted?'cancelled':'paused',reason,
        attempts:op.stats.attempts,verified:op.stats.verified,unknown:op.stats.unknown}
      save(details)
      return answer('桌面任务未完成 · '+reason,details)
    } finally {
      active.removeEventListener('abort',cancel)
      if(current===local) current=undefined
      ctx.ui.setStatus('dive',undefined)
    }
  }
  const stop = () => { current?.abort();return Promise.all([flow.stop(),computer.stop()]) }
  async function desktop(input,ctx,signal,update) {
    if (ctx.mode !== 'tui' || !ctx.hasUI) return answer('仅限 Pi 交互终端，未执行。')
    if (current) return answer('已有任务，请先停止。')
    const session=lifecycle
    const local = current = new AbortController()
    const active = AbortSignal.any([signal,ctx.signal,local.signal].filter(Boolean))
    last = undefined
    try {
      active.throwIfAborted()
      if (typeof input==='string' && ['','apps'].includes(input.trim())) {
        return answer('P5 支持的配置（未检查本机安装）\n'+profiles.map(p=>p.id+' · '+p.name).join('，')+
          '\n示例 /dive-desktop finder 选择 "项目草稿"')
      }
      const task = typeof input==='string' ? parseDesktop(input) : compileDesktop(input)
      const summary = describeDesktop(task)
      const menu = ['仅预览计划 · 不访问应用',task.writes?'选窗并确认写入':'选窗并只读核验','取消']
      const selected = await ctx.ui.select(summary,menu,{signal:active})
      active.throwIfAborted()
      if (selected===menu[0]) return answer('计划预览通过 · '+task.profile.name+' · '+task.steps.length+' 步，未读取窗口。',
        {state:'preview',profile:task.profile.id,operations:task.steps.length,writes:0,simulated:true})
      if (selected!==menu[1]) return answer('已取消。')
      requireThat(version===testedPi,'pi_version')
      if (!await ctx.ui.confirm('仅限前台选定窗口，确认继续？',summary+
        '\n仅本机执行，先绑定再在独立面板核对。界面回读不能证明已存盘。',{signal:active})) return answer('已取消。')
      active.throwIfAborted()
      ctx.ui.setStatus('dive','Pi Dive · 等待目标窗口')
      const driver = await (services.openDesktop??openDesktop)(task,{signal:active})
      const report = await run({task,driver,plan:fixturePlanner(),mode:'batch',signal:active,onProgress:p=>{
        const text = '窗口核验 '+p.verified+'/'+task.steps.length
        ctx.ui.setStatus('dive',text)
        update?.(answer(text,p))
      }})
      report.profile = task.profile.id
      report.mode = 'desktop'
      report.localBatches = report.rounds
      report.modelRequests = 0
      delete report.rounds
      if(session===lifecycle)remember(report)
      return answer([titles[report.state],task.profile.name,'界面核验 '+report.verified+'/'+task.steps.length,
        report.reason].filter(Boolean).join(' · '),report)
    } catch(e) {
      const reason = active.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
      return answer('桌面任务未完成 · '+reason,{state:'paused',reason})
    } finally {
      if (current===local) current = undefined
      ctx.ui.setStatus('dive',undefined)
    }
  }
  async function execute(goal, ctx, signal, update, appHint) {
    if (ctx.mode !== 'tui' || !ctx.hasUI) return answer('仅限 Pi 交互终端，未执行。')
    if (current) return answer('已有任务，请先停止。')
    const session=lifecycle
    const local = current = new AbortController()
    last = undefined
    const started = performance.now()
    const active = AbortSignal.any([signal,ctx.signal,local.signal].filter(Boolean))
    try {
      const task = taskFor(goal)
      requireThat(!appHint || appHint === task.kind, 'target_mismatch')
      active.throwIfAborted()
      const selected = choices.indexOf(await ctx.ui.select(task.label, choices, {signal: active}))
      if (selected < 0 || selected === 5) return answer('已取消。')
      const preview = selected < 2
      const offline = selected === 0
      const model = ctx.model
      const mode = selected === 2 ? 'batch' : selected === 4 ? 'step' : 'stream'
      active.throwIfAborted()
      if (!preview) {
        requireThat(version === testedPi, 'pi_version')
        const diagnostic = await (services.doctor??doctor)()
        requireThat(diagnostic.ready, diagnostic.status)
      }
      if (!offline) {
        requireThat(model, 'missing_model')
        const provider = model.provider + '/' + model.id
        const max = mode === 'step' ? 16 : 3
        const body = [provider + ' · 最多 ' + max + ' 次，可能产生费用。',
          '发送以下状态及动作格式，后续仅更新已核验步数和算式进度。',
          JSON.stringify(publicState(task, 0)), '不会附带会话、截图、窗口标题或表单值。'].join('\n')
        if (!await ctx.ui.confirm('允许发送给模型？', body, {signal: active})) return answer('已取消。')
      }
      active.throwIfAborted()
      if (!preview && !await ctx.ui.confirm('允许本次写入？',
        task.label + ' · 最多 ' + task.steps.length + ' 次写入，30 秒。请在原生窗口选定目标。', {signal: active}))
        return answer('已取消。')
      active.throwIfAborted()
      const plan = offline ? fixturePlanner() : modelPlanner({model,modelRegistry:ctx.modelRegistry})
      ctx.ui.setStatus('dive', preview ? 'Pi Dive · 预览' : 'Pi Dive · 等待本机选窗')
      const driver = preview ? new Simulation(task) : await (services.openNative??openNative)(task, {signal:active})
      const ready = performance.now() - started
      const report = await run({task, plan, mode, driver, signal:active, onProgress: p => {
        const text = (preview ? '模拟' : '回读') + ' ' + p.verified + '/' + task.steps.length
        ctx.ui.setStatus('dive', 'Pi Dive · ' + text)
        update?.(answer(text, p))
      }})
      report.times.beforeRun = ready
      report.times.wall = performance.now() - started
      if(session===lifecycle)remember(report)
      const cost = report.usage?.cost.total
      const usage = offline ? '本地模拟' : (report.usage?.totalTokens ?? '未知') + ' tokens，估算费用 ' +
        (cost > 0 ? '$' + cost.toFixed(6) : '未知')
      const evidence = task.kind === 'calculator' && ['verified','preview'].includes(report.state)
        ? (preview ? ' · 预计结果 ' : ' · 结果 ') + task.result : ''
      const text = [titles[report.state] + evidence, (preview ? '模拟步骤 ' : '已核验 ') + report.verified +
        '/' + task.steps.length, report.reason, usage].filter(Boolean).join(' · ')
      return {...answer(text, report), ...(cost != null ? {usage: report.usage} : {})}
    } catch (e) {
      const code = active.aborted ? 'cancelled' : e instanceof Fault ? e.message : 'runtime_error'
      return answer(code === 'unsupported_goal' ? '支持 /dive form、/dive 7+2 或 /dive 123×456。' :
        '未完成 · ' + code, {state:'paused', reason:code})
    } finally {
      if (current === local) current = undefined
      ctx.ui.setStatus('dive', undefined)
    }
  }
  async function exportTrace(ctx) {
    if (!last || ctx.mode !== 'tui' || !ctx.hasUI) return
    const trace = last
    const name = 'pi-dive-' + Date.now() + '.json'
    if (!await ctx.ui.confirm('导出最近一次脱敏统计？', '保存到当前目录 ' + name)) return
    if (last !== trace) return ctx.ui.notify('任务已更换，未导出。', 'warning')
    await writeFile(join(ctx.cwd, name), trace, {flag:'wx', mode:0o600})
    ctx.ui.notify('已保存 ' + name, 'info')
  }
  async function voice(_,ctx) {
    if(current||ctx.mode!=='tui'||!ctx.hasUI||version!==testedPi) return
    const local=current=new AbortController()
    try {
      const {voiceInput}=await import('../drivers/voice.mjs')
      await voiceInput(ctx,AbortSignal.any([local.signal,ctx.signal].filter(Boolean)))
    } catch {
      ctx.ui.notify('语音草稿未填入。请检查本机构建、权限和输入框。','warning')
    } finally {if(current===local)current=undefined}
  }
  async function bench(args, ctx) {
    if (current || version !== testedPi) return ctx.ui.notify('任务进行中或 Pi 版本未验证','warning')
    const session=lifecycle
    const local = current = new AbortController()
    try {
      await benchmark(ctx, AbortSignal.any([local.signal,ctx.signal].filter(Boolean)), args.trim())
    } catch {
      ctx.ui.notify('对照测试中止，请检查授权、模型与报告目录。','warning')
    } finally { current = undefined }
  }
  return {execute, desktop, flow, computer, desktopTask,async rollback(part){
    current?.abort()
    await Promise.all([flow.disable(part),computer.stop()])
    computer.configure(flow.config)
  }, v2:desktopTask, voice, stop, bench, exportTrace, history:()=>structuredClone(history), shutdown() { const closed=stop(); lifecycle++; last = undefined;history.length=0;commitReceipts.clear();effects.clear();return closed }}
}
