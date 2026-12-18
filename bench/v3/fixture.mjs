import {randomInt} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {surface,flowRoots} from '../../core/surface.mjs'
import {benchProfile} from '../../drivers/profiles.mjs'
import {Fault} from '../../core/policy.mjs'

export const labels=Object.values(benchProfile.fields)
export const values=labels.map((_,i)=>'VAL-'+(i+1))
export const form={appHint:'SkydiveBench',windowId:42,title:'SkydiveBench 1234567890abcdef'}
export const configs={A:['off','step'],B:['turn','step'],C:['turn','batch'],D:['turn','stream'],E:['task','stream'],F:['turn','auto']}
export const configFor=group=>({reuse:configs[group][0],plan:configs[group][1],trace:'metrics'})
export function request(n,dynamic=false,offset=0){
  return '在 SkydiveBench 中'+labels.slice(offset,n+offset).map((label,i)=>dynamic&&i===1?'把本轮代号复制到'+label:label+'填成'+values[i+offset]).join('，')+'，核对后停止'
}
export function targets(view,count,dynamic=false,offset=0){
  return labels.slice(offset,count+offset).map((label,i)=>({
    ref:view.controls.find(n=>n.role==='TextField'&&n.label===label).ref,
    ...(dynamic&&i===1?{copyFrom:'本轮代号'}:{value:values[i+offset]})}))
}

// Independent producer with a bounded event list (at most six synthetic rows).
// result() resolves when done is produced, not when consumed.
export function model(options={}){
  const payloads=[]
  const ctx={model:{provider:'skydive-replay',id:'fixture'},modelRegistry:{streamSimple(m,p,o){
    const input=JSON.parse(p.messages[0].content)
    payloads.push(p)
    const lines=(input.targets??[]).map(t=>JSON.stringify({op:'set',target:t.id,valueRef:t.valueRef})+'\n')
    lines.push(JSON.stringify({op:input.refreshRequired?'refresh':'finish'})+'\n')
    const chunks=options.chunks?.(lines,input)??lines
    const events=[],result=Promise.withResolvers()
    let wake=Promise.withResolvers(),end=false
    function push(type,more={}){
      events.push({type,contentIndex:1,...more})
      wake.resolve();wake=Promise.withResolvers()
    }
    async function produce(){
      let content=''
      try{
        push('thinking_start',{contentIndex:0})
        push('thinking_delta',{contentIndex:0,delta:'{"op":"finish"}\n'})
        push('thinking_end',{contentIndex:0})
        push('text_start')
        for(const [i,delta] of chunks.entries()){
          if(i&&options.gap)await sleep(options.gap,undefined,{signal:o.signal})
          if(options.before)await options.before(i,input,o.signal)
          o.signal.throwIfAborted()
          content+=delta
          push('text_delta',{delta})
        }
        push('text_end',{content:options.rewrite?'revision':content})
        const message={stopReason:options.reason??'stop',content:[{type:'text',text:options.final??content}],usage:options.usage}
        if(!options.disconnect)push('done',{message,reason:message.stopReason})
        result.resolve(message)
      }catch(e){push('error');result.resolve({stopReason:'aborted'})}
      finally{end=true;wake.resolve()}
    }
    void produce()
    return {result:()=>result.promise,async *[Symbol.asyncIterator](){
      while(!end||events.length){
        if(!events.length)await wake.promise
        if(events.length)yield events.shift()
      }
    }}
  }}}
  return {ctx,payloads}
}

export function fixture(n=4,options={}){
  const state={values:Array(n).fill(''),writes:[],opens:0,closes:0,peak:0,inflight:0,reads:0,events:[],subject:'订单 A'}
  const window={kind:'window',windowId:42,windowRef:'@r1',nativeWindowRef:'w1',windowTitle:form.title,
    bundleId:'local.pi.skydive.bench',app:form.appHint,pid:77,isOnscreen:true,isMinimized:false}
  const roots={windows:[window],returned:1,totalMatches:1,hasMore:false}
  const root=flowRoots(roots,{bundleId:window.bundleId,kind:'window'})[0]
  const hook=async name=>{await options.hook?.(name,state)}
  function read(){
    const i=++state.reads
    let ix=i*100
    const node=(role,identifier,extra={})=>({role:'AX'+role,ref:'@e'+(++ix),subrole:'',identifier,title:'',description:'',value:'',children:[],...extra})
    const children=[node('StaticText','sky-clock',{value:String(i)}),node('StaticText','sky-order',{value:state.subject}),
      ...state.values.map((value,j)=>node('TextField','sky-'+(j+1),{value,title:labels[j],canSetValue:true,isTextInput:true,
        rect:{x:160,y:40*j,w:220,h:25}}))]
    if(state.source)children.push(node('StaticText','sky-source',{value:'本轮代号 '+state.source}))
    if(state.duplicate)children.push(node('TextField','other',{title:labels[1],canSetValue:true}))
    if(state.overlay)children.push(node('Sheet','modal'))
    const data={status:'ok',view:'full',capture:{stateId:'A'+i,width:440,height:400},target:window,outline:{root:node('Window','',{children})}}
    state.frame=surface(data,root)
    return {frame:state.frame}
  }
  const api={delay:options.delay??0,verifiedProfile:async()=>benchProfile,
    runningApp:async()=>({bundleId:window.bundleId,pid:window.pid,processStart:'instance'}),
    openDaily:async({trace,signal})=>{
      state.opens++;trace.mark('workerStart')
      await hook('start')
      return {
        begin:()=>hook('begin'),end:()=>hook('end'),close:async()=>{state.closes++;await hook('close')},
        async invoke(name,args,live){
          if(name==='find_roots')return {result:{details:roots}}
          if(name==='observe_ui'){await hook('read');live.throwIfAborted();return read()}
          const action=args.actions[0]
          if(args.actions.length!==1||args.stateId!==state.frame.id)throw new Fault('stale_state')
          const field=state.frame.nodes.find(n=>n.ref===action.ref)
          const j=labels.indexOf(field.label)
          live.throwIfAborted();signal.throwIfAborted()
          trace.mark('workerDispatch')
          state.inflight++;state.peak=Math.max(state.peak,state.inflight)
          state.writes.push({j,at:performance.now()})
          try{
            await hook('inflight')
            state.values[j]=action.text
            if(j===0&&options.dynamic)state.source='CODE-'+randomInt(100000,1000000)
            trace.mark('receiverEffect')
            await hook('effect')
            return {...read(),delivery:'ax',outcome:'worked'}
          }finally{state.inflight--}
        }
      }
    }}
  return {state,api}
}
