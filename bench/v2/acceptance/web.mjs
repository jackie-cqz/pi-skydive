import {once} from 'node:events'
import {runWorkflow} from '../../../core/workflows.mjs'
import {compileLocalTask} from '../../../core/local-commands.mjs'
import {runDynamic} from '../../../core/dynamic.mjs'
import {independentJudge} from '../judges.mjs'
import {serve} from '../lab.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {backend,bind,browser} from './run.mjs'

const job={kind:'form',first:{label:'地区',value:'南区'},second:{label:'颜色',value:'青绿'},receipt:'样本已接收',recordId:'form1'}
const list={kind:'checklist',items:[{label:'林地',value:'1'},{label:'湿地',value:'0'}]}
const title='离线观察站'
const expected={values:[job.first.value,job.second.value],submissions:1}
const task=compileLocalTask({version:2,op:'task',appHint:'com.google.Chrome',goal:'在「地区」填写「南区」，等「颜色」出现后填写「青绿」'})
// This one local submit is scoped to the private loopback fixture. The general
// task compiler deliberately doesn't expose a submit capability.
const target={role:'button',label:'提交测试表单'}
task.receipt={role:'text',label:job.receipt}
task.rules.push({id:'s4',intent:{op:'press',target},target,after:[0,1,2],receipt:task.receipt})
task.writes++
async function* localPlan({view}) {
  const remaining=view.filter(v=>!v.done)
  const first=remaining.length===4
  check(first?!view[2].present:view[2].present,'unexpected_round')
  yield {type:'text_start',contentIndex:0}
  for(const intent of [...remaining.slice(0,2).map(v=>v.intent),{op:first?'refresh':'finish'}])
    yield {type:'text_delta',contentIndex:0,delta:JSON.stringify(intent)+'\n'}
  yield {type:'text_end',contentIndex:0}
  yield {type:'done',reason:'stop'}
}
function webpage(node) {
  for(let n=node;n;n=n.parent)if(n.role==='webarea')return n
}
// Chrome's AX checkbox value may be numeric and missing in the serialized
// tree. Read the page's accessible status, never infer it from the job.
export function checkValues(f) {
  return {...f,nodes:f.nodes.map(n=>{
    if(n.role!=='check')return n
    const page=webpage(n)
    const status=f.nodes.filter(t=>t.role==='text' && t.visible && page && webpage(t)===page &&
      [n.label+'已勾选',n.label+'未勾选'].includes(t.label))
    check(status.length===1,'missing_check_status')
    const value=status[0].label===n.label+'已勾选'?'1':'0'
    check(n.value===''||n.value===value,'conflicting_status')
    return {...n,value}
  })}
}
async function trial({invoke,signal},lab,kind,body) {
  return browser(lab.url(),async query=>{
    const native=backend(invoke),frames=new WeakMap()
    const wrap=f=>{
      check(f.root.pid===query.pid&&f.root.title.includes(title)&&f.complete,'wrong_profile')
      const mapped=kind==='checklist'?checkValues(f):f
      frames.set(mapped,f)
      return mapped
    }
    try{
      const initial=wrap(await bind(native,query,r=>r.title.includes(title),signal))
      const driver={...native,observe:async s=>wrap(await native.observe(s)),
        wait:async(f,c,s,t)=>wrap(await native.wait(frames.get(f),c,s,t)),
        act:async(f,n,a,s)=>{
          const raw=frames.get(f),node=raw?.nodes.find(x=>x.ref===n.ref)
          check(node&&webpage(node)&&f.nodes.includes(n),'not_page')
          const text=kind==='checklist'?'湿地未勾选':job.receipt
          return wrap(await native.act(raw,node,a,s,a.action==='press'?{text,until:'present',timeoutMs:2000}:undefined))
        }}
      return await body({driver,initial,signal})
    }finally{native.close()}
  })
}
async function withLab(loseReceipt,fn) {
  const lab=serve({loseReceipt})
  try {await once(lab.server,'listening');await fn(lab)}
  finally {lab.server.closeAllConnections();lab.server.close()}
}
export async function web(ctx) {
  const {proof,save}=ctx
  await withLab(false,async lab=>{
    const judge=independentJudge('checklist',async()=>lab.read().items)
    for(const mode of ['checklist','reopen']){
      proof[mode]=await trial(ctx,lab,'checklist',opts=>runWorkflow({...opts,job:list,judge}))
      const {state,skipped,changes}=proof[mode]
      proof.checkWrites=lab.read().checkWrites
      save()
      check(state==='verified'&&skipped===(mode==='reopen'?2:1)&&changes===2-skipped&&proof.checkWrites===1,'check_unverified')
    }
  })
  for(const mode of ['fixed','batch','stream','lost'])await withLab(mode==='lost',async lab=>{
    const judge=independentJudge('form',async()=>{const {values,submissions}=lab.read();return {values,submissions}})
    const receipts=new Set()
    proof[mode]=await trial(ctx,lab,'form',async opts=>{
      check(!opts.initial.nodes.some(n=>n.role==='field'&&n.label==='颜色'),'unexpected_initial')
      if(mode==='batch'||mode==='stream')return runDynamic({...opts,task,plan:localPlan,mode})
      return runWorkflow({...opts,job,judge,receipts})
    })
    const result=proof[mode]
    result.initialSecondAbsent=true
    result.independent=await judge.verify(expected)
    result.requests=lab.read().attempts
    save()
    check(result.independent&&result.requests===1&&result.attempts===3,'form_unverified')
    if(mode==='lost') {
      check(result.state==='unverified'&&result.independentMatch,'no_receipt_loss')
      proof.retry=await trial(ctx,lab,'form',opts=>runWorkflow({...opts,job,judge,receipts}))
      check(proof.retry.reason==='duplicate_commit'&&proof.retry.attempts===0&&lab.read().attempts===1,'duplicate')
    }else check(result.state==='verified'&&(mode==='fixed'||result.epoch===2),'bad_rounds')
  })
}
