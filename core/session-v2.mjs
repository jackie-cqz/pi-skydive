import {userScope} from './user-scope.mjs'
import {canUseDaily,dailyWindowAllowed,selectDailyWindow,windowLabel} from './daily.mjs'
import {openDaily} from '../drivers/daily.mjs'
import { startStopPanel } from '../drivers/stop-panel.mjs'
import {compileLocalTask} from './local-commands.mjs'
import { applicationTarget,openNamedApp,listApps } from '../drivers/applications.mjs'
import { Fault,requireThat } from './policy.mjs'
import { compileTask,describeTask } from './task-v2.mjs'
import { createBackend,diagnose,tools,releaseRevision } from '../drivers/pi-computer-use.mjs'
import { intentPlanner } from './planner.mjs'
import { runDynamic } from './dynamic.mjs'
import { interruptible } from './controller.mjs'

const text=(message,details)=>({content:[{type:'text',text:message}],details})
const titles={listed:'已在本机列出匹配项',app_active:'已核验应用在前台，尚未绑定窗口',observed:'已读取选定窗口',verified:'界面已核验',simulation:'离线模拟通过',unverified:'存在未核验写入',
  cancelled:'已取消',paused:'已暂停',preview:'仅预览计划'}

export async function executeV2({id,raw,effects,stats,userText,ctx,signal,update,gate,registered,simulation,enabled,resolveRecipe,commitReceipts,formProbe,daily,localCommand=false,vision=false}) {
  let driver,panel,worker,leaseStart
  if(!enabled||simulation||formProbe)daily=undefined
  const panelStop=new AbortController()
  signal=AbortSignal.any([signal,panelStop.signal])
  const showStop=async()=>{
    if(!simulation)panel=await startStopPanel(()=>panelStop.abort(),signal)
  }
  const finish=report=>{
    // Esc may suppress Pi's tool_result event. Keep the local trial verdict.
    formProbe?.completed(report)
    const hint=({ambiguous_window:'多个可用窗口，已停止。可在请求中注明完整窗口标题。',
      window_not_found:'没有可用的同名窗口，已停止。',unavailable_window:'没有可操作的窗口。'})[report.reason]
    const msg=[titles[report.state],hint,report.regions!=null?'本机识别区域 '+report.regions:'',report.verified!=null?'已核验 '+report.verified+' 项':'',
      report.attempts!=null&&report.op!=='application'?'写入尝试 '+report.attempts+' 次':'',report.matches!=null?'匹配 '+report.matches+' 项':'',report.reason].filter(Boolean).join(' · ')
    return text(msg,report)
  }
  const confirm=async(title,detail)=>{
    const ok=await interruptible(ctx.ui.confirm(title,detail,{signal}),signal)
    requireThat(ok,'cancelled')
    return true
  }
  try {
    signal.throwIfAborted()
    const task=(localCommand||simulation||formProbe?compileLocalTask:compileTask)(raw)
    if(vision)requireThat(localCommand&&daily?.ready&&daily.vision&&task.op==='observe','vision_unavailable')
    // Only the explicitly loaded AppKit integration test supplies a probe.
    // Neither an environment switch nor any model argument enables it.
    if(formProbe) {
      requireThat(enabled && !simulation && task.appHint==='SkydiveForm' && task.op==='task' &&
        !raw.steps && task.writes===3 && !task.previewOnly && !task.recipe,'probe_scope')
      formProbe.start(task)
      signal.addEventListener('abort',()=>formProbe.cancelled(),{once:true})
    }
    const summary=describeTask(task,userText)
    if(raw.preview===true){
      ctx.ui.notify(summary,'info')
      return finish({version:2,op:task.op,state:'preview',reads:0,writes:0,attempts:0})
    }
    if(!localCommand&&(task.op==='open'||task.writes)&&!task.previewOnly&&enabled&&!simulation&&!formProbe)
      requireThat(userScope(userText)==='normal','user_restricted')
    if(task.op==='open'||task.op==='apps') {
      const target=applicationTarget(task)
      const standalone=!simulation&&enabled&&process.env.PI_SKYDIVE_V2==='applications'
      if(!daily&&!standalone){
        ctx.ui.notify(summary,'info')
        return finish({version:2,op:task.op,state:'preview',reads:0,writes:0,attempts:0,reason:'preview_only'})
      }
      requireThat(standalone||daily?.applications,'daily_not_installed')
      if(task.op==='open')return finish(await openNamedApp(target,{signal}))
      const rows=await listApps(target,{signal})
      ctx.ui.notify(['本机应用 · 显示前 50 项',...rows.slice(0,50)].join('\n'),'info')
      return finish({version:2,op:'apps',state:'listed',matches:rows.length,reads:1,writes:0})
    }
    const local=canUseDaily(task,daily)
    if(daily&&!local)return finish({version:2,state:'preview',op:task.op,writes:0,
      reason:task.previewOnly??(task.recipe?'no_asset_judge':'daily_not_installed')})
    if(!local){
      const choices=['只预览 · 不访问窗口']
      if(formProbe)choices.push('仅验证本次自建表单')
      else if(!task.previewOnly && (simulation || (enabled && process.env.PI_SKYDIVE_V2==='observe' && ['observe','watch'].includes(task.op)))) {
        choices.push(simulation?'运行隔离演示':'选择窗口 · 只读')
      }
      choices.push('取消')
      const chosen=await interruptible(ctx.ui.select(summary,choices,{signal}),signal)
      if(chosen===choices[0])return finish({version:2,state:'preview',op:task.op,writes:0,
        reason:task.previewOnly??(task.recipe?'no_asset_judge':!enabled?'preview_only':null)})
      requireThat(choices.length===3 && chosen===choices[1],'cancelled')
    }
    requireThat(enabled && (local||typeof ctx.executeTool==='function' && Array.isArray(ctx.tools)),'backend_disabled')
    const required=simulation?tools:formProbe?['find_roots','observe_ui','act_ui']:['find_roots','observe_ui']
    const audit=()=> {
      if(simulation) {
        const all=registered()
        requireThat(required.every(n=>{
          const candidates=all.filter(t=>t.name===n)
          return ctx.tools.filter(t=>t.name===n).length===1 && candidates.length===1 &&
            candidates[0].sourceInfo.path.endsWith('/tests/v2/pi.ts')
        }),'tools_unavailable')
      }
      else {
        const check=diagnose(registered(),ctx.tools,required)
        requireThat(check.status==='source_checked',check.status)
        return check.revision
      }
    }
    const sourceRevision=local?releaseRevision:audit()
    if(formProbe)requireThat(sourceRevision===releaseRevision,'backend_drift')
    const browser=['com.google.Chrome','com.apple.Safari','com.microsoft.edgemac','org.mozilla.firefox','com.brave.Browser'].includes(task.query.bundleId)
    if(local){
      ctx.ui.setStatus('dive','查找窗口 · Ctrl+Shift+X 停止')
      worker=await openDaily({signal,writes:!!task.writes,browser,vision})
    }else{
      await confirm('允许本地查找目标窗口？',summary+'\n只在本机列出匹配窗口。可能留下子调用参数。')
      await showStop()
    }
    let writeReady=false
    driver=createBackend(async(name,args,active)=>{
      if(worker){
        if(name==='act_ui')requireThat(writeReady,'write_disabled')
        const result=await worker.invoke(name,args,active)
        if(task.windowTitle!==undefined&&name!=='find_roots'){
          const title=result?.result?.details?.target?.windowTitle
          requireThat(typeof title==='string'&&title.normalize('NFC')===task.windowTitle.normalize('NFC'),'target_changed')
        }
        return result
      }
      requireThat(audit()===sourceRevision,'backend_drift')
      requireThat(required.includes(name),'unexpected_tool')
      formProbe?.before(name,args)
      const result=await gate.invoke(ctx,id,name,args,active)
      formProbe?.after(name,result)
      return result
    },{allowWrites:simulation||!!formProbe||!!(local&&task.writes),allowCapture:simulation||!!formProbe||!!(local&&task.writes),sourceRevision})
    const windows=await interruptible(driver.find(formProbe?.query??task.query,signal),signal)
    if(task.op==='windows'){
      const labels=windows.map((w,i)=>local&&!dailyWindowAllowed(w)?(i+1)+'. 不可用':windowLabel(w,i))
      ctx.ui.notify(['匹配窗口 · 未读取控件',...labels].join('\n'),'info')
      return finish({version:2,op:task.op,state:'listed',matches:labels.length,reads:driver.counts.reads,writes:0})
    }
    requireThat(windows.length,'no_window')
    let selected
    if(local){
      selected=selectDailyWindow(windows,task.windowTitle)
      signal.throwIfAborted()
      leaseStart=performance.now()
      ctx.ui.setStatus('dive','执行中 · Ctrl+Shift+X 停止')
    }else{
      requireThat(task.windowTitle===undefined,'unsupported_window_filter')
      const labels=windows.map((w,i)=>windowLabel(w,i)+(w.available?'':' · 不可用'))
      const pick=await interruptible(ctx.ui.select('仅读取所选窗口的语义控件',labels,{signal}),signal)
      requireThat(labels.includes(pick),'cancelled')
      selected=windows[labels.indexOf(pick)]
    }
    const initial=await interruptible(driver.bind(selected,signal),signal)
    requireThat(initial.complete,'truncated')
    if(vision){
      const {count}=await worker.invoke('observe_ui',{root:initial.root.ref,mode:'visual',readText:'never'},signal)
      requireThat(Number.isInteger(count)&&count>=0&&count<=100,'invalid_response')
      return finish({version:2,op:'observe',state:'observed',reads:driver.counts.reads+1,writes:0,regions:count})
    }
    if(task.op==='observe') {
      const names=initial.nodes.slice(1,51).map(n=>n.role+' '+n.label.replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,80))
      ctx.ui.notify('本机控件预览，最多 50 项\n'+names.join('\n'),'info')
    }
    if(task.recipe) {
      // Only a locally selected, independently judgeable asset may provide
      // object identity or persistence evidence. None comes from model args.
      requireThat(simulation && resolveRecipe,'no_asset_judge')
      const {job,judge}=resolveRecipe(task.recipe.kind)
      requireThat(Object.keys(task.recipe).every(k=>job[k]===task.recipe[k]),'asset_mismatch')
      await confirm('仅操作合成控件？',summary)
      const {runWorkflow}=await import('./workflows.mjs')
      const result=await runWorkflow({driver,initial,signal,job,judge,simulated:true,receipts:commitReceipts})
      return finish({...result,op:task.op,version:2,verified:result.changes,unknown:result.state==='unverified'?1:0,
        ...driver.counts,modelRequests:0})
    }
    let plan
    if(formProbe) {
      await confirm('允许自建表单规划？',formProbe.description+'\n'+summary)
      plan=formProbe.planner(ctx)
    } else if(task.op==='task'&&!local) {
      const model=ctx.model
      requireThat(model,'missing_model')
      await confirm('允许任务规划？',model.provider+'/'+model.id+' · 最多 3 轮，可能计费。\n'+summary+
        '\n只发送目标、条件、授权标签、完成情况与值匹配标记。')
      requireThat(ctx.model===model,'model_changed')
      plan=intentPlanner(ctx)
    }
    if(task.writes) {
      requireThat(simulation||formProbe||local,'live_write_unvalidated')
      if(formProbe)await confirm('只填写本次测试表单并按预览？',summary+'\n最多 3 次操作，30 秒。后端可能采集目标窗图像，仅本机处理。')
      else if(local){
        requireThat(leaseStart!==undefined,'write_disabled')
        writeReady=true
      }else await confirm('仅操作合成控件？',summary+'\n最多 '+task.writes+' 次模拟写入，30 秒。')
    }
    signal.throwIfAborted()
    const report=await runDynamic({task,driver,initial,effects,stats,signal,plan,leaseStart,simulated:simulation,
      onProgress:p=>{
        const message='已核验 '+p.verified+' 项'
        ctx.ui.setStatus('dive',message);update?.(text(message,p))
      }})
    return finish(report)
  } catch(e) {
    const reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
    return finish({version:2,state:reason==='cancelled'?'cancelled':'paused',reason,
      reads:driver?.counts.reads??0,writes:driver?.counts.writes??0})
  } finally { driver?.close();panel?.close();await worker?.close() }
}
