// Only transform the single provider turn that consumes this observation.
// Keep provider choice, metadata, other tools and the local validator intact.
function responseFormat(payload,id){
  if(Array.isArray(payload.messages)){
    const call=payload.messages.at(-2),last=payload.messages.at(-1)
    if(call?.role!=='assistant')return
    if(last?.role==='tool'&&last.tool_call_id===id&&call.tool_calls?.length===1&&
      call.tool_calls[0]?.id===id&&call.tool_calls[0].function?.name==='dive_task')return 'chat'
    if(last?.role!=='user'||!Array.isArray(last.content)||last.content.length!==1||
      !Array.isArray(call.content))return
    const result=last.content[0]
    if(result?.type!=='tool_result'||result.tool_use_id!==id||result.is_error)return
    const uses=call.content.filter(b=>b?.type==='tool_use')
    if(uses.length===1&&uses[0].id===id&&uses[0].name==='dive_task')return 'messages'
  }else if(Array.isArray(payload.input)){
    const call=payload.input.at(-2),last=payload.input.at(-1)
    if(last?.type==='function_call_output'&&last.call_id===id&&call?.type==='function_call'&&
      call.name==='dive_task'&&call.call_id===id&&payload.input.at(-3)?.type!=='function_call')return 'responses'
  }
}

export function narrowRunRequest(payload,offer){
  if(!offer||!Array.isArray(payload?.tools))return
  const format=responseFormat(payload,offer.id)
  if(!format)return
  const chat=format==='chat',key=format==='messages'?'input_schema':'parameters'
  const matching=payload.tools.filter(t=>(chat?t?.function:t)?.name==='dive_task')
  if(matching.length!==1)return
  const tool=matching[0],definition=chat?tool.function:tool
  if(!definition[key]||format!=='messages'&&tool.type!=='function')return
  const properties={}
  for(const [name,value] of Object.entries(offer.nextRun)){
    properties[name]={type:typeof value==='number'?'integer':'string',enum:[value]}
  }
  const narrowed={...definition,
    description:'If the observed form matches the user request, copy nextRun exactly once. Otherwise stop and explain.',
    [key]:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}
  const tools=payload.tools.slice()
  tools[tools.indexOf(tool)]=chat?{...tool,function:narrowed}:narrowed
  return {...payload,tools}
}
