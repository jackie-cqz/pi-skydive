import {scopedGoals} from './goal-spec.mjs'
import {documentScope,independentFields} from './acceleration.mjs'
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

export function directItems(ticket,user){
  const {frame,app,refs}=ticket
  check(!ticket.visual&&localDocument(frame),'scope_required')
  const goals=scopedGoals(user,app,frame.root)
  check(goals.length>=2,'scope_required')
  const fields=independentFields(frame)
  return goals.map(g=>{
    const node=fields.find(n=>n.label===g.label)
    check(g.op==='set'&&node&&refs.has(node.ref)&&!node.disabled,'unsafe_field')
    return {node,label:g.label,value:g.value,done:false}
  })
}

export function directGrant(r,ticket,user,config,ctx){
  const scope=ticketRequest(r,ticket,config)
  const items=directItems(ticket,user)
  check(items.filter(i=>i.value!==i.node.value).length<=scope.writes,'invalid_limits')
  return {...scope,items,model:ctx?.model,rounds:0}
}

export async function direct(items,dispatch,verify){
  for(const item of items)if(!item.done)await dispatch(item)
  await verify()
}
