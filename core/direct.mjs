import {scopedGoals} from './goal-spec.mjs'
import {documentScope,directFields} from './acceleration.mjs'
import {ticketRequest} from './run-kernel.mjs'
import {requireThat as check} from './policy.mjs'

// A URL identifies a document but cannot prove a site does not autosubmit.
// Only allow local test pages for direct execution on the web.
export function localDocument(frame){
  const page=documentScope(frame)
  if(!page)return false
  if(!page.web)return true
  return !!page.url&&['localhost','127.0.0.1','[::1]'].includes(page.url.hostname)
}

function selection(ticket,user){
  const {frame,app,refs}=ticket
  check(!ticket.visual&&localDocument(frame),'scope_required')
  const goals=scopedGoals(user,app,frame.root,frame.nodes)
  check(goals.length>=2,'scope_required')
  const {fields,search}=directFields(frame,ticket.policy?.sidebar)
  const items=goals.map(g=>{
    const node=fields.find(n=>n.label===g.label)
    check(g.op==='set'&&node&&refs.has(node.ref)&&!node.disabled,'unsafe_field')
    return {node,label:g.label,value:g.value,done:false}
  })
  return {items,sidebarRef:search?.ref}
}

export function directItems(ticket,user){
  return selection(ticket,user).items
}

export function directGrant(r,ticket,user,config,ctx){
  const scope=ticketRequest(r,ticket,config)
  const {items,sidebarRef}=selection(ticket,user)
  check(items.filter(i=>i.value!==i.node.value).length<=scope.writes,'invalid_limits')
  return {...scope,items,sidebarRef,model:ctx?.model,rounds:0}
}

export async function direct(items,dispatch,verify){
  for(const item of items)if(!item.done)await dispatch(item)
  await verify()
}
