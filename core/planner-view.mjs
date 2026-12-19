import {normal} from './observe.mjs'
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

// A show-only request can expose one related, passive group. Its existing
// default is evidence for the final read, never a target for the planner.
export function displayedGroup(before,after,checkbox){
  if(after.nodes.length<=before.nodes.length)return
  const group=after.nodes[after.nodes.indexOf(checkbox)+1]
  if(group?.role!=='RadioGroup'||!checkbox.parent||group.parent!==checkbox.parent)return
  const label=normal(group.label)
  const match=/^(显示|展开|show |expand |reveal )(.{2,})$/u.exec(normal(checkbox.label))
  if(!match||!label.startsWith(match[2])||label.length>96||
    match[1].endsWith(' ')&&/^\w/.test(label.slice(match[2].length)))return
  const named=n=>['RadioGroup','Group'].includes(n.role)&&normal(n.label)===label
  if(before.nodes.some(named)||after.nodes.filter(named).length!==1)return
  const {options}=locateGroup(after,group.label)
  if(group.can.length||group.value||group.selected||group.selectable||options.length>32||
    options.some(n=>n.selected||n.can.length!==1||n.can[0]!=='press')||
    new Set(options.map(n=>normal(n.label))).size!==options.length)return
  const rows=[group,...options]
  if(rows.length!==after.nodes.length-before.nodes.length||rows.some(n=>n.focus||n.picture||!normal(n.label)||restricted.test(normal(n.label+' '+n.identifier))))return
  return rows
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

// Only the user's ordered goals survive a refresh, never a control ref.
// Bind every visible target before admitting even the first write.
export function localSteps(frame,goals){
  const bindings=goals.map(g=>binding(frame,g))
  let end=goals.length
  if(bindings.some(b=>b.missing)){
    const openers=goals.filter((g,i)=>g.op==='ensure'&&g.value&&!bindings[i].done)
    check(openers.length,'missing_group')
    check(openers.length===1,'ambiguous_dependency')
    const opener=goals.indexOf(openers[0])
    check(opener<bindings.findIndex(b=>b.missing),'invalid_order')
    // Re-plan immediately after the one authorized reveal. If it didn't
    // happen, no later independent step may run on the old layout.
    end=opener+1
  }
  return goals.slice(0,end).filter((_,i)=>!bindings[i].done)
}

export function semanticGoals(ticket,user){
  const {frame,app}=ticket
  check(!ticket.visual&&localDocument(frame),'scope_required')
  const goals=scopedGoals(user,app,frame.root,frame.nodes)
  check(goals.some(g=>g.op!=='set')&&goals.every(g=>!restricted.test(g.label)&&g.op!=='copy'),'unsupported_goal')
  if(ticket.policy?.autonomous==='local'||goals.some(g=>binding(frame,g).missing)){
    localSteps(frame,goals)
    return goals
  }
  return goals
}
export function semanticGrant(r,ticket,user,config,ctx){
  const base=ticketRequest(r,ticket,config)
  const items=semanticGoals(ticket,user)
  check(config.autonomous==='local'||['batch','shadow','stream'].includes(config.autonomous)&&ctx?.model&&
    ctx.modelRegistry?.streamSimple&&ctx.modelRegistry.hasConfiguredAuth?.(ctx.model)!==false,'missing_model')
  const transport=config.autonomous==='stream'&&!['deepseek','skydive-replay','daily-check'].includes(ctx.model.provider)?'batch':config.autonomous
  const pending=items.filter(g=>g.op!=='expect'&&!binding(ticket.frame,g).done).length
  check(pending<=base.writes,'invalid_limits')
  return {...base,transport,items,model:ctx?.model,readOnly:transport==='shadow'||pending===0}
}

// All selectors in the prompt are short-lived aliases. The map and the
// field values never leave the executor. Include competitors in a radio group.
export function project(frame,scope,epoch,stats,previous){
  const aliases=new Map(),controls=[],verified=[],goals=[]
  const waiting=new Set()
  for(const g of scope.items){
    const b=binding(frame,g)
    if(b.done){verified.push(g.id);continue}
    const blocked=g.after.some(id=>waiting.has(id))
    const missing=b.missing===true
    if(missing||blocked)waiting.add(g.id)
    goals.push({id:g.id,op:g.op,label:g.label,after:g.after,
      target:g.op==='set'?'v'+g.id.slice(1):g.value,missing,...(blocked?{waiting:true}:{})})
    if(missing||blocked)continue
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
