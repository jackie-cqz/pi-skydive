import { writeFileSync } from 'node:fs'
import { prompt, measure } from './plan.mjs'

export default function (pi) {
  pi.on('session_start', async (_, ctx) => {
    const model = ctx.model
    const variant = process.env.P0_VARIANT
    if (variant !== 'plain' && variant !== 'stop') return
    const content = variant === 'plain' ? prompt :
      prompt + '\nAfter the LF following finish, write the literal terminator <END> on a separate line. The server strips this terminator.'
    if (ctx.mode !== 'rpc' || process.env.P0_LIVE !== '10' ||
        model?.provider !== 'deepseek' || model.id !== 'deepseek-v4-flash' ||
        new URL(model.baseUrl).origin !== 'https://api.deepseek.com') return
    const report = {variant, model: model.provider + '/' + model.id, node: process.version,
                    reasoning: 'off', maxTokens: 384, runs: []}
    for (let i = 1; i <= 10; i++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 30000)
      let status = null
      const start = performance.now()
      const events = ctx.modelRegistry.streamSimple(model, {
        messages: [{role: 'user', content, timestamp: Date.now()}]
      }, {
        maxRetries: 0, maxTokens: report.maxTokens, timeoutMs: 30000,
        signal: controller.signal,
        onResponse: response => { status = response.status },
        onPayload: payload => ({...payload, thinking: {type: 'disabled'},
          ...(variant === 'stop' ? {stop: ['<END>']} : {})})
      })
      const row = await measure(events, () => Math.round((performance.now() - start) * 100) / 100)
      clearTimeout(timer)
      report.runs.push({i, status, ...row})
      writeFileSync('model.json', JSON.stringify(report, null, 2) + '\n', {flag: i === 1 ? 'wx' : 'w'})
      if (row.end === null || ['error','aborted'].includes(row.reason)) break
    }
  })
}
