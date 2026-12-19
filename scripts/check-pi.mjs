import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const dir = mkdtempSync('/tmp/sky-pi-')
const core = fileURLToPath(new URL('../core', import.meta.url))
const extension = fileURLToPath(new URL('../extensions/pi-dive.ts', import.meta.url))
try {
  writeFileSync(dir + '/audit.ts', `
    import { writeFileSync } from 'node:fs'
    import assert from 'node:assert/strict'
    import { restoreV3Schema, v3InputSchema } from '${core}/../extensions/flow.ts'
    import { actions } from '${core}/surface.mjs'
    import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
    import { modelPlanner, fixturePlanner } from '${core}/planner.mjs'
    import { run } from '${core}/controller.mjs'
    import { taskFor } from '${core}/policy.mjs'
    import { Simulation } from '${core}/../drivers/simulated.mjs'
    export default function (pi) {
      for(const plan of ['auto','step','stream']){
        const schema=v3InputSchema(actions,plan)
        const general=v3InputSchema(actions,plan,true)
        assert.equal(general.properties.op.anyOf.some(o=>o.const==='execute'),plan==='auto')
        assert.equal(schema.properties.op.anyOf.some(o=>o.const==='execute'),false)
        const empty={type:'object',properties:{},required:[]}
        const payload={tools:[{name:'other',input_schema:empty},{name:'dive_task',input_schema:empty}],messages:[]}
        const fixed=restoreV3Schema(payload,schema)
        assert.equal(fixed.tools[0],payload.tools[0])
        assert.equal(fixed.messages,payload.messages)
        assert.equal(payload.tools[1].input_schema,empty)
        assert.equal(restoreV3Schema(fixed,schema),undefined)
        assert.equal(restoreV3Schema({tools:[{name:'dive_task',input_schema:{...empty,anyOf:[{}]}}]},schema),undefined)
        assert.equal(restoreV3Schema({tools:[{type:'function',function:{name:'dive_task'}}]},schema),undefined)
        const props=fixed.tools[1].input_schema.properties
        assert.ok(props.appHint && props.action && props.version.const===3)
        assert.equal(props.op.anyOf.some(o=>o.const==='run'),plan!=='step')
        assert.equal(!!props.targets,plan==='stream')
        assert.equal(!!props.mode,plan!=='step')
      }
      const task = taskFor('7+2')
      const cost = {input:0,output:0,cacheRead:0,cacheWrite:0}
      pi.registerProvider('dive-local',{
        baseUrl:'https://offline.invalid', apiKey:'fixture', api:'dive-offline',
        models:[{id:'fixture',name:'Fixture',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
        streamSimple(model, context, options) {
          const out = createAssistantMessageEventStream()
          const partial = {role:'assistant', content:[{type:'text',text:''}], api:model.api, provider:model.provider, model:model.id,
            usage:{...cost,input:20,output:5,totalTokens:25,cost:{...cost,total:0}},stopReason:'pending',timestamp:Date.now()}
          ;(async () => {
            out.push({type:'start',partial})
            for await (const e of fixturePlanner({split:9})({task,index:0,mode:'stream',signal:options.signal})) {
              if (e.type === 'text_delta') partial.content[0].text += e.delta
              if (e.type === 'done') {
                partial.stopReason = 'stop'
                out.push({...e,message:partial})
              } else out.push({...e,partial,content:partial.content[0].text})
            }
            out.end()
          })()
          return out
        }
      })
      pi.on('session_start', async (_,ctx) => {
        const tool = pi.getAllTools().find(t => t.name === 'dive_task')
        const result = await run({task,plan:modelPlanner(ctx),driver:new Simulation(task)})
        writeFileSync('result.json', JSON.stringify(result))
        writeFileSync('audit.json', JSON.stringify({exposure:tool?.exposure, active:pi.getActiveTools().includes('dive_task')}))
      })
    }`)
  const {status, stdout, stderr} = spawnSync('pi',
    ['--no-mcp','--no-session','--no-extensions','--no-skills','--no-context-files','--no-approve',
      '-e', extension,'-e',dir+'/audit.ts','--mode','rpc','--model','dive-local/fixture'], {
      env:{...process.env,PI_OFFLINE:'1',PI_CODING_AGENT_DIR:dir}, cwd:dir,
      input:'{"type":"get_commands"}\n', encoding:'utf8', timeout:15000
    })
  assert.equal(status, 0, stderr)
  const replies = stdout.trim().split('\n').map(line => JSON.parse(line))
  const commands = replies.find(x => x.command === 'get_commands')?.data?.commands ?? []
  for (const name of ['dive','dive-desktop','dive-history','dive-voice','dive-doctor','dive-stop','dive-export','dive-bench']) {
    assert.ok(commands.some(c => c.name === name), name + ' failed to register ' + stderr)
  }
  assert.deepEqual(JSON.parse(readFileSync(dir + '/audit.json', 'utf8')), {exposure:'model-only', active:true})
  const result = JSON.parse(readFileSync(dir + '/result.json', 'utf8'))
  assert.equal(result.state,'preview',JSON.stringify(result))
  assert.equal(result.verified,4)
  assert.equal(result.usage.totalTokens,25)
  console.log('PASS Pi V3 provider schemas, isolated RPC registration, nested model stream, readback and usage')
} finally { rmSync(dir, {recursive:true, force:true}) }
