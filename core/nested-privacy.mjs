// Pi 1.4 attaches ctx.executeTool arguments and error text to the parent
// tool result. Keep timing and status for diagnostics, not native payloads.
// This does not intercept raw execution events in RPC or JSON streaming.
export function redactNested(message,parent='dive_task') {
  if(message?.role!=='toolResult'||message.toolName!==parent||!message.nestedCalls)return message
  const {nestedCalls,...rest}=message
  if(!Array.isArray(nestedCalls.calls))return rest
  const calls=nestedCalls.calls.map(({id,name,status,durationMs})=>({id,name,status,durationMs}))
  return {...rest,nestedCalls:{calls,complete:false}}
}

export function installNestedPrivacy(pi,parent='dive_task') {
  pi.on('message_end',({message})=>{
    const clean=redactNested(message,parent)
    if(clean!==message)return {message:clean}
  })
  // Also sanitize prior messages when resuming a session with older entries.
  pi.on('context',({messages})=>{
    if(messages.some(m=>m.role==='toolResult'&&m.toolName===parent&&m.nestedCalls))
      return {messages:messages.map(m=>redactNested(m,parent))}
  })
}
