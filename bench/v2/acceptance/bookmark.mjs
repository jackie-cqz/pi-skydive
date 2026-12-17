import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {backend,bind,browser} from './run.mjs'
import {bookmarkChange,verifyBookmark,digest} from '../../../core/office.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {rejectOverlays,locate} from '../../../core/observe.mjs'

const req={folder:'离线资料',old:'春季项目',value:'夏季项目'}
const link='https://example.invalid/items/16'
function seed() {
  const p=mkdtempSync(process.cwd()+'/bookmarks-')
  mkdirSync(p+'/Default',{mode:0o700})
  const node=(id,name,contents=[])=>({id:String(id),name,guid:randomUUID(),date_added:'13300000000000000',
    ...(Array.isArray(contents)?{type:'folder',date_modified:'13300000000000000',children:contents}:{type:'url',url:contents})})
  writeFileSync(p+'/Default/Preferences',JSON.stringify({bookmark_bar:{show_on_all_tabs:true},session:{restore_on_startup:4,startup_urls:['chrome://bookmarks/?id=4']}}))
  const file=p+'/Default/Bookmarks'
  writeFileSync(file,JSON.stringify({version:1,roots:{
    bookmark_bar:node(1,'书签栏',[node(4,req.folder,[node(5,req.old,link),node(6,'其他','https://example.invalid/17')]),node(7,'查看测试分组','chrome://bookmarks/?id=4')]),
    other:node(2,'其他书签'),synced:node(3,'移动设备书签')}}),{flag:'wx',mode:0o600})
  return {profile:p,app:false,read:()=>JSON.parse(readFileSync(file,'utf8'))}
}
function descendant(n,parent){
  for(let t=n.parent;t;t=t.parent)if(t===parent)return true
  return false
}
function editor(f,value) {
  const group=locate(rejectOverlays(f),{role:'group',label:'修改书签'})
  const field=locate(f,{role:'field',label:'名称'})
  const url=locate(f,{role:'field',label:'网址'})
  check(descendant(field,group)&&descendant(url,group)&&url.value===link&&field.value===value,'wrong_bookmark')
  return field
}
async function openEditor(driver,signal,label) {
  let f=await driver.observe(signal)
  const row=locate(rejectOverlays(f),{role:'row',label,parent:'书签列表'})
  const [pop,...extra]=f.nodes.filter(n=>n.role==='popupbutton'&&n.parent?.parent===row&&n.label==='显示可对“'+label+'”执行的更多操作')
  check(pop&&!extra.length,'ambiguous_menu')
  f=await driver.act(f,pop,{action:'press',ref:pop.ref},signal,{text:'修改(E)',until:'present',timeoutMs:1800})
  const edit=locate(f,{role:'menuItem',label:'修改(E)'})
  f=await driver.act(f,edit,{action:'press',ref:edit.ref},signal,{text:'名称',until:'present',timeoutMs:1800})
  editor(f,label)
  return f
}
async function inManager(ctx,profile,label,fn) {
  const {invoke,signal}=ctx
  await browser('chrome://bookmarks/?id=4',async query=>{
    const d=backend(invoke)
    try {
      const f=await bind(d,query,r=>r.pid===query.pid,signal)
      if(!f.nodes.some(n=>n.role==='webarea'&&n.label==='书签')){
        const launch=locate(rejectOverlays(f),{role:'button',label:'查看测试分组'})
        await d.act(f,launch,{action:'press',ref:launch.ref},signal,{text:label,until:'present',timeoutMs:2000})
      }
      await fn(d)
    }finally{d.close()}
  },profile)
}
export async function bookmark(ctx) {
  const {proof,signal,save}=ctx
  for(const mode of ['normal','lost']) {
    const profile=seed()
    const report=proof[mode]={saves:0,retries:0}
    let before
    const submitted=new Set()
    await inManager(ctx,profile,req.old,async d=>{
      let f=await openEditor(d,signal,req.old)
      before=profile.read()
      const change=bookmarkChange(before,req)
      check(change.urlDigest===digest(link)&&change.recordId==='5','wrong_target')
      report.expected=change.expected
      const field=editor(f,req.old)
      f=await d.act(f,field,{action:'setText',ref:field.ref,text:req.value},signal)
      editor(f,req.value)
      const submit=async()=>{
        check(!submitted.has(change.recordId),'duplicate_commit')
        f=await d.observe(signal)
        editor(f,req.value)
        const button=locate(f,{role:'button',label:'保存',parent:'修改书签'})
        check(bookmarkChange(profile.read(),req).expected===change.expected,'source_changed')
        submitted.add(change.recordId)
        report.saves++
        save()
        const result=await d.act(f,button,{action:'press',ref:button.ref},signal,
          {text:'名称',until:'absent',timeoutMs:1800})
        if(mode==='lost')throw Error('lost_after_delivery')
        locate(rejectOverlays(result),{role:'row',label:req.value,parent:'书签列表'})
      }
      try{await submit();report.receipt='verified'}catch(e){
        if(e.message!=='lost_after_delivery')throw e
        report.receipt='unverified'
        report.retries++
        try{await submit()}catch(err){if(err.message!=='duplicate_commit')throw err;report.duplicateBlocked=true}
        check(report.duplicateBlocked&&report.saves===1,'duplicate')
      }
      await sleep(3100,undefined,{signal})
    })
    report.disk=verifyBookmark(before,profile.read(),req)
    await inManager(ctx,profile,req.value,async d=>{
      const f=await openEditor(d,signal,req.value)
      editor(f,req.value)
      report.reopened=true
      const cancel=locate(f,{role:'button',label:'取消',parent:'修改书签'})
      const final=await d.act(f,cancel,{action:'press',ref:cancel.ref},signal,{text:'名称',until:'absent',timeoutMs:1800})
      locate(rejectOverlays(final),{role:'row',label:req.value,parent:'书签列表'})
    })
    report.afterRestart=verifyBookmark(before,profile.read(),req)
    save()
  }
}
