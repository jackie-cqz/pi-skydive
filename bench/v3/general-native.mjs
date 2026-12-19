import {receiver} from './native.mjs'
import {model} from './fixture.mjs'
import {createFlow} from '../../core/flow.mjs'
import assert from 'node:assert/strict'

export function sampleText(layout){
  if(/^(media|playing)/.test(layout))return '在 SkydiveLab 中，搜索「'+(layout.endsWith('2')?'MOON':'PINE')+'」并播放。'
  if(layout.startsWith('form'))return layout.endsWith('2')?'在 SkydiveLab 中，归档设为「会议计划」。':'在 SkydiveLab 中，工作改成「项目手册」。'
  if(layout.startsWith('menu'))return '在 SkydiveLab 中，主题改成「PINE」。'
  if(layout==='edit2')return '在 SkydiveLab 中，分类填成「蓝组」，然后查看详情页的核验码。'
  if(layout.startsWith('edit'))return '在 SkydiveLab 中，分类填成「蓝组」，然后点击下一步，读取核验码。'
  return layout.endsWith('2')?'在 SkydiveLab 的归档目录选中「会议计划」，告诉我修改时间，别打开文件。':
    '在 SkydiveLab 的工作目录选中「项目手册」，告诉我修改时间，别打开文件。'
}

export function replay(view){
  const rows=[]
  let boundary=false
  for(const n of view.untrustedUI){
    if(!n.can.length)continue
    rows.push({op:n.can[0],at:n.id,goal:n.goal,valueRef:n.valueRef})
    if(n.boundary){boundary=true;break}
  }
  rows.push(!rows.length?{op:'pause',reason:'blocked'}:boundary?{op:'refresh',reason:'changed'}:{op:'finish'})
  return rows.map(row=>JSON.stringify(row)+'\n')
}
export async function probe(layout,mode){
  const form=await receiver(1,layout)
  const {ctx,payloads}=model({chunks:(_,view)=>replay(view)})
  const flow=createFlow(undefined,{config:{plan:'auto',general:mode,reuse:'turn',trace:'metrics'}})
  try{
    const {appHint,windowId,title}=form
    const status=await form.read('status','status')
    assert.ok(status.available)
    assert.equal(status.id,windowId)
    const userText=sampleText(layout)
    const raw=mode==='observe'?{version:3,op:'observe',appHint,windowId,windowTitle:title}:{version:3,op:'execute',appHint,mode:'auto'}
    const result=await flow.run({id:'probe',raw,ctx,userText,userEntry:'probe'})
    const status2=await form.read('status','status')
    const message=flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:'probe',...result}])?.messages[0]
    const view=message?.content[1]?.text
    const data=view&&JSON.parse(view.slice(view.indexOf('{')))
    return {layout,mode,details:result.details,history:status2.history,selected:status2.selected,
      valid:data?.property?.value===status2.value||status2.playing,query:status2.query,controls:data?.controls?.map(n=>[n.role,n.label,n.value,n.can,n.selected,n.expanded]),
      requests:payloads.length}
  }finally{await flow.stop();await form.close()}
}
if(import.meta.main){
  const [mode,...variants]=process.argv.slice(2)
  assert.ok(['observe','batch','stream','shadow'].includes(mode))
  for(const layout of variants){
    assert.match(layout,/^(closed|selected|open|edit|media|playing|form|menu|page|duplicate)2?$/)
    console.log(JSON.stringify(await probe(layout,mode)))
  }
}
