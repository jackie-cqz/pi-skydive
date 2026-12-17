import { promptFor, Fault } from './policy.mjs'

export function modelPlanner(ctx) {
  const model = ctx.model
  if (!model) throw new Fault('missing_model')
  return ({task, index, mode, signal}) => {
    const deepseek = model.provider === 'deepseek'
    let content = promptFor(task, index, mode)
    if (deepseek) content += '\nAfter the LF following the last object, write <END> on its own line. The server strips this terminator.'
    return ctx.modelRegistry.streamSimple(model, {
      messages: [{role: 'user', content, timestamp: Date.now()}]
    }, {
      signal, maxTokens: 512, timeoutMs: 25000, maxRetries: 0,
      ...(deepseek ? {onPayload: payload => ({...payload, thinking: {type: 'disabled'}, stop: ['<END>']})} : {})
    })
  }
}

// Reusable synthetic provider. The same trace can be replayed with different chunk boundaries.
export function fixturePlanner({delay = 0, split = 0} = {}) {
  return async function* ({task, index, mode, signal}) {
    const actions = task.steps.slice(index, index + (mode === 'step' ? 1 : 7))
    actions.push({op: index + actions.length === task.steps.length ? 'finish' : 'refresh'})
    const text = actions.map(a => JSON.stringify(a) + '\n')
    const chunks = split ? text.join('').match(new RegExp('[\\s\\S]{1,' + split + '}', 'g')) : text
    yield {type: 'text_start', contentIndex: 0}
    for (const delta of chunks) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay))
      signal.throwIfAborted()
      yield {type: 'text_delta', contentIndex: 0, delta}
    }
    yield {type: 'text_end', contentIndex: 0}
    yield {type: 'done', reason: 'stop', message: {}}
  }
}
