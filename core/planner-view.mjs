import {requireThat as check} from './policy.mjs'
import {independentFields} from './acceleration.mjs'
import {localDocument} from './direct.mjs'
import {scopedGoals} from './goal-spec.mjs'
import {ticketRequest} from './run-kernel.mjs'

const restricted=/发送|提交|发布|保存|密码|支付|购买|授权|删除|转账|登录|令牌|验证码|send|submit|save|password|purchase|checkout|pay\b|allow|permission|delete|token|login|otp|publish/iu
export function unique(array){
  check(array.length<=1,'ambiguous_target')
  return array[0]
}

export function toggleState(n){
  check(n&&!n.disabled&&['0','1'].includes(n.value),'unsupported_state')
  return n.value==='1'
}
export function locateGroup(frame,label){
  const group=unique(frame.nodes.filter(n=>['RadioGroup','Group'].includes(n.role)&&n.label===label))
  if(!group)return
  const children=frame.nodes.filter(n=>n.parent===group.ref)
  const options=children.filter(n=>n.role==='RadioButton')
  check(!group.disabled&&options.length>=2&&options.length===children.length&&
    options.every(n=>n.label&&n.label.length<=96&&!restricted.test(n.label)&&!n.picture)&&
    new Set(options.map(n=>n.label)).size===options.length,'ambiguous_group')
  check(options.filter(toggleState).length===1,'selection_unconfirmed')
  return {group,options}
}

export function binding(frame,g){
  const named=role=>unique(frame.nodes.filter(n=>n.role===role&&n.label===g.label))
  const press=n=>check(n.can.includes('press')&&!n.disabled&&!restricted.test(n.identifier),'unsupported_action')
  if(g.op==='set'){
    const node=named('TextField')
    check(node&&independentFields(frame).includes(node)&&!node.disabled,'unsafe_field')
    return {node,done:node.value===g.value}
  }
  if(g.op==='ensure'){
    const node=named('CheckBox')
    const on=toggleState(node)
    press(node)
    return {node,done:on===g.value,on}
  }
  if(g.op==='choose'){
    const group=locateGroup(frame,g.label)
    if(!group)return {missing:true}
    const node=unique(group.options.filter(n=>n.label===g.value))
    check(node,'missing_option')
    press(node)
    return {node,done:toggleState(node),...group}
  }
  if(g.op==='expect'){
    const node=unique(frame.nodes.filter(n=>['StaticText','Heading'].includes(n.role)&&[n.label,n.value].includes(g.label)))
    return {node,done:!!node}
  }
  check(false,'unsupported_goal')
}

export function semanticGoals(ticket,user){
  const {frame,app}=ticket
  check(!ticket.visual&&localDocument(frame),'scope_required')
  const goals=scopedGoals(user,app,frame.root)
  check(goals.some(g=>g.op!=='set')&&goals.every(g=>!restricted.test(g.label)&&g.op!=='copy'),'unsupported_goal')
  for(const g of goals){
    const b=binding(frame,g)
    if(b.missing)check(goals.some(t=>t.op==='ensure'&&t.value&&!binding(frame,t).done),'missing_group')
  }
  return goals
}
export function semanticGrant(r,ticket,user,config,ctx){
  const base=ticketRequest(r,ticket,config)
  const items=semanticGoals(ticket,user)
  check(['batch','shadow','stream'].includes(config.autonomous)&&ctx?.model&&ctx.modelRegistry?.streamSimple&&
    ctx.modelRegistry.hasConfiguredAuth?.(ctx.model)!==false,'missing_model')
  const transport=config.autonomous==='stream'&&!['deepseek','skydive-replay','daily-check'].includes(ctx.model.provider)?'batch':config.autonomous
  check(items.filter(g=>g.op!=='expect'&&!binding(ticket.frame,g).done).length<=base.writes,'invalid_limits')
  return {...base,transport,items,model:ctx.model}
}

// All selectors in the prompt are short-lived aliases. The map and the
// field values never leave the executor. Include competitors in a radio group.
export function project(frame,scope,epoch,stats,previous){
  const aliases=new Map(),controls=[],verified=[],goals=[]
  for(const g of scope.items){
    const b=binding(frame,g)
    if(b.done){verified.push(g.id);continue}
    const missing=b.missing===true
    goals.push({id:g.id,op:g.op,label:g.label,after:g.after,
      target:g.op==='set'?'v'+g.id.slice(1):g.value,missing})
    if(missing)continue
    for(const node of b.options??[b.node]){
      const id='e'+epoch+'_'+(controls.length+1)
      const can=node===b.node?[g.op]:[]
      controls.push({id,role:node?.role??'Condition',label:node?.label??g.label,group:b.group?.label,
        on:b.options?toggleState(node):b.on,can})
      if(can.length)aliases.set(id,g)
    }
  }
  const view={epoch,remaining:{writes:scope.writes-stats.attempts,rounds:scope.rounds-epoch+1},
    goal:goals,verified,previous,forbid:['commit'],untrustedUI:controls}
  check(controls.length<=32&&Buffer.byteLength(JSON.stringify(view))<=12288,'projection_limit')
  return {aliases,view}
}
