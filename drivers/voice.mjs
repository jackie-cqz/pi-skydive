import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { requireThat } from '../core/policy.mjs'

const run=promisify(execFile)
export function draftFromJSON(output) {
  const {text}=JSON.parse(output)
  requireThat(typeof text==='string' && text.trim() && Buffer.byteLength(text)<=1024 &&
    !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text) && !/^[!/$]/.test(text.normalize('NFKC').trim()),'invalid_draft')
  return text.trim()
}
export async function voiceInput(ctx,signal) {
  requireThat(ctx.mode==='tui' && ctx.hasUI && !ctx.ui.getEditorText(),'not_empty')
  if(!await ctx.ui.confirm('打开本机语音草稿？','面板会单独请求麦克风与本机识别权限。核对后只插入空输入框，不自动发送。',{signal}))return
  signal.throwIfAborted()
  const dir=new URL('../native/.build/voice/',import.meta.url)
  const bundle=fileURLToPath(new URL('Pi Skydive Voice.app',dir))
  const binary=bundle+'/Contents/MacOS/Voice'
  const hash=(await readFile(new URL('SHA256SUMS',dir),'utf8')).split(' ')[0]
  requireThat(createHash('sha256').update(await readFile(binary)).digest('hex')===hash,'bad_checksum')
  await run('/usr/bin/codesign',['--verify','--strict',bundle],{signal,timeout:3000})
  signal.throwIfAborted()
  const {stdout}=await run(binary,['draft'],{signal,timeout:95000,maxBuffer:4096})
  if(!stdout)return
  signal.throwIfAborted()
  requireThat(!ctx.ui.getEditorText(),'not_empty')
  ctx.ui.setEditorText(draftFromJSON(stdout))
}
