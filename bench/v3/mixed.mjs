import {fixture,form,model} from './fixture.mjs'
import {client} from './native.mjs'
import {createFlow} from '../../core/flow.mjs'
import {Fault} from '../../core/policy.mjs'

export const mixedText='在 SkydiveBench 中，分类填成「蓝组」，开启「显示配送」，配送方式选「自提」，核对后停止。'

// Receiver independently mutates the test UI. Refs change on every observation.
export function mixed(options={}){
  const {api,state}=fixture(2,options)
  const open=api.openDaily
  state.opened=!!options.opened
  state.pick=!!options.pick
  state.access=[]
  state.operations=[]
  state.values[0]=options.value??''
  api.verifiedProfile=async()=>undefined
  api.openDaily=async opts=>{
    state.access.push(opts.writes)
    const worker=await open(opts)
    return {...worker,async invoke(name,args,live,trace){
      const a=args.actions?.[0]
      if(a){
        if(!opts.writes)throw new Error('unexpected write')
        const n=state.frame.nodes.find(n=>n.ref===a.ref)
        state.operations.push([a.action,n.label])
        if(a.action==='press'){
          if(n.role==='CheckBox')state.opened=!state.opened
          else if(n.role==='RadioButton')state.pick=n.label==='自提'
          else throw new Error('unexpected press')
          options.change?.(state,n)
          if(options.lost)throw new Fault('lost_ack')
          name='observe_ui';args={}
        }
      }
      const r=await worker.invoke(name,args,live,trace)
      if(r.frame){
        const f=r.frame
        const parent=f.nodes[0].ref
        let i=state.reads*100+20
        const add=(role,label,value,root=parent)=>{
          const n={role,label,value,identifier:label,parent:root,ref:'@e'+(++i),box:[10,30,120,25],
            can:role==='RadioGroup'?[]:['press'],focus:false,selected:false,picture:false,ocr:[]}
          f.nodes.push(n)
          return n
        }
        const box=add('CheckBox','显示配送',state.opened?'1':'0')
        if(options.disabled)box.disabled=true
        if(options.mixed)box.value='2'
        if(state.opened){
          const group=add('RadioGroup','配送方式','')
          add('RadioButton','快递',state.pick?'0':'1',group.ref)
          add('RadioButton','自提',state.pick?'1':'0',group.ref)
          if(options.duplicate)add('RadioButton','自提','0',group.ref)
        }
        options.modify?.(f,state)
      }
      return r
    }}
  }
  const {ctx,payloads}=model({...options,chunks:(_,view)=>{
    const lines=options.script?.(view)??decide(view)
    return lines.map(row=>typeof row==='string'?row:JSON.stringify(row)+'\n')
  }})
  const config={plan:'auto',autonomous:options.mode??'batch',reuse:'turn',trace:'metrics'}
  const events=[]
  const flow=createFlow(api,{config,sink:e=>events.push(e)})
  const c=client(flow,form,{ctx,userText:options.text??mixedText})
  const run=async()=>{
    try{
      const first=await c.call('observe')
      if(!c.view)return {result:first,state,payloads,events}
      const offered=c.view?.recommendedMode
      const result=await c.call('run',{mode:'autonomous',...options.args})
      return {offered,result,state,payloads,events}
    }finally{await flow.stop()}
  }
  return {run,flow,state}
}

export function decide(view){
  const steps=[]
  for(const g of view.goal){
    const row=view.untrustedUI.find(n=>n.can.includes(g.op)&&(n.group??n.label)===g.label)
    if(row)steps.push({op:g.op,goal:g.id,at:row.id})
  }
  return [...steps,{op:view.goal.some(g=>g.missing)?'refresh':'finish'}]
}
