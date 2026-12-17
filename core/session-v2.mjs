import { startStopPanel } from '../drivers/stop-panel.mjs'
import { appGoal,presentApp } from '../drivers/applications.mjs'
import { Fault,requireThat } from './policy.mjs'
import { compileTask,describeTask } from './task-v2.mjs'
import { createBackend,diagnose,tools,releaseRevision } from '../drivers/pi-computer-use.mjs'
import { intentPlanner } from './planner.mjs'
import { runDynamic } from './dynamic.mjs'
import { interruptible } from './controller.mjs'

const text=(message,details)=>({content:[{type:'text',text:message}],details})
const titles={app_active:'已核验应用在前台，尚未绑定窗口',observed:'已读取选定窗口',verified:'界面已核验',simulation:'离线模拟通过',unverified:'存在未核验写入',
  cancelled:'已取消',paused:'已暂停',preview:'仅预览计划'}

export async function executeV2({id,raw,ctx,signal,update,gate,registered,simulation,enabled,resolveRecipe,commitReceipts,formProbe}) {
  let driver,panel
  const panelStop=new AbortController()
  signal=AbortSignal.any([signal,panelStop.signal])
  const showStop=async()=>{
    if(!simulation)panel=await startStopPanel(()=>panelStop.abort(),signal)
  }
  const finish=report=>{
    // Esc may suppress Pi's tool_result event. Keep the local trial verdict.
    formProbe?.completed(report)
    const msg=[titles[report.state],report.verified!=null?'已核验 '+report.verified+' 项':'',
      report.attempts!=null?'写入尝试 '+report.attempts+' 次':'',report.reason].filter(Boolean).join(' · ')
    return text(msg,report)
  }
  const confirm=async(title,detail)=>{
    const ok=await interruptible(ctx.ui.confirm(title,detail,{signal}),signal)
    requireThat(ok,'cancelled')
  }
  try {
    signal.throwIfAborted()
    const task=compileTask(raw)
    // Only the explicitly loaded AppKit integration test supplies a probe.
    // Neither an environment switch nor any model argument enables it.
    if(formProbe) {
      requireThat(enabled && !simulation && task.appHint==='SkydiveForm' && task.op==='task' &&
        !raw.steps && task.writes===3 && !task.previewOnly && !task.recipe,'probe_scope')
      formProbe.start(task)
      signal.addEventListener('abort',()=>formProbe.cancelled(),{once:true})
    }
    const summary=describeTask(task)
    const target=appGoal(raw)
    if(target) {
      const menu=['只预览 · 不启动应用']
      if(!simulation && enabled && process.env.PI_SKYDIVE_V2==='applications') menu.push('查找应用并逐项确认')
      menu.push('取消')
      const choice=await interruptible(ctx.ui.select(summary,menu,{signal}),signal)
      if(choice===menu[0]) return finish({version:2,op:'application',state:'preview',attempts:0})
      requireThat(menu.length===3 && choice===menu[1],'cancelled')
      await showStop()
      const result=await presentApp(target,{signal,confirm:(title,body)=>interruptible(ctx.ui.confirm(title,body,{signal}),signal)})
      return finish(result)
    }
    const choices=['只预览 · 不访问窗口']
    if(formProbe)choices.push('仅验证本次自建表单')
    else if(!task.previewOnly && (simulation || (enabled && process.env.PI_SKYDIVE_V2==='observe' && ['observe','watch'].includes(task.op)))) {
      choices.push(simulation?'运行隔离演示':'选择窗口 · 只读')
    }
    choices.push('取消')
    const chosen=await interruptible(ctx.ui.select(summary,choices,{signal}),signal)
    if(chosen===choices[0]) return finish({version:2,state:'preview',op:task.op,writes:0,
      reason:task.previewOnly??(!simulation && task.writes?'live_write_unvalidated':!enabled?'preview_only':null)})
    requireThat(chosen && chosen===choices[1] && chosen!=='取消','cancelled')
    requireThat(enabled && typeof ctx.executeTool==='function' && Array.isArray(ctx.tools),'backend_disabled')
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
    const sourceRevision=audit()
    if(formProbe)requireThat(sourceRevision===releaseRevision,'backend_drift')
    await confirm('允许本地查找目标窗口？',summary+'\n只在本机列出匹配窗口。可能留下子调用参数。')
    await showStop()
    driver=createBackend(async(name,args,active)=>{
      requireThat(audit()===sourceRevision,'backend_drift')
      requireThat(required.includes(name),'unexpected_tool')
      formProbe?.before(name,args)
      const result=await gate.invoke(ctx,id,name,args,active)
      formProbe?.after(name,result)
      return result
    },{allowWrites:simulation||!!formProbe,allowCapture:simulation||!!formProbe,sourceRevision})
    const windows=await interruptible(driver.find(formProbe?.query??task.query,signal),signal)
    requireThat(windows.length,'no_window')
    const labels=windows.map((w,i)=>(i+1)+'. '+w.app+' · '+w.title.replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,96)+
      ' · '+w.pid+'/'+w.windowId+(w.available?'':' · 不可用'))
    const pick=await interruptible(ctx.ui.select('仅读取所选窗口的语义控件',labels,{signal}),signal)
    requireThat(labels.includes(pick),'cancelled')
    const initial=await interruptible(driver.bind(windows[labels.indexOf(pick)],signal),signal)
    requireThat(initial.complete,'truncated')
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
    } else if(task.op==='task') {
      const model=ctx.model
      requireThat(model,'missing_model')
      await confirm('允许任务规划？',model.provider+'/'+model.id+' · 最多 3 轮，可能计费。\n'+summary+
        '\n只发送目标、条件、授权标签、完成情况与值匹配标记。')
      requireThat(ctx.model===model,'model_changed')
      plan=intentPlanner(ctx)
    }
    if(task.writes) {
      requireThat(simulation||formProbe,'live_write_unvalidated')
      if(formProbe)await confirm('只填写本次测试表单并按预览？',summary+'\n最多 3 次操作，30 秒。后端可能采集目标窗图像，仅本机处理。')
      else await confirm('仅操作合成控件？',summary+'\n最多 '+task.writes+' 次模拟写入，30 秒。')
    }
    signal.throwIfAborted()
    const report=await runDynamic({task,driver,initial,signal,plan,simulated:simulation,
      onProgress:p=>{
        const message='已核验 '+p.verified+' 项'
        ctx.ui.setStatus('dive',message);update?.(text(message,p))
      }})
    return finish(report)
  } catch(e) {
    const reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
    return finish({version:2,state:reason==='cancelled'?'cancelled':'paused',reason,
      reads:driver?.counts.reads??0,writes:driver?.counts.writes??0})
  } finally { driver?.close();panel?.close() }
}
