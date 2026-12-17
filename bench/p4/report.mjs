import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { summarize } from './compare.mjs'

const modes = {step:'A 逐步',batch:'B 整段',stream:'C 流式'}
const tasks = {form:'双字段表单',calculator:'计算器'}
const inputs = {
  'model+native':'真实模型与原生窗口','model+simulation':'真实模型与模拟窗口',
  'fixture+native':'合成规划与原生窗口','fixture+simulation':'合成规划与模拟窗口'
}
const fmt = (value, precision=3) => Number.isFinite(value) ? value.toFixed(precision) : '—'
const pct = (value,range) => range ? fmt(value,2)+'%（'+range.map(x=>fmt(x,2)).join(' 至 ')+'）' : '—'
const code = s => /^[a-zA-Z_]{1,32}$/.test(s??'') ? s : 'unknown'

export function render({summary,rows}) {
  if (!Object.hasOwn(inputs,summary.source) || !Array.isArray(rows)) throw Error('Invalid benchmark file')
  const {source,expectedPairs,byTask} = summarize(rows,summary.source,summary.expectedPairs)
  const fixture = source.startsWith('fixture')
  const lines = ['# Pi Skydive 三种执行模式对照','',
    inputs[source]+'。每个任务计划 '+expectedPairs+' 组，每组随机排列三种模式。共记录 '+rows.length+' 轮。','',
    '首步从驱动就绪计至首次独立回读，完成计至最终独立回读。表中时间为中位数，单位毫秒。准备时间包括启动和选窗，整轮包括准备与清理。失败计入分母，配对时延仅比较双方均成功的同组记录。','']
  if (source !== 'model+native') lines.push('本轮仅验证控制流程，不判定真实桌面的性能收益。','')
  if (fixture) lines.push('请求次数为合成规划轮数，无付费调用。','')
  for (const [kind,{counts,paired,performanceGate,unsafe}] of Object.entries(byTask)) {
    if (!Object.hasOwn(tasks,kind)) throw Error('Unknown task')
    lines.push('## '+tasks[kind],'',
      '| 模式 | 成功 | 超时 | 准备 | 首步 | 完成 | 整轮 | 请求 | 额外规划 | 缓存命中轮数 | tokens | 美元 |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (const [mode,c] of Object.entries(counts)) {
      const usage = fixture ? ['—','—','—'] : [c.unknownUsage?'未知':c.cached,c.tokens??'未知',
        c.costUSD===null?'未知':fmt(c.costUSD,6)]
      lines.push('| '+[modes[mode],c.passed+'/'+c.n,c.timedOut,fmt(c.readyMs),fmt(c.firstMs),
        fmt(c.totalMs),fmt(c.wallMs),c.requests,c.replans,...usage].join(' | ')+' |')
    }
    lines.push('','| 对照 | 有效对 | 首步缩短 ms | 首步提速 %（范围） | 完成增加 ms | 完成变化 %（范围） |',
      '| --- | ---: | ---: | ---: | ---: | ---: |')
    for (const [base,p] of Object.entries(paired)) {
      lines.push('| '+['C 相对 '+modes[base],p.n,fmt(p.firstGainMs),pct(p.firstGainPct,p.firstRangePct),
        fmt(p.totalChangeMs),pct(p.totalChangePct,p.totalRangePct)].join(' | ')+' |')
    }
    lines.push('',unsafe ? '发现异常写入或核验记录不一致，须停止写入并复查。' :
      performanceGate===null ? '未判定性能门槛。' : performanceGate ? '该任务通过性能门槛，仍需独立核验安全条件。' :
      '该任务未达到性能门槛。','')
    const failed = rows.filter(r=>r.kind===kind && (r.reason || r.state !== (r.simulated?'preview':'verified')))
    if (failed.length) {
      lines.push('| 组号 | 模式 | 原因 | 已派发 | 已核验 | 代次 | 派发 ms | 最后回读 ms |',
        '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |')
      for (const r of failed) lines.push('| '+[fmt(r.pair,0),modes[r.mode],code(r.reason??r.state),
        fmt(r.sent,0),fmt(r.verified,0),fmt(r.epoch,0),fmt(r.times.dispatch),fmt(r.times.lastRead)].join(' | ')+' |')
      lines.push('')
    } else lines.push('未记录失败轮次。','')
  }
  return lines.join('\n')+'\n'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(render(JSON.parse(await readFile(process.argv[2],'utf8'))))
}
