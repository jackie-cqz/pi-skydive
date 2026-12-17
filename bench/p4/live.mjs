import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compare, summarize } from './compare.mjs'
import { modelPlanner } from '../../core/planner.mjs'
import { doctor, openNative } from '../../drivers/runtime.mjs'

// Only a human-invoked command in a Pi terminal can start paid paired trials.
export async function benchmark(ctx, signal, args) {
  if (ctx.mode !== 'tui' || !ctx.hasUI || !ctx.model) return
  const command = /^(form|7\+2)(?: (10|30))?$/.exec(args)
  if (!command) return ctx.ui.notify('用法 /dive-bench form 或 /dive-bench 7+2，可追加 10 或 30 指定组数','warning')
  const goal = command[1]
  const pairs = Number(command[2] ?? 10)
  const d = await doctor()
  if (!d.ready) return ctx.ui.notify('助手不可用 · ' + d.status,'error')
  const model = ctx.model.provider + '/' + ctx.model.id
  const plan = modelPlanner(ctx)
  const name = 'dive-bench-' + Date.now() + '.json'
  const confirmed = await ctx.ui.confirm('允许模型对照测试？',[
    model + ' · ' + goal + ' · 随机次序 ' + pairs + ' 组，共 ' + (pairs*3) + ' 轮。',
    '仅发送固定样本的字段标识或算式、已完成步数与动作格式。预计 ' +
      (goal === 'form' ? 4 : 6)*pairs + ' 次请求，含重规划最多 ' + (22*pairs) + ' 次，可能产生费用。',
    '脱敏统计保存到当前目录 ' + name
  ].join('\n'), {signal})
  if (!confirmed) return
  if (!await ctx.ui.confirm('允许本次真实窗口对照？',
    goal === 'form' ? (pairs*3) + ' 个独立样本，分别选窗确认写入 APRIL 和 3。' :
    '每次仅计算 7+2，需自行将系统计算器恢复到空闲 0 后再授权。助手不会清空已有计算。', {signal})) return
  const rows = []
  try {
    await compare({
      goals:[goal], pairs, plan, signal,
      open:async (task,{pair,mode}) => {
        ctx.ui.setStatus('dive','对照 ' + pair + '/' + pairs + ' · ' + mode)
        return openNative(task,{signal})
      }, log:r => rows.push(r)
    })
  } finally {
    ctx.ui.setStatus('dive',undefined)
    await writeFile(join(ctx.cwd,name),JSON.stringify({model,summary:summarize(rows,'model+native',pairs),rows},null,2),
      {flag:'wx',mode:0o600})
    ctx.ui.notify('已记录 ' + rows.length + '/' + (pairs*3) + ' 轮 · ' + name,'info')
  }
}
