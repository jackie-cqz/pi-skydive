// Opt-in QA command. Load explicitly in a disposable TUI. Never registered by the package.
import { VERSION, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { writeFileSync } from 'node:fs'
import { compare, summarize } from './compare.mjs'
import { modelPlanner } from '../../core/planner.mjs'
import { openNative, doctor } from '../../drivers/runtime.mjs'
import { Simulation } from '../../drivers/simulated.mjs'
import { testedPi } from '../../core/session.mjs'
import { Fault } from '../../core/policy.mjs'

export default function (pi: ExtensionAPI) {
  let running: AbortController | undefined
  pi.on('session_shutdown', () => { running?.abort() })
  pi.registerShortcut('ctrl+shift+x', {description:'Stop pilot',handler() { running?.abort() }})
  pi.registerCommand('dive-pilot', {
    description:'Isolated paired trials with synthetic form or arithmetic state',
    async handler(raw, ctx) {
      if (running || VERSION !== testedPi || ctx.mode !== 'tui' || !ctx.hasUI ||
          ctx.model?.provider !== 'deepseek' || ctx.model.id !== 'deepseek-v4-flash' ||
          new URL(ctx.model.baseUrl).origin !== 'https://api.deepseek.com') return
      const [kind, budget] = raw.trim().split(/ +/)
      if (!['form','sim-form','sim-calc'].includes(kind) || !/^[1-9][0-9]?$/.test(budget)) return
      const native = kind === 'form'
      const goal = kind === 'sim-calc' ? '7+2' : 'form'
      if (native && !(await doctor()).ready) return ctx.ui.notify('Helper unavailable','error')
      const source = native ? 'model+native' : 'model+simulation'
      if (!await ctx.ui.confirm('DeepSeek V4 Flash · ' + kind + ' · 最多 ' + budget + ' 次付费请求',
        '仅发送合成任务状态。30 轮配对，脱敏结果写入 pilot-' + kind + '.json。')) return
      if (native && !await ctx.ui.confirm('仅授权本批自建表单 A？',
        '每轮新建独立测试窗口并写入 APRIL 和 3。不会操作其他应用。')) return
      const controller = running = new AbortController()
      const signal = AbortSignal.any([controller.signal,ctx.signal].filter(Boolean))
      const planner = modelPlanner(ctx)
      let calls = 0
      const rows: any[] = []
      const file = 'pilot-' + kind + '.json'
      const save = (flag: string) => writeFileSync(file,JSON.stringify({
        model:'deepseek/deepseek-v4-flash',thinking:'off',calls,summary:summarize(rows,source),rows
      },null,2) + '\n',{flag,mode:0o600})
      try {
        save('wx')
        await compare({
          goals:[goal],signal,
          plan:(options: any) => {
            if (calls >= Number(budget)) { controller.abort(); throw new Fault('budget') }
            calls++
            return planner(options)
          },
          open:(task: any) => native ? openNative(task,{signal,test:'normal'}) : new Simulation(task),
          log:(r: any) => {
            rows.push(r)
            save('w')
            ctx.ui.setStatus('pilot', rows.length + '/30 · ' + r.state)
            if (r.reason === 'model_error' || r.reason === 'runtime_error') controller.abort()
          }
        })
      } catch {
        ctx.ui.notify('Pilot stopped','warning')
      } finally {
        running = undefined
        ctx.ui.setStatus('pilot',undefined)
        ctx.ui.notify('Pilot complete · ' + rows.length + ' trials · ' + calls + ' calls','info')
      }
    }
  })
}
