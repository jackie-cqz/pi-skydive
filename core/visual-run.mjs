import {executeHint} from './task-scope.mjs'
import {page,identity,digest} from './surface.mjs'
import {queryMatch,searchFocus,popupReadback} from './visual.mjs'
import {editorQuestion,editorReport} from './goal-spec.mjs'
import {inspectionAction,lookupInspection} from './user-scope.mjs'
import {requireThat as check} from './policy.mjs'

// Keep the local validator intact. Hide the specialized operation on
// ordinary turns, including tool replies and turns following a plan.
function ordinarySchema(schema){
  if(!schema||typeof schema!=='object')return schema
  let out=schema
  const op=schema.properties?.op
  if(op){
    let next=op
    for(const key of ['anyOf','oneOf','enum']){
      const options=op[key]
      if(!Array.isArray(options))continue
      const keep=options.filter(v=>v!=='lookup'&&v?.const!=='lookup')
      if(keep.length&&keep.length!==options.length)next={...next,[key]:keep}
    }
    if(next!==op)out={...out,properties:{...schema.properties,op:next}}
  }
  // The local decoder also accepts legacy press+keys for repair. Only
  // advertise the canonical keyboard form on the provider wire.
  const action=schema.properties?.action
  if(Array.isArray(action?.anyOf)){
    const anyOf=action.anyOf.filter(a=>!(a.properties?.action?.const==='press'&&a.properties.keys))
    if(anyOf.length&&anyOf.length!==action.anyOf.length)
      out={...out,properties:{...out.properties,action:{...action,anyOf}}}
  }
  for(const key of ['anyOf','oneOf']){
    const branches=schema[key]
    if(!Array.isArray(branches))continue
    const mapped=branches.map(ordinarySchema)
    if(mapped.some((v,i)=>v!==branches[i]))out={...out,[key]:mapped}
  }
  return out
}

export function lookupRequest(payload,enabled=true,general=false){
  if(!Array.isArray(payload?.tools))return
  const matches=payload.tools.filter(t=>(t?.function??t)?.name==='dive_task')
  if(matches.length!==1)return
  const [tool]=matches,definition=tool.function??tool
  const key=definition.input_schema?'input_schema':'parameters'
  if(!definition[key]||key==='parameters'&&tool.type!=='function')return
  const last=(payload.messages??payload.input)?.at?.(-1)
  const content=last?.role==='user'?last.content:undefined
  const text=Array.isArray(content)&&content.length===1&&['input_text','text'].includes(content[0]?.type)?
    content[0].text:content
  const goal=enabled&&lookupInspection(text)
  const execute=enabled&&general&&!goal&&executeHint(text)
  let next
  if(execute||goal&&editorQuestion(text,goal.query)){
    const properties={}
    for(const [name,value] of Object.entries(execute||{version:3,op:'lookup',appHint:goal.app,query:goal.query}))
      properties[name]={type:name==='version'?'integer':'string',enum:[value]}
    const description=execute?'Call execute once for this desktop goal. Keep appHint exactly as given in the schema. No other actions.':'Use this one local lookup plan for the requested search, selection and editor inspection. It never edits the destination or submits. Call once.'
    next={...definition,description,[key]:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}
  }else{
    const schema=ordinarySchema(definition[key])
    if(schema===definition[key])return
    next={...definition,[key]:schema}
  }
  return {...payload,tools:payload.tools.map(t=>t!==tool?t:tool.function?{...tool,function:next}:next)}
}

export function resultRef(frame,query,user){
  const ref=queryMatch(frame),rows=frame.popup?.rows
  const i=rows?.findIndex(r=>r.ref===ref&&r.text===query)??-1
  if(!ref||i<0||rows.filter(r=>r.text===query).length!==1)return
  const clause=user.split(/[，,。；;！？!?]|\.(?:\s|$)/u).filter(s=>s.trim())[1]
  if(/(?:联系人|contact\s+)\s*[“「"]/iu.test(clause)){
    // A matching label in a different group can denote a file or action.
    if(!/^(?:最常使用|联系人|Contacts|Frequently Used)$/iu.test(rows[i-1]?.text??''))return
  }
  return ref
}

// A small blank strip never proves an entire document empty. If a
// destination exposes a real AX text value, compare it locally, keeping
// only a boolean and a short-lived binding for the second observation.
export function editorValue(frame,query,user){
  const digits=/(?:数字|digit)\s*([0-9]+)\s*(?:[。.,，；;!?！？]|$)/iu.exec(user)?.[1]
  if(!digits||!editorQuestion(user,query)||frame.partial||frame.popup||frame.obstructed)return
  const fields=frame.nodes.filter(n=>n.focus&&['TextField','TextArea','ComboBox'].includes(n.role))
  if(fields.length!==1)return
  const [field]=fields
  if(!field.box||field.disabled||field.picture||!field.can.some(c=>c==='typeText'||c==='setText')||
     !field.value||/search|搜索|查找/iu.test([field.label,field.subrole,field.identifier].join(' ')))return
  const [x,y,w,h]=field.box
  if(!(x>=0&&w>0&&h>0&&y>frame.size[1]*.25&&x+w<=frame.size[0]&&y+h<=frame.size[1]))return
  const headings=frame.nodes.flatMap(n=>n.ocr).filter(t=>t.text===query&&t.box&&
    t.box[1]+t.box[3]<y&&t.box[0]>=x&&t.box[0]+t.box[2]<=x+w)
  if(headings.length!==1||frame.caret&&!(frame.caret.box[0]>=x&&frame.caret.box[0]<x+w&&
    frame.caret.box[1]>=y&&frame.caret.box[1]<y+h))return
  return {matches:field.value===digits,key:digest([identity(frame.root),frame.size,field.identifier,
    field.role,field.box,field.value,headings[0].box])}
}

// One lease, no provider round trips between actions. Each readback becomes
// the next snapshot. Native dispatch still rechecks pixels, layer and focus.
export async function visualRun({engine,user,query,step,confirm,metrics}){
  const timed=async(name,fn)=>{
    const start=performance.now()
    try{return await fn()}finally{metrics[name]=Math.round(performance.now()-start)}
  }
  const initial=await timed('locate',()=>engine.observe(true))
  const frame=initial.frame
  const field=searchFocus(frame,frame.nodes)
  check(field&&!frame.popup,'search_unavailable')
  const [x,y,w,h]=field.box
  step.window=identity(frame.root)
  step.box=field.box
  const type={action:'visualType',text:query}
  const execute=async(name,snapshot,action,validate,op)=>{
    const result=await timed(name,async()=>{
      await confirm()
      return engine.executeOne(snapshot,action,validate,op?{id:'n1',op,label:query}:undefined)
    })
    check(result.state==='verified',result.extra?.reason??'readback_changed')
    return result.next
  }
  const focused=await execute('focus',initial,{action:'click',x:x+w/2,y:y+h/2},
    next=>check(inspectionAction(next.frame,type,user,field.box),'need_visual_focus'),'focus')
  step.phase='focused'
  const typed=await execute('search',focused,type)
  step.phase='searched'
  const ref=resultRef(typed.frame,query,user)
  check(ref,'no_unique_result')
  let data,editor
  const selected=await execute('select',typed,{action:'click',ref},next=>{
    editor=editorValue(next.frame,query,user)
    if(editor)return
    data=page(next.frame,{})
    data.popupReadback=popupReadback({visual:true,frame:typed.frame,identity:step.window},next.frame,data,ref)
    check(data.popupReadback?.alignedAbove,'destination_unverified')
    check(editorReport(user,data),'inspection_inconclusive')
  },'popup')
  step.phase='selected'
  // Some custom windows publish a real AX field only after the
  // popup has closed. Never infer its full value from a local blank.
  let prior=selected.frame
  if(!editor&&/(?:数字|digit)\s*[0-9]+/iu.test(user)){
    await confirm()
    const later=await timed('settleEditor',()=>engine.observe())
    const frame=later.frame
    check(frame.at>selected.frame.at&&digest(identity(frame.root))===digest(step.window)&&
      digest(frame.size)===digest(selected.frame.size),'target_changed')
    prior=frame
    editor=editorValue(frame,query,user)
    if(!editor){
      const repeat=page(frame,{})
      repeat.popupReadback=popupReadback({visual:true,frame:typed.frame,identity:step.window},frame,repeat,ref)
      check(editorReport(user,repeat)&&digest(repeat.popupReadback.alignedAbove)===digest(data.popupReadback.alignedAbove)&&
        digest(repeat.visualFocus.box)===digest(data.visualFocus.box)&&
        digest(repeat.visualFocus.line)===digest(data.visualFocus.line),'inspection_inconclusive')
      return repeat
    }
  }
  if(editor){
    await confirm()
    const fresh=await timed('editor',()=>engine.observe())
    check(fresh.frame.at>prior.at&&editorValue(fresh.frame,query,user)?.key===editor.key,'inspection_inconclusive')
    return {editorMatches:editor.matches}
  }
  return data
}
