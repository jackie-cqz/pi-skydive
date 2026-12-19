import {Fault,requireThat as check} from './policy.mjs'
import {bindScope,taskLimits} from './task-scope.mjs'
import {identity} from './frame-id.mjs'
import {localDocument,directGrant} from './direct.mjs'
import {semanticGrant} from './planner-view.mjs'
import {documentScope} from './acceleration.mjs'

export function classify(e){
  if(!(e instanceof Fault))throw e
  const reason=e.message
  const kind=reason.startsWith('ambiguous')?'ambiguous':
    ['unsupported_goal','missing_group','missing_model','no_entry','unsupported'].includes(reason)?'handoff':'blocked'
  return {kind,reason}
}
function localRoute(task,frame,ctx,expires,r){
  if(task.kind!=='state'||!localDocument(frame))return {kind:'not_applicable'}
  const fields=task.goals.every(g=>g.op==='set')
  if(fields&&task.goals.length<2)return {kind:'not_applicable'}
  if(task.goals.some(g=>g.op==='choose'&&frame.nodes.some(n=>['PopUpButton','ComboBox','MenuButton'].includes(n.role)&&n.label===g.label)))return {kind:'not_applicable'}
  const mode=fields?'direct':'autonomous',policy={plan:'auto',autonomous:'local'}
  const ticket={app:task.app,frame,identity:identity(frame.root),pageKey:documentScope(frame).key,
    refs:new Set(frame.nodes.map(n=>n.ref)),modes:[mode],policy,expires}
  const request={version:3,op:'run',mode,appHint:task.app,windowId:frame.root.windowId,
    limits:r.limits}
  try{
    const scope=(fields?directGrant:semanticGrant)(request,ticket,task.user,policy,ctx)
    return {kind:'match',route:fields?'direct':'local',scope}
  }catch(e){
    if(e instanceof Fault&&e.message==='missing_group'&&task.scope==='normal')return {kind:'not_applicable'}
    throw e
  }
}

export const effectiveGeneral=(policy,provider)=>policy==='stream'&&
  !['deepseek','skydive-replay','daily-check'].includes(provider)?'batch':policy

export function taskRoute(original,frame,ctx,config,r,start){
  try{
    const task=bindScope(original,frame)
    const shadow=config.general==='shadow'
    check(frame.root.processStart&&frame.root.documentKey&&!frame.obstructed&&!frame.partial,'target_changed')
    check(!frame.nodes.some(n=>n.role==='WebArea')||localDocument(frame),'browser_restricted')
    check(!frame.nodes.some(n=>['Dialog','Sheet','Alert','Drawer'].includes(n.role)),'overlay_present')
    const {writes,rounds}=taskLimits(r,task.goals?.length,task.kind==='selection'||task.kind==='media')
    const expires=start+30000
    if(!shadow){
      const local=localRoute(task,frame,ctx,expires,r)
      if(local.kind!=='not_applicable')return local
    }
    check(task.scope!=='draft'||task.goals?.every(g=>g.op==='set'),'user_restricted')
    const transport=effectiveGeneral(config.general,ctx?.model?.provider)
    return {kind:'match',route:'general',scope:{...task,model:ctx?.model,transport,expires,
      initial:frame,writes,rounds,readOnly:shadow||task.readOnly,items:task.goals??[]}}
  }catch(e){return classify(e)}
}
