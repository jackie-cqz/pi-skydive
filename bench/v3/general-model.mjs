// Explicit paid opt-in. Use a temporary directory and the user's model
// registry, with all other extensions, tools and context files disabled.
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {families,summary} from './general.mjs'

const [flag,count]=process.argv.slice(2)
assert.equal(flag,'--paid-deepseek')
assert.ok(/^(?:[1-9]|[12][0-9]|30)$/.test(count))
const cwd=mkdtempSync(join(tmpdir(),'pi-general-'))
const extension=fileURLToPath(new URL('general-provider.ts',import.meta.url))
const {status,stderr}=spawnSync('pi',['--mode','rpc','--no-session','--no-extensions','--no-mcp','--no-skills',
  '--no-context-files','--no-prompt-templates','--no-builtin-tools','-e',extension,
  '--model','deepseek/deepseek-v4-flash','--thinking','off'],{
  input:'{"type":"get_commands"}\n',encoding:'utf8',timeout:1800000,cwd,
  env:{PATH:process.env.PATH,HOME:process.env.HOME,SKY_GENERAL_TRIAL:flag,SKY_COUNT:count}})
assert.equal(status,0,stderr.slice(0,160))
const rows=readFileSync(join(cwd,'scores.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
assert.equal(rows.length,Number(count)*families.length*2)
const groups={}
for(const family of families)for(const mode of ['batch','stream'])
  groups[family+'-'+mode]=summary(rows.filter(r=>r.family===family&&r.mode===mode))
console.log(JSON.stringify({provider:'deepseek-v4-flash',synthetic:true,holdout:true,groups,rows}))
