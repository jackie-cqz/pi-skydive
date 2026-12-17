import { Fault,requireThat } from './policy.mjs'
import { locate,rootKey,normal,rejectOverlays } from './observe.mjs'
import { reconcile,verifySources,textDiff,editGrid,digest,bookmarkChange } from './office.mjs'
import { interruptible } from './controller.mjs'

const t=(role,label,parent)=>({role,label,parent})
const same=(actual,expected)=>requireThat(actual===expected,'condition_failed')
const exists=target=>frame=>!!locate(frame,target,true)
const val=(target,value)=>frame=>locate(frame,target)?.value===value
const clean=s=>requireThat(typeof s==='string' && s.trim() && s.length<=1024 && !/[\p{Cc}\p{Cf}]/u.test(s),'invalid_value')

// Recipes are local, explicitly reviewed jobs. Never accept native IDs,
// arbitrary actions, fixture paths or a judge implementation from an LLM.
// A judge is an independent read-only adapter for the isolated test asset.
export async function runWorkflow({job,driver,initial,judge,signal=new AbortController().signal,
    simulated=false,now=()=>performance.now(),receipts=new Set(),confirmDiff}) {
  const start=now(),identity=rootKey(initial.root)
  let attempts=0,changes=0,skipped=0,commits=0,stage='initial',uncertain=false,submitted=false,expectedAfterCommit
  const performed=new Set()
  const once=digest([job.kind,job.recordId,job.folder,job.old,job.value])
  const timer=AbortSignal.timeout(120000)
  const active=AbortSignal.any([signal,timer])
  const live=()=>{
    active.throwIfAborted()
    requireThat(now()-start<120000,'deadline')
  }
  const read=async fn=>{live();const result=await interruptible(fn(active),active);live();return result}
  function valid(frame) {
    requireThat(frame.complete && rootKey(frame.root)===identity,'target_changed')
    if(job.kind!=='bookmark')rejectOverlays(frame)
    else {
      const overlays=frame.nodes.filter(n=>['sheet','dialog','menu','popover','drawer','alert'].includes(n.role))
      requireThat(overlays.length<=1 && overlays.every(n=>n.identifier===job.recordId &&
        ((n.role==='menu' && [job.old,job.value].includes(n.label)) ||
          (n.role==='dialog' && n.label==='编辑书签'))),'unexpected_overlay')
    }
    return frame
  }
  const fresh=async()=>valid(await read(s=>driver.observe(s)))
  const inspect=async()=>read(s=>judge.read(s))
  const verify=async expected=>requireThat(await read(s=>judge.verify(expected,s))===true,'judge_rejected')
  const doOne=async({id,target,guard,pass,value,commit=false,skip=false})=>{
    stage=id
    const frame=await fresh()
    const n=locate(frame,target)
    guard?.(frame,n)
    if(skip && pass(frame)){skipped++;return}
    if(value!==undefined)requireThat(n.canSet && typeof value==='string' && value.length<=65536,'unsupported_action')
    else requireThat(n.canPress,'unsupported_action')
    const key=digest([identity,id,target,value??null])
    requireThat(!performed.has(key) && attempts<32,'duplicate_action')
    live()
    requireThat(now()-start<30000,'lease_expired')
    if(commit) {
      requireThat(job.recordId && !submitted && !receipts.has(once),'duplicate_commit')
      receipts.add(once);submitted=true;commits++
    }
    performed.add(key);attempts++;uncertain=true
    const action=value===undefined?{action:'press',ref:n.ref}:{action:'setText',ref:n.ref,text:value}
    const next=valid(await read(s=>driver.act(frame,n,action,s)))
    requireThat(pass(next),'missing_evidence')
    changes++;uncertain=false
  }
  async function wait(target) {
    stage='wait'
    let f=await fresh()
    if(!exists(target)(f)) f=valid(await read(s=>driver.wait(f,{text:target.label,until:'present',timeoutMs:2200},s,target)))
    requireThat(exists(target)(f),'wait_timeout')
    return f
  }
  const field=(id,target,old,value,guard)=>doOne({id,target,value,skip:true,
    guard:(f,n)=>{guard?.(f,n);requireThat(n.value===value||n.value===old,'old_value')},pass:val(target,value)})
  async function bookmark() {
    const {folder,old,value}=job
    ;[folder,old,value].forEach(clean)
    requireThat(normal(old)!==normal(value),'no_change')
    const before=await inspect()
    const bound=bookmarkChange(before,job)
    requireThat(bound.recordId===job.recordId && bound.urlDigest===job.urlDigest,'wrong_bookmark')
    const entry=t('row',old,folder), renamed=t('row',value,folder)
    const row=locate(initial,entry)
    requireThat(!exists(renamed)(initial) && row.identifier===job.recordId &&
      row.value && digest(row.value)===job.urlDigest,'wrong_bookmark')
    const url=row.value
    const editor=t('dialog','编辑书签')
    const name=t('field','名称','编辑书签'),link=t('field','网址','编辑书签')
    function checkDialog(f,expected) {
      same(locate(f,editor).identifier,job.recordId)
      same(locate(f,name).value,expected)
      same(locate(f,link).value,url)
      same(locate(f,t('text','文件夹','编辑书签')).value,folder)
    }
    function checkRow(f,n) {
      same(n.identifier,job.recordId);same(n.value,url)
      requireThat(!exists(editor)(f),'unexpected_dialog')
    }
    async function open(target,suffix) {
      const edit=t('menuItem','修改',target.label)
      await doOne({id:'menu'+suffix,target,guard:(f,n)=>{
        checkRow(f,n)
        requireThat(!exists(edit)(f),'unexpected_menu')
        if(!suffix) requireThat(!exists(renamed)(f),'name_conflict')
      },pass:exists(edit)})
      await doOne({id:'edit'+suffix,target:edit,
        guard:(_,n)=>same(n.parent.identifier,job.recordId),
        pass:f=>{checkDialog(f,target.label);return true}})
    }
    await open(entry,'')
    await field('rename',name,old,value,f=>checkDialog(f,old))
    requireThat(digest(before)===digest(await inspect()),'source_changed')
    expectedAfterCommit={before,folder,old,value}
    await doOne({id:'save',target:t('button','保存','编辑书签'),commit:true,
      guard:f=>checkDialog(f,value),pass:f=>!exists(editor)(f)&&!exists(entry)(f)&&exists(renamed)(f)})
    await open(renamed,'Again')
    checkDialog(await fresh(),value)
    await doOne({id:'dismiss',target:t('button','取消','编辑书签'),
      guard:f=>checkDialog(f,value),pass:f=>!exists(editor)(f)&&exists(renamed)(f)})
    await verify({before,folder,old,value})
  }
  async function finder() {
    clean(job.name);clean(job.folder)
    const scope=t('text','范围')
    const guard=f=>same(locate(f,scope).value,job.folder)
    const result=t('row',job.name,job.folder)
    guard(initial)
    requireThat(!exists(result)(initial),'preexisting_result')
    await field('search',t('search','搜索'),'',job.name,guard)
    const ready=await wait(result)
    guard(ready)
    const item=locate(ready,result)
    same(item.identifier,job.recordId)
    await doOne({id:'select',target:result,guard:(f,n)=>{
      guard(f);same(n.identifier,job.recordId);same(n.value,'0')
    },pass:f=>{guard(f);const n=locate(f,result);return n.identifier===job.recordId && n.value==='1'}})
    await verify({name:job.name,folder:job.folder,recordId:job.recordId})
  }
  async function form() {
    const a=t('field',job.first.label),b=t('field',job.second.label)
    requireThat(!exists(b)(initial),'preexisting_field')
    const receipt=t('text',job.receipt)
    await field('first',a,'',job.first.value)
    await wait(b)
    await field('second',b,'',job.second.value,f=>same(locate(f,a).value,job.first.value))
    expectedAfterCommit={values:[job.first.value,job.second.value],submissions:1}
    await doOne({id:'submit',commit:true,target:t('button','提交测试表单'),guard:f=>{
      same(locate(f,a).value,job.first.value);same(locate(f,b).value,job.second.value)
      requireThat(!exists(receipt)(f),'preexisting_receipt')
    },pass:exists(receipt)})
    await verify({values:[job.first.value,job.second.value],submissions:1})
  }
  async function checklist() {
    const before=await inspect()
    requireThat(job.items.length && job.items.length<=32,'action_limit')
    const names=new Set()
    for(const item of job.items) {
      const key=normal(item.label)
      requireThat(!names.has(key) && ['0','1'].includes(item.value),'invalid_item')
      names.add(key)
      const target=t('check',item.label)
      requireThat(['0','1'].includes(locate(initial,target).value),'unknown_checkbox')
    }
    for(const [i,item] of job.items.entries()) {
      const target=t('check',item.label)
      await doOne({id:'check'+i,target,skip:true,pass:val(target,item.value),
        guard:(_,n)=>requireThat(['0','1'].includes(n.value),'unknown_checkbox')})
    }
    const final=await fresh()
    for(const item of job.items)same(locate(final,t('check',item.label)).value,item.value)
    await verify({before,items:job.items})
  }
  async function office() {
    const data=await inspect()
    let target,old,value,expected,guard
    if(job.kind==='sheet') {
      expected=editGrid(data,job)
      target=t('cell',job.address,job.sheet)
      old=job.old;value=job.value
      guard=(f,n)=>{
        same(locate(f,t('text','工作簿')).value,job.book)
        requireThat(n.focused && n.identifier===job.address,'grid_focus')
      }
    } else {
      target=t('document',job.label)
      let summary
      if(job.kind==='reconcile') {
        const [a,b]=data.sources
        requireThat(data.destination.id!==a.id && data.destination.id!==b.id,'wrong_destination')
        summary=reconcile(a,b)
        verifySources(summary,...(await inspect()).sources)
        old=data.destination.body;value=summary.body
        expected={sources:data.sources,destination:{...data.destination,body:value}}
      } else {
        const diff=textDiff(data,job.edits)
        requireThat(await read(s=>confirmDiff(diff.changes,s))===true,'cancelled')
        old=data.body;value=diff.body
        expected={...data,body:value}
      }
      const doc=data.destination??data
      requireThat(doc.id===job.recordId && doc.type==='text/plain' && doc.complete===true,'wrong_destination')
      guard=(_,n)=>same(n.identifier,doc.id)
    }
    requireThat(digest(await inspect())===digest(data),'source_changed')
    await field('edit',target,old,value,guard)
    requireThat(digest(await inspect())===digest(data),'source_changed')
    expectedAfterCommit=expected
    await doOne({id:'save',commit:true,target:t('button','保存'),
      guard:f=>{const n=locate(f,target);guard(f,n);same(n.value,value)},
      pass:val(target,value)})
    await verify(expected)
  }
  try {
    valid(initial)
    const recipes={bookmark,finder,form,checklist,document:office,sheet:office,reconcile:office}
    requireThat(Object.hasOwn(recipes,job.kind),'unknown_recipe')
    requireThat(!receipts.has(once),'duplicate_commit')
    await recipes[job.kind]()
    live()
    return {state:simulated?'simulation':'verified',stage:'judge',attempts,changes,skipped,commits,simulated}
  } catch(e) {
    let independentMatch
    if(submitted && uncertain && !active.aborted && expectedAfterCommit) {
      try { independentMatch=await read(s=>judge.verify(expectedAfterCommit,s))===true } catch {}
    }
    return {independentMatch,state:uncertain||submitted?'unverified':active.aborted?'cancelled':'paused',
      reason:timer.aborted?'deadline':signal.aborted?'cancelled':e instanceof Fault?e.message:'workflow_error',
      stage,attempts,changes,skipped,commits,simulated}
  } finally {driver.close()}
}
