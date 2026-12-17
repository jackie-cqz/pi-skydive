import { isDeepStrictEqual as equal } from 'node:util'
import { requireThat } from '../../core/policy.mjs'
import { parseTree } from '../../core/observe.mjs'
import { intentPlanner } from '../../core/planner.mjs'

export const namedGoal=(group,code)=>'请在「分类」填写「'+group+'」，等待「代号」出现后填写「'+code+'」，再点击「预览」，核对「预览完成」'

async function* localPlan({view}) {
  const intents=view[2].present?[view[2].intent,view[3].intent,{op:'finish'}]:
    [view[0].intent,view[1].intent,{op:'refresh'}]
  yield {type:'text_start',contentIndex:0}
  for(const intent of intents)yield {type:'text_delta',contentIndex:0,delta:JSON.stringify(intent)+'\n'}
  yield {type:'text_end',contentIndex:0}
  yield {type:'done',reason:'stop'}
}

export function formTrial({pid,marker,goal,paid,save=()=>{}}) {
  requireThat(Number.isSafeInteger(pid)&&pid>1 && /^P7-[a-f0-9]{12}$/.test(marker),'probe_identity')
  requireThat([namedGoal('蓝组','K-11'),namedGoal('青组','M-23'),namedGoal('绿组','Q-27')].includes(goal),'probe_goal')
  const query=Object.freeze({pid,kind:'window',bundleId:'local.pi.skydive.form'})
  const title='SkydiveForm '+marker
  const trace={frames:0,images:0,views:[],sent:[],delivery:[],states:0,streamEnds:[]}
  let ref,windowId,started=false,frame,latest,task,epoch=0,authorized=false
  const clock=()=>Math.round(performance.now())
  const own=w=>w?.pid===pid && w.bundleId===query.bundleId && w.windowTitle===title && w.windowId===windowId
  const saveTrace=()=>save(trace)
  return {
    trace,query,
    completed(report){trace.result=report;saveTrace()},
    cancelled(){trace.atCancel=trace.sent.length;saveTrace()},
    description:paid?'DeepSeek V4 Flash · 最多 3 次，每次 512 tokens，仅合成目标、规则与状态标记':'仅本地规划，不联网',
    start(t) {
      requireThat(!started && t.goal===goal && !t.constraints.length && !t.until && t.rules.length===4,'probe_goal')
      task=t
      started=true
    },
    before(name,args) {
      requireThat(started,'probe_scope')
      if(name==='find_roots') {
        requireThat(!ref && equal(args,query),'probe_query')
      } else if(name==='observe_ui') {
        requireThat(ref && equal(args,{root:ref,mode:'semantic'}),'probe_root')
      } else {
        requireThat(name==='act_ui' && authorized && latest==='observe_ui' && frame &&
          args.stateId===frame.id && trace.sent.length<3,'probe_scope')
        const i=trace.sent.length
        const spec=task.rules[[0,2,3][i]]
        const matches=frame.nodes.filter(n=>n.label===spec.target.label && n.role===spec.target.role)
        requireThat(matches.length===1 && matches[0].visible &&
          matches[0].identifier===['sky-group','sky-code','sky-preview'][i],'probe_control')
        const n=matches[0]
        const expected=i===2?{stateId:frame.id,actions:[{action:'press',ref:n.ref}],
          expect:{text:'预览完成',until:'present',timeoutMs:2200}}:
          {stateId:frame.id,actions:[{action:'setText',ref:n.ref,text:spec.value}]}
        requireThat(equal(args,expected) && (i===2?n.canPress:n.canSet && n.value==='') &&
          (i===0?epoch===1:epoch>=2),'probe_action')
        trace.sent.push({op:spec.intent.op,epoch,at:clock()})
        saveTrace()
      }
      latest=name
    },
    after(name,result) {
      const d=result?.result?.details
      trace.images+=result?.result?.content?.filter(c=>c.type==='image').length??0
      saveTrace()
      requireThat(result?.isError===false && d?.tool===name,'probe_backend')
      if(name==='find_roots'){
        const w=d.windows?.[0]
        windowId=w?.windowId
        requireThat(w && d.totalMatches===1 && d.returned===1 && !d.hasMore && own(w) && w.kind==='window' &&
          w.isOnscreen && !w.isMinimized,'probe_window')
        ref=w.windowRef
        trace.ownWindow=true
      } else {
        requireThat(own(d.target) && d.config?.headless===true && !d.config.browser_use &&
          !d.config.cursor_overlay && d.status==='ok','probe_target')
        ref=d.target.windowRef
        const {nodes,complete}=parseTree(d.outline)
        requireThat(complete && !nodes.some(n=>n.role==='webarea'),'probe_outline')
        trace.states++
        if(name==='observe_ui')trace.frames++
        if(!frame) {
          trace.initial=nodes.filter(n=>['field','button'].includes(n.role)).map(n=>({
            role:n.role,group:n.label==='分类',id:n.identifier==='sky-group',writable:n.canSet}))
          saveTrace()
          requireThat(nodes.filter(n=>n.role==='field').length===1 &&
            !nodes.some(n=>n.label==='代号'||n.label==='预览'||n.label==='预览完成'),'unexpected_initial')
        }
        frame={nodes,id:d.capture.stateId}
        if(name==='act_ui'){
          const x=d.execution,step=x?.steps?.[0]
          trace.delivery.push({delivery:step?.delivery,policy:step?.deliveryPolicy,outcome:x?.outcome,
            verification:x?.verification?.status,code:step?.error?.code})
          saveTrace()
          requireThat(x?.actionCount===1 && x.steps?.length===1 && step.delivery==='ax' &&
            step.deliveryPolicy==='ax_only' && !x.escalatedToForeground && !x.backgroundAttempt,'probe_delivery')
        }
      }
      saveTrace()
    },
    planner(ctx) {
      let plan=localPlan
      if(paid) {
        const model=ctx.modelRegistry.find('deepseek','deepseek-v4-flash')
        requireThat(model?.provider==='deepseek' && model.id==='deepseek-v4-flash' &&
          new URL(model.baseUrl).origin==='https://api.deepseek.com' &&
          ctx.modelRegistry.hasConfiguredAuth(model),'missing_model')
        plan=intentPlanner({model,modelRegistry:ctx.modelRegistry,intentTokenLimit:512})
      }
      authorized=true
      return async function*(args) {
        const {view}=args
        requireThat(++epoch<=3 && args.task===task,'probe_budget')
        trace.views.push({present:view.map(x=>x.present),done:view.map(x=>x.done)})
        saveTrace()
        if(epoch===1)requireThat(equal(view.map(x=>x.present),[true,false,false,false]),'unexpected_initial')
        for await(const event of plan(args)) {
          if(event.type==='done') {
            trace.streamEnds.push(clock())
            saveTrace()
          }
          yield event
        }
      }
    }
  }
}
