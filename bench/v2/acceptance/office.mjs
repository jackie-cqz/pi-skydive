import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {backend,bind} from './run.mjs'
import {prepare,judgeFiles} from '../assets.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {textDiff,reconcile,verifySources,digest} from '../../../core/office.mjs'
import {rejectOverlays} from '../../../core/observe.mjs'
const launcher=fileURLToPath(new URL('../../../dist/acceptance/open-lab',import.meta.url))
const read=path=>readFileSync(path,'utf8')
export async function office(ctx){
  const {scenario,proof,signal,invoke}=ctx
  const dir=await prepare(process.cwd())
  const names=scenario==='document'?['观察.txt']:['订单A.csv','订单B.csv','交接单.txt']
  const pid=Number(execFileSync(launcher,['text',...names.map(n=>dir+'/'+n)],{encoding:'utf8',timeout:18000}).trim())
  check(Number.isSafeInteger(pid)&&pid>1,'bad_pid')
  const q={pid,bundleId:'com.apple.TextEdit',kind:'window'}
  const driver=backend(invoke)
  try{
    await sleep(900)
    const roots=await driver.find(q,signal)
    proof.windows=roots.map(r=>[names.find(n=>r.title.includes(n.split('.')[0]))??'-',r.available])
    check(roots.length===names.length&&proof.windows.every(([name,ok])=>ok&&name!=='-'),'unexpected_window')
    const destination=names.at(-1)
    const ids=new Map()
    const snapshot=async(name,expected=read(dir+'/'+name))=>{
      const frame=rejectOverlays(await bind(driver,q,r=>r.title.includes(name.split('.')[0]),signal))
      const [node,...rest]=frame.nodes.filter(n=>n.role==='document')
      check(frame.complete&&node?.visible&&!rest.length&&node.identifier==='First Text View','wrong_document')
      check(!ids.has(name)||ids.get(name)===frame.root.windowId,'window_changed')
      ids.set(name,frame.root.windowId)
      check(node.value===expected,'source_changed')
      return {frame,node}
    }
    const source=async name=>{
      const {node}=await snapshot(name)
      const [header,...lines]=node.value.trimEnd().split('\n')
      check(header==='order,currency,amount','invalid_header')
      const rows=lines.map(line=>{
        const [order,currency,value,...rest]=line.split(',')
        check(!rest.length,'invalid_row')
        return {order,currency,value}
      })
      return {id:name,version:digest(node.value),complete:true,rows}
    }
    const sources=async()=>[await source(names[0]),await source(names[1])]
    const original=read(dir+'/'+destination)
    let value
    if(scenario==='document'){
      const {node}=await snapshot(destination)
      const diff=textDiff({type:'text/plain',complete:true,body:node.value},
        [{old:'观察 12 次',value:'观察 17 次'},{old:'待整理',value:'已归档'}])
      proof.preview=diff.changes
      check(diff.changes.map(c=>c.line).join(',')==='2,3','unexpected_diff')
      value=diff.body
    }else{
      const summary=reconcile(...await sources())
      proof.differences=summary.differences
      proof.original=summary.sources
      value=summary.body
      verifySources(summary,...await sources())
    }
    check(ids.size===new Set(ids.values()).size,'reused_source')
    const {frame,node}=await snapshot(destination,original)
    check(node.canSet&&node.focused&&read(dir+'/'+destination)===original,'wrong_focus')
    ctx.save()
    const result=rejectOverlays(await driver.act(frame,node,{action:'setText',ref:node.ref,text:value},signal))
    check(result.nodes.some(n=>n.role==='document'&&n.value===value),'wrong_effect')
    if(scenario==='reconcile')check(digest(await sources())===proof.original,'source_changed')
    const fresh=await snapshot(destination,value)
    check(fresh.node.focused&&new Set(ids.values()).size===names.length,'wrong_focus')
    proof.readback=true
    const saved=await invoke('act_ui',{stateId:fresh.frame.id,actions:[{action:'keypress',ref:fresh.node.ref,keys:['cmd','s']}]},signal)
    check(!saved.isError,'save_error')
    proof.saveRequests=1
    for(let i=0;i<20&&!await judgeFiles(dir,scenario);i++)await sleep(120,undefined,{signal})
    proof.fileMatch=await judgeFiles(dir,scenario)
    proof.bytes=Buffer.byteLength(read(dir+'/'+destination))
    proof.unchanged=read(dir+'/'+destination)===original
    if(scenario==='reconcile')check(digest(await sources())===proof.original,'source_changed')
    check(proof.fileMatch,'not_persisted')
  }finally{
    driver.close()
    const current=execFileSync('/bin/ps',['-p',String(pid),'-o','comm='],{encoding:'utf8'}).trim()
    if(current==='/System/Applications/TextEdit.app/Contents/MacOS/TextEdit')process.kill(pid,'SIGTERM')
  }
}
