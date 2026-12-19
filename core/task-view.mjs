import {digest,identity} from './frame-id.mjs'
import {binding,unique} from './planner-view.mjs'
import {literalMatch,safeName} from './task-scope.mjs'
import {requireThat as check} from './policy.mjs'
import {mediaChoices} from './task-media.mjs'

export const lists=['List','Outline','Table','ScrollArea','RadioGroup']
const rowRoles=['Row','ListItem','RadioButton','OutlineRow']
export const staticRoles=['StaticText','Heading']
const label=n=>n.label||n.value
export const children=(frame,parent)=>frame.nodes.filter(n=>n.parent===parent.ref)
export function descendants(frame,parent){
  const ids=new Set([parent.ref])
  return frame.nodes.filter(n=>{
    if(!ids.has(n.parent))return false
    ids.add(n.ref)
    return true
  })
}
export const selectableRows=(f,list)=>descendants(f,list).filter(n=>rowRoles.includes(n.role))
export const isSelected=n=>n.role==='RadioButton'?n.value==='1':n.selected===true
const roles=new Set([...lists,'DisclosureTriangle','Button','Group','MenuButton','PopUpButton','ComboBox'])
export const safeNode=n=>!!n&&!n.disabled&&!n.picture&&safeName(label(n))&&
  (!n.identifier||safeName(n.identifier))&&!/auto.?submit|checkout|自动提交|付款|下单|订购|移除|确认|confirm/iu.test(n.label+' '+n.identifier)
export function nodeKey(f,node){
  const path=[]
  for(let n=node;n;n=f.nodes.find(x=>x.ref===n.parent)){
    path.push([n.role,n.subrole,n.identifier,n.label])
    check(path.length<=80,'invalid_hierarchy')
  }
  return digest(path)
}
export function treeKey(f,ignore=()=>false,geometry=true){
  const paths=new Map(),rows=[]
  for(const n of f.nodes){
    const key=digest([paths.get(n.parent),n.role,n.subrole,n.identifier,n.label])
    paths.set(n.ref,key)
    if(ignore(n)||n.role==='StaticText'&&/^(?:clock|timer|sky-clock)$/i.test(n.identifier)&&/^\d+$/.test(n.value))continue
    rows.push([key,n.value,n.selected,n.expanded,n.disabled,n.can,geometry?n.box:null,n.picture,n.focus])
  }
  return digest([identity(f.root),rows])
}
export function scopedFrame(f){
  check(f.root.kind==='window'&&f.root.documentKey&&f.root.processStart&&!f.partial&&!f.obstructed,'target_changed')
  check(!f.nodes.some(n=>['Dialog','Sheet','Alert','Drawer'].includes(n.role)),'overlay_present')
}
export function readProperty(f,task,record){
  // Only an actual label/value pair in the selected row or an unambiguous
  // group bound to that row is eligible. Never send the value to the planner.
  let nodes=f.nodes
  if(record){
    nodes=descendants(f,record)
    const panels=f.nodes.filter(n=>n.role==='Group'&&n.label===label(record)&&
      n.identifier&&record.identifier&&n.identifier===record.identifier)
    const panel=unique(panels)
    if(panel)nodes.push(...descendants(f,panel))
  }
  const scope=task.attribute?{...task,suffix:task.attribute}:task
  const result=unique(nodes.filter(n=>staticRoles.includes(n.role)&&!n.picture&&n.label&&n.value&&
    n.value!==n.label&&literalMatch(scope,n.label)&&!n.can.length&&safeNode(n)&&safeName(n.value)))
  if(result)return {node:result,key:result.label,value:result.value}
}
function selection(f,task,ledger,add,facts){
  check(!task.searchRequired,'path_required')
  const containers=f.nodes.filter(n=>lists.includes(n.role)&&literalMatch(task,n.label))
  const list=unique(containers)
  if(list){
    check(safeNode(list),'unsafe_container')
    const rows=selectableRows(f,list)
    const subject=task.subject?{...task,suffix:task.subject}:task
    const target=unique(rows.filter(n=>literalMatch(subject,label(n))))
    if(target){
      check(safeNode(target)&&!descendants(f,target).some(n=>n.role==='Link'||n.can.length),'unsafe_row')
      const selected=rows.filter(isSelected)
      check(selected.length<=1,'ambiguous_selection')
      if(isSelected(target)){
        facts.set('g1',{node:target,container:list,record:nodeKey(f,target)})
        if(task.property){
          const property=readProperty(f,task,target)
          if(property)facts.set('g2',property)
        }
      }else{
        const radio=target.role==='RadioButton'&&list.role==='RadioGroup'&&target.can.includes('press')&&
          rows.every(n=>['0','1'].includes(n.value))&&selected.length===1
        check(radio||target.selectable===true&&target.box,'selection_unsupported')
        add('selectRow',target,'g1',{container:list,radio,visual:!radio,drive:!radio,boundary:true})
      }
      return
    }
    if(list.can.includes('scroll')&&ledger.scrolls<4){
      add('scrollPage',list,'g1',{container:list,drive:true,boundary:true})
      return
    }
  }
  const opener=unique(f.nodes.filter(n=>n.role==='DisclosureTriangle'&&literalMatch(task,n.label)))
  if(opener&&safeNode(opener)&&opener.can.includes('press')&&(opener.expanded===false||opener.value==='0'))
    add('reveal',opener,'g1',{boundary:true})
}
function form(f,task,ledger,add,facts){
  if(ledger.advanced){
    for(const g of task.goals)if(ledger.done.has(g.id))facts.set(g.id,{prior:true})
    const property=readProperty(f,task)
    if(property){
      if(ledger.inspected)facts.set('detail',property)
      else add('inspect',property.node,'detail',{boundary:true})
    }
    return
  }
  const waiting=new Set()
  for(const g of task.goals){
    if(g.after.some(id=>waiting.has(id))){waiting.add(g.id);continue}
    const menu=unique(f.nodes.filter(n=>['PopUpButton','MenuButton','ComboBox'].includes(n.role)&&n.label===g.label))
    if(menu&&g.op==='choose'){
      check(safeNode(menu)&&safeName(g.value)&&!menu.can.includes('typeText'),'unsafe_menu')
      if(menu.value===g.value&&!f.popup)facts.set(g.id,{node:menu})
      else if(f.popup){
        check(ledger.menu?.label===g.label&&ledger.menu.popup===digest(f.popup.scope)&&
          ledger.menu.name===g.value,'overlay_changed')
        const item=unique(f.popup.rows.filter(n=>n.text===g.value))
        check(item,'missing_option')
        add('pickMenu',menu,g.id,{item,g,visual:true,drive:true,boundary:true})
      }else{
        check(menu.can.includes('press'),'unsupported')
        add('openMenu',menu,g.id,{g,visual:true,boundary:true})
      }
      waiting.add(g.id)
      continue
    }
    const b=binding(f,g)
    if(b.missing){
      const disclosure=unique(f.nodes.filter(n=>n.role==='DisclosureTriangle'&&n.label===g.label))
      if(disclosure&&safeNode(disclosure)&&disclosure.can.includes('press')&&
        (disclosure.expanded===false||disclosure.value==='0'))add('reveal',disclosure,g.id,{boundary:true})
      waiting.add(g.id)
    }else if(b.done)facts.set(g.id,{node:b.node})
    else if(g.op==='expect')add('expect',f.nodes[0],g.id,{g,boundary:true})
    else{
      check(safeNode(b.node),'unsafe_control')
      add(g.op,b.node,g.id,{g,options:b.options,boundary:g.op==='ensure'&&g.value})
    }
  }
  if(task.kind==='detail'&&!waiting.size){
    const button=unique(f.nodes.filter(n=>n.role==='Button'&&(task.button?n.label===task.button:/^(?:下一步|详情|Next|Details)$/iu.test(n.label))))
    check(safeNode(button)&&button.can.includes('press')&&!readProperty(f,task),'unsafe_navigation')
    add('advance',button,'detail',{boundary:true})
  }
}
export function inspectTask(f,task,ledger){
  scopedFrame(f)
  const facts=new Map(),choices=[]
  const add=(op,node,goal,params={})=>{
    const token=digest([op,nodeKey(f,node),goal,params.item?.text,params.box])
    choices.push({op,node,goal,token,...params})
  }
  const goals=task.goals?.map(g=>g.id)??['g1']
  if(task.kind==='detail')goals.push('detail')
  if(task.kind==='selection'&&task.property)goals.push('g2')
  if(task.kind==='selection')selection(f,task,ledger,add,facts)
  else if(task.kind==='media')mediaChoices(f,task,ledger,add,facts)
  else if(task.kind==='inspect'){
    const p=readProperty(f,task)
    if(p&&!task.unresolved)facts.set('g1',p)
  }else form(f,task,ledger,add,facts)
  if(f.popup&&task.kind!=='media')check(choices.length===1&&choices[0].op==='pickMenu','overlay_present')
  const complete=goals.every(id=>facts.has(id))
  const progress=digest([choices.map(c=>c.token),[...facts.keys()],ledger.scrolls,!!ledger.advanced])
  return {goals,choices,facts,complete,progress}
}

// Build from the full frame before filtering. A projection cannot turn a
// duplicate or truncated result into a unique target.
export function projectTask(f,task,analysis,epoch,stats,previous,changes=[]){
  const aliases=new Map(),controls=[],byNode=new Map()
  const addNode=(node,choice)=>{
    if(!node)return
    if(byNode.has(node)&&!choice)return byNode.get(node)
    const parent=node.parent&&f.nodes.find(n=>n.ref===node.parent)
    const parentId=parent&&addNode(parent)
    check(controls.length<32,'projection_limit')
    const id='e'+epoch+'_'+(controls.length+1)
    const text=node.label
    const row={id,parent:parentId,role:node.role,label:literalMatch(task,text)?text:undefined,
      selected:node.selected,expanded:node.expanded,disabled:node.disabled,focused:node.focus,
      can:choice?[choice.op]:[],goal:choice?.goal,boundary:choice?.boundary}
    if(choice?.op==='play')row.artistMatched=!!task.artist
    if(choice?.item)row.optionMatched=true
    if(choice?.op==='set')row.valueRef='v'+choice.goal.slice(1)
    if(choice)aliases.set(id,choice)
    controls.push(row)
    byNode.set(node,id)
    return id
  }
  for(const c of analysis.choices){
    addNode(c.node,c)
    for(const other of c.options??[])if(other!==c.node)addNode(other)
  }
  for(const n of f.nodes)if(roles.has(n.role)&&literalMatch(task,n.label))addNode(n)
  const state=analysis.goals.map(id=>{
    const g=task.goals?.find(x=>x.id===id)
    return {id,after:g?.after??(id==='g2'?['g1']:id==='detail'?task.goals.map(g=>g.id):[]),
      outcome:g?.op??(id==='g2'||id==='detail'?'readProperty':task.kind),
      status:analysis.facts.has(id)?'verified':'pending'}
  })
  const view={epoch,goal:state,remaining:{writes:task.writes-stats.attempts,rounds:task.rounds-epoch+1},
    forbid:['commit','leaveWindow',...(task.notOpen?['openItem']:[]),...(task.readOnly?['write']:[])],changes,
    previous:previous.slice(-8),untrustedUI:controls}
  check(Buffer.byteLength(JSON.stringify(view))<=12288,'projection_limit')
  return {aliases,view}
}
