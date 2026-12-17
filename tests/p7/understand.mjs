import { decodeLine } from '../../core/stream.mjs'
import { requireThat } from '../../core/policy.mjs'
import { totals } from '../../core/controller.mjs'

export const utterance='帮我把测试表单的分类填成绿组，等代号那一栏出来了填 Q-27，最后点一下预览，看看有没有显示预览完成。'

export async function interpret(input,registry,signal) {
  requireThat(input===utterance,'unknown_fixture')
  const model=registry.find('deepseek','deepseek-v4-flash')
  requireThat(model?.provider==='deepseek' && model.id==='deepseek-v4-flash' &&
    new URL(model.baseUrl).origin==='https://api.deepseek.com' && registry.hasConfiguredAuth(model),'missing_model')
  const content=[
    '把下面这句测试表单指令解析为单个 JSON 对象。只输出 JSON，不使用 Markdown。',
    '格式 {"field":"第一栏标签","value":"第一栏值","waitFor":"等待出现的栏标签","nextValue":"第二栏值","button":"按钮标签","receipt":"预期显示的原文"}。',
    '只提取原文中的最短完整标签和值。去掉引导语，不要推断信息。缺少信息输出空对象。',
    input
  ].join('\n')
  const events=registry.streamSimple(model,{messages:[{role:'user',content,timestamp:Date.now()}]},{
    signal,maxTokens:256,maxRetries:0,timeoutMs:16000,
    onPayload:payload=>({...payload,thinking:{type:'disabled'}})
  })
  let text='',usage
  for await(const event of events) {
    if(event.type==='text_delta')text+=event.delta
    requireThat(text.length<=1024 && event.type!=='error','interpretation_failed')
    if(event.type==='done' && event.reason==='stop')usage=totals([event.message?.usage])
  }
  requireThat(usage,'incomplete_response')
  const data=decodeLine(text.trim())
  const {field,value,waitFor,nextValue,button,receipt}=data
  requireThat(Object.keys(data).length===6 && [field,value,waitFor,nextValue,button,receipt].every(
    v=>typeof v==='string' && v.length && input.includes(v)),'invalid_interpretation')
  const goal='请在「'+field+'」填写「'+value+'」，等待「'+waitFor+'」出现后填写「'+nextValue+'」，再点击「'+button+'」，核对「'+receipt+'」'
  return {goal,usage}
}
