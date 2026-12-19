import {digest,identity} from './frame-id.mjs'
import {requireThat as check} from './policy.mjs'
import {sameSubject,compatible} from './anchors.mjs'
import {independentFields,documentScope} from './acceleration.mjs'
import {localDocument} from './direct.mjs'
import {unique} from './planner-view.mjs'
import {userScope,lookupInspection,searchPhrase} from './user-scope.mjs'
import {atCaret,searchFocus,usableCaret,searchSuggestions} from './visual.mjs'

const dangerous=/password|secret|token|pay(?:ment)?|submit|send|login|delete|publish|buy|confirm|save|allow|发送|确认|提交|删除|支付|购买|授权|登录|密码|验证码|保存|发布/iu
const same=(a,b)=>digest(a)===digest(b)
const named=(n,s)=>n.label===s||(!n.label&&n.value===s)
const safe=n=>n&&!n.disabled&&!n.picture&&!dangerous.test([n.identifier,n.label,n.subrole].join(' '))
const center=([x,y,w,h])=>({x:x+w/2,y:y+h/2})
const words=f=>f.nodes.flatMap(n=>n.ocr??[])
const isRow=n=>['Row','Cell','ListItem','OutlineRow'].includes(n.role)
const listRoles=['List','Table','Outline','ScrollArea']
function children(f,root){
  const ids=new Set([root.ref])
  return f.nodes.filter(n=>{
    if(!ids.has(n.parent))return false
    ids.add(n.ref)
    return true
  })
}
function outside(frame,root){
  const remove=new Set(children(frame,root))
  return {...frame,nodes:frame.nodes.filter(n=>!remove.has(n))}
}
function list(frame,label){
  return unique(frame.nodes.filter(n=>listRoles.includes(n.role)&&n.label===label))
}
function rows(frame,container){
  return children(frame,container).filter(isRow)
}
function row(frame,container,text){
  // Parents precede their children. Propagate matching captions upwards
  // once, including every enclosing row so nested matches remain ambiguous.
  const nodes=children(frame,container),captions=new Set(),matches=[]
  for(let i=nodes.length-1;i>=0;i--){
    const n=nodes[i],inside=captions.has(n.ref)
    if(isRow(n)&&(inside||named(n,text)))matches.push(n)
    if(inside||n.role==='StaticText'&&named(n,text))captions.add(n.parent)
  }
  return unique(matches)
}
function rowNames(frame,container){
  return rows(frame,container).map(n=>[n.identifier,n.label,n.value,n.box])
}
function menu(frame,label){
  return unique(frame.nodes.filter(n=>['PopUpButton','MenuButton','ComboBox'].includes(n.role)&&n.label===label))
}
function exactOCR(frame,text){
  return unique(words(frame).filter(w=>w.text===text&&w.box&&w.box[2]>0&&w.box[3]>0))
}
function nearLabel(box,[x,y,w,h]){
  return box&&Math.abs(box[1]-y)<Math.max(h,20)&&Math.abs(box[0]-x)<Math.max(2*w,60)
}

// Offered aliases expire with the observation. A label from the screen can
// match a user literal, but cannot add a new operation or supply input text.
export function navigation(ticket,user,ledger){
  const f=ticket.frame
  const scope=userScope(user)
  if(!['normal','inspect'].includes(scope)||!f.root.processStart||
    f.partial||f.obstructed||!user.includes(ticket.app)&&!user.includes(f.root.app))return []
  const candidates=[]
  const add=(match,op,label,action,detail={})=>{
    if(scope==='inspect'&&op!=='search'||!label||label.length>96||dangerous.test(label))return
    if(action.ref&&!ticket.refs.has(action.ref))return
    candidates.push({offset:match.index,op,label,action,...detail})
  }
  const select=/在[「“]([^」”]+)[」”](?:列表|目录|文件夹)(?:里|中)?[，, ]*(?:找到|选择|选中|点击)[「“]([^」”]+)[」”]/u.exec(user)
    ??/in [“"]([^”"]+)[”"] list[ ,]+(?:select|click|find) [“"]([^”"]+)[”"]/iu.exec(user)
  if(select){
    const [,label,name]=select
    const container=list(f,label)
    if(safe(container)&&!dangerous.test(name)){
      const target=row(f,container,name)
      if(target&&!target.selected&&safe(target)&&target.box&&f.visual&&
        !children(f,target).some(n=>n.role==='Link'||dangerous.test(n.label))&&
        (/点击|click/iu.test(select[0])||target.selectable===true)){
        add(select,'selectRow',name,{action:'click',...center(target.box)},{container:label})
      }else if(!target&&container.can.includes('scroll')&&ledger.scrolls<4){
        add(select,'scrollPage',label,{action:'scroll',ref:container.ref,scrollY:-3},{name})
      }
    }
  }
  const lookup=scope==='inspect'?lookupInspection(user):undefined
  const search=lookup?{index:user.indexOf(lookup.query)}:searchPhrase.exec(user)
  const term=lookup?.query??search?.[1]
  const plain=/(?:搜索|查找|\bsearch(?: for)? |\bfind )\s*([^，。！？,;；「“"\n]{1,96}?)(?=并播放|然后播放|再播放| and play\b|[，。！？,;；]|$)/iu.exec(user)
  const query=term??plain?.[1].trim()
  if(scope==='normal'&&!ledger.confirmedSearch&&!select&&query&&!dangerous.test(query)&&
    searchSuggestions(f,query))
    add(search??plain,'confirmSearch',query,{action:'confirmSearch',text:query})
  if(term&&!dangerous.test(term)&&!f.popup){
    const input=unique(f.nodes.filter(n=>['SearchField','TextField'].includes(n.role)&&
      /search|搜索|查找/iu.test(n.label+' '+n.subrole)&&n.can.includes('setText')))
    if(safe(input)&&!input.value)add(search,'search',input.label||'Search',{action:'setText',ref:input.ref,text:term})
  }
  const expand=/(?:展开|expand )[「“"]([^」”"]+)[」”"]/iu.exec(user)
  if(expand){
    const n=unique(f.nodes.filter(n=>n.role==='DisclosureTriangle'&&n.label===expand[1]))
    if(safe(n)&&n.can.includes('press')&&(n.expanded===false||n.value==='0'))
      add(expand,'reveal',n.label,{action:'press',ref:n.ref})
  }
  const choice=/(?:在|从)?[「“"]([^」”"]+)[」”"](?:菜单|下拉框)(?:中|里)?(?:选择|选中)[「“"]([^」”"]+)[」”"]/u.exec(user)
  if(choice){
    const [,label,name]=choice,button=menu(f,label)
    if(safe(button)&&!dangerous.test(name)){
      if(f.popup&&ledger.menu&&ledger.menu.id===digest(identity(f.root))&&ledger.menu.label===label&&
        ledger.menu.popup===digest(f.popup.scope)&&ledger.menu.name===name){
        const item=unique(f.popup.rows.filter(n=>n.text===name))
        if(item)add(choice,'pickMenu',name,{action:'click',ref:item.ref},{container:label})
      }else if(!f.popup&&button.can.includes('press')&&button.value!==name&&f.visual)
        add(choice,'openMenu',label,{action:'press',ref:button.ref},{name})
    }
  }
  const clicks=[...user.matchAll(/(?:点击|click )[「“"]([^」”"]+)[」”"]/giu)]
  if(f.visual&&clicks.length&&!select&&!choice){
    if(f.popup){
      const items=f.popup.rows.filter(n=>clicks.some(m=>m[1]===n.text)&&!dangerous.test(n.text))
      const item=unique(items)
      if(item)add(clicks.find(m=>m[1]===item.text),'popup',item.text,{action:'click',ref:item.ref})
    }else if(!f.caret){
      const label=clicks[0][1]
      const word=exactOCR(f,label)
      if(word&&!dangerous.test(label))add(clicks[0],'focus',label,{action:'click',...center(word.box)},{box:word.box})
    }
  }
  if(f.visual&&usableCaret(f)&&!candidates.length){
    const type=/(?:输入|type )[「“"]([^」”"]{1,256})[」”"]/iu.exec(user)
    if(type&&!dangerous.test(type[1])&&!atCaret(f,type[1])&&(!search||search[1]===type[1])){
      const prior=clicks.findLast(m=>m.index<type.index)
      const label=prior&&exactOCR(f,prior[1])
      if(label&&!nearLabel(f.caret.box,label.box))return []
      if(search&&searchFocus(f,f.nodes)?.position==='elsewhere')return []
      add(type,'visualType','focused editor',{action:'visualType',text:type[1]})
    }
  }
  // A filtered OCR page may contain no controls. Find is scoped to the
  // bound window itself and never implies permission to type into it.
  const find=/(?:搜索|查找|\bsearch\b|\bfind\b)/iu.exec(user)
  if(scope==='normal'&&find&&!candidates.length&&!select&&!choice&&!clicks.length&&
     !ledger.find&&!ledger.confirmedSearch&&f.visual&&!f.popup&&!f.caret&&!searchFocus(f,f.nodes)&&
     f.root.kind==='window'&&f.nodes[0]?.role==='Window'&&!f.nodes[0].picture&&
     !f.nodes.some(n=>n.can?.includes('typeText')||n.can?.includes('setText')))
    add(find,'find','Find (⌘F)',{action:'keypress',keys:['cmd','f']})
  // Convey the user's ordering without disclosing the command or values
  // to the optional visual ranker.
  return candidates.sort((a,b)=>a.offset-b.offset).map(({offset,...c},i)=>({...c,id:'n'+(i+1)}))
}

export function navigationChoice(ticket,request){
  check(Object.keys(request).length===2&&request.action==='navigate','invalid_navigation')
  const c=ticket.navigation?.find(c=>c.id===request.choice)
  check(c,'missing_navigation')
  return c
}

export function navigationEvidence(choice,before,after,ledger){
  const {op,label,container,name}=choice
  check(same(identity(before.root),identity(after.root))&&!after.obstructed&&!after.partial,'target_changed')
  if(['scrollPage','selectRow'].includes(op)){
    const key=container??label
    const a=list(before,key),b=list(after,key)
    check(safe(a)&&safe(b)&&a.identifier===b.identifier&&same([a.box],[b.box])&&
      sameSubject(outside(before,a),outside(after,b)),'list_changed')
    if(op==='scrollPage'){
      const old=rowNames(before,a),now=rowNames(after,b)
      const token=digest([identity(after.root),key,now])
      check(now.length&&!same(old,now)&&!ledger.pages.has(token),'scroll_stalled')
      ledger.pages.add(token);ledger.scrolls++
    }else{
      const selected=row(after,b,label)
      check(selected?.selected&&rows(after,b).filter(n=>n.selected).length===1,'selection_unconfirmed')
    }
    return
  }
  check(sameSubject(before,after,{allowNew:true}),'subject_changed')
  if(op==='reveal'){
    const n=unique(after.nodes.filter(n=>n.role==='DisclosureTriangle'&&n.label===label))
    check(n&&(n.expanded===true||n.value==='1'),'expand_unconfirmed')
  }else if(op==='openMenu'){
    check(after.popup&&!before.popup&&menu(after,label)&&unique(after.popup.rows.filter(n=>n.text===name)),'menu_unconfirmed')
    ledger.menu={id:digest(identity(after.root)),label,name,popup:digest(after.popup.scope)}
  }else if(op==='pickMenu'){
    check(!after.popup&&menu(after,container)?.value===label,'selection_unconfirmed')
    ledger.menu=undefined
  }else if(op==='popup'){
    const chosen=frame=>unique(words(frame).filter(w=>w.box&&w.box[2]>0&&w.box[3]>0&&
      (w.text===label||w.text.replace(/^(?:Selected\s+|已选中[：:\s]*)/iu,'')===label)))
    check(!after.popup&&chosen(after)&&!chosen(before),'selection_unconfirmed')
  }else if(op==='focus'){
    check(!before.caret&&nearLabel(after.caret?.box,choice.box),'focus_unconfirmed')
  }else check(['search','visualType'].includes(op),'invalid_navigation')
}

export function navigationLedger(){return {scrolls:0,pages:new Set(),menu:undefined}}

// Only literal, same-app, same-process transfers between two explicitly
// named windows. Read the source again before opening the target writer.
export function transfer(user,app){
  if(userScope(user)!=='normal'||dangerous.test(user))return
  const parts=/^在 (.+?) 中，把「([^」]+)」窗口的「([^」]+)」复制到「([^」]+)」窗口的「([^」]+)」(?:，核对后停止)?。?$/u.exec(user)
  if(!parts||parts[1]!==app||parts[2]===parts[4])return
  return {source:parts[2],field:parts[3],destination:parts[4],target:parts[5]}
}

export function transferEndpoint(frame,title,label){
  check(frame.root.title===title&&localDocument(frame)&&!documentScope(frame).web,'wrong_document')
  const node=unique(independentFields(frame).filter(n=>n.label===label))
  check(safe(node),'unsafe_field')
  return node
}

export function transferValue(snapshot,fresh,destination,spec){
  const from=transferEndpoint(fresh,spec.source,spec.field)
  const to=transferEndpoint(destination,spec.destination,spec.target)
  check(compatible(snapshot,fresh)&&snapshot.root.processStart===destination.root.processStart&&
    snapshot.root.pid===destination.root.pid&&snapshot.root.bundleId===destination.root.bundleId&&
    snapshot.root.windowId!==destination.root.windowId,'source_changed')
  check(!to.value&&from.value.trim()&&from.value.length<=256&&!dangerous.test(from.value)&&
    !/[\p{Cc}\p{Cf}]|\b\d{4,8}\b|(?:sk-|ghp_|github_pat_)/iu.test(from.value),'invalid_source')
  return {ref:to.ref,action:'setText',text:from.value}
}

export async function recheckSource({source,spec,destination,open,query,signal,active,roots,attach}){
  check(source&&source.expires>performance.now(),'stale_source')
  const reader=await open({flow:true,browser:true,signal,writes:false,drive:false,images:false})
  try{
    active()
    const listing=(await reader.invoke('find_roots',query,signal)).result.details
    const root=unique(roots(listing,query).filter(w=>w.title===spec.source&&w.available))
    check(root&&!listing.hasMore&&root.windowId===source.frame.root.windowId,'source_changed')
    const fresh=(await reader.invoke('observe_ui',{root:root.ref,mode:'semantic'},signal)).frame
    attach(fresh.root)
    active()
    return transferValue(source.frame,fresh,destination,spec)
  }finally{await reader.close(false)}
}
