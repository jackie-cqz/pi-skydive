// Only locally computed plans and public fixture identifiers cross the model boundary.
export class Fault extends Error {}
export function requireThat(condition, reason = 'protocol') {
  if (!condition) throw new Fault(reason)
}

export function taskFor(goal) {
  requireThat(typeof goal === 'string' && goal.length <= 120, 'unsupported_goal')
  const text = goal.trim().replace(/^(?:请)?只在计算器中计算\s*([1-9]\d{0,5}\s*[+×xX*]\s*[1-9]\d{0,5})[，,]\s*读回结果后停下[。.]?$/u,'$1')
  if (/^(?:form|(?:填写)?(?:双字段|样本|测试)?表单)(?:\s+APRIL\s+3)?$/i.test(text)) {
    return {kind: 'form', label: '自建表单 · 代号 APRIL，数量 3', steps: [
      {op: 'set', ref: 'code', valueRef: 'sampleCode'},
      {op: 'set', ref: 'quantity', valueRef: 'sampleQuantity'}
    ]}
  }
  const arithmetic = text.match(/^(?:(?:打开指定的)?计算器(?:窗口)?[，, ]*)?(?:计算|calc)?\s*([1-9]\d{0,5})\s*([+×*xX])\s*([1-9]\d{0,5})$/)
  requireThat(arithmetic, 'unsupported_goal')
  const [, a, sign, b] = arithmetic
  const plus = sign === '+'
  const symbol = plus ? '+' : '×'
  const result = String(plus ? Number(a) + Number(b) : Number(a) * Number(b))
  requireThat(a.length + b.length <= 12 && result.length <= 10, 'unsupported_goal')
  const digits = (s, key) => [...s].map((d, i) =>
    ({op: 'press', ref: 'b' + d, expect: {[key]: s.slice(0, i + 1)}}))
  const expression = a + symbol + b
  return {kind: 'calculator', label: '计算器 · ' + expression, expression, result, steps: [
    ...digits(a, 'display'), {op: 'press', ref: plus ? 'add' : 'mul', expect: {operator: symbol}},
    ...digits(b, 'operand'), {op: 'press', ref: 'eq', expect: {result}}
  ]}
}

export function publicState(task, index) {
  requireThat(Number.isInteger(index) && index >= 0 && index <= task.steps.length, 'evidence')
  if (task.kind === 'form') return {task: 'form', fields: ['code', 'quantity'], verified: index}
  return {task: task.expression, verified: index, current: index ? task.steps[index-1].expect : {display: '0'}}
}

export function promptFor(task, index, mode) {
  const limit = mode === 'step' ? 1 : 7
  const count = Math.min(limit, task.steps.length - index)
  const arithmeticStep = mode === 'step' && task.kind === 'calculator'
  const cursor = arithmeticStep ? (task.expression + '=').slice(index) : ''
  return [
    'You plan one scoped local desktop task. Only output NDJSON, one compact JSON object per line.',
    'State: ' + JSON.stringify(publicState(task, index)),
    task.kind === 'form'
      ? 'Set code then quantity. Use {"op":"set","ref":"code","valueRef":"sampleCode"} and {"op":"set","ref":"quantity","valueRef":"sampleQuantity"}.'
      : 'Enter each digit of the expression then equals. Emit {"op":"press","ref":"b4","expect":{"display":"4"}} for a digit 4. For digits use b0 to b9. For + use add, × use mul, equals use eq. expect must have exactly one string: display for the accumulated left digits, operator for the operator symbol, operand for the accumulated right digits, result for the answer without grouping.',
    arithmeticStep
      ? 'Remaining keys in order: ' + cursor + '. Press ONLY the first remaining key "' + cursor[0] +
        '". The only key inside expect must be "' + Object.keys(task.steps[index].expect)[0] +
        '". Use the full expression to compute its string value. Do not repeat a previous key.'
      : 'Skip the first ' + index + ' already verified actions. Emit exactly the next ' + count + ' actions.',
    'Then emit ' + JSON.stringify({op: index + count === task.steps.length ? 'finish' : 'refresh'}) + '.',
    'End EVERY line including the last JSON with LF. No comments, markdown or additional keys.'
  ].join('\n')
}
