import { root,node } from './world.mjs'
import { createBackend } from '../../drivers/pi-computer-use.mjs'
import { runWorkflow } from '../../core/workflows.mjs'
import { independentJudge } from '../../bench/v2/judges.mjs'
import { digest } from '../../core/office.mjs'

const folder='离线资料',old='春季项目',value='夏季项目',url='https://example.invalid/items/16'
export const cases=['finder','bookmark','form','checklist','document','sheet','reconcile']
const spec={
  bookmark:{folder,old,value,recordId:'16',urlDigest:digest(url)},
  finder:{folder,name:old,recordId:'16'},
  form:{first:{label:'地区',value:'南区'},second:{label:'颜色',value:'青绿'},receipt:'样本已接收',recordId:'case6'},
  checklist:{items:[{label:'林地',value:'1'},{label:'湿地',value:'0'}]},
  document:{recordId:'doc8',label:'正文',edits:[{old:'观察 12 次',value:'观察 17 次'},{old:'待整理',value:'已归档'}]},
  sheet:{recordId:'window6',sheet:'记录',book:'观察',address:'B3',old:'7',value:'10'},
  reconcile:{recordId:'out1',label:'交接单'}
}
const seed={
  bookmark:{roots:{bar:{type:'folder',name:folder,id:'4',children:[
    {type:'url',id:'16',name:old,url},{type:'url',id:'17',name:'其他',url:'https://example.invalid/17'}]}}},
  finder:{},form:{submissions:0,values:[]},
  checklist:[{label:'海岸',value:'1'},{label:'林地',value:'1'},{label:'湿地',value:'1'}],
  document:{type:'text/plain',complete:true,id:'doc8',body:'十月报告\r\n观察 12 次\r\n待整理\r\n尾注\r\n'},
  sheet:{complete:true,book:'观察',sheet:'记录',selection:'B3',cells:[
    {address:'A3',value:'树木'},{address:'B3',value:'7'},{address:'C3',formula:'=B3*2'}]},
  reconcile:{sources:[
    {id:'A',version:1,complete:true,rows:[{order:'O2',currency:'CNY',value:'0.30'},{order:'O1',currency:'CNY',value:'1.00'}]},
    {id:'B',version:2,complete:true,rows:[{order:'O2',currency:'CNY',value:'0.10'}]}],
    destination:{complete:true,type:'text/plain',id:'out1',body:''}}
}
export function environment(kind,fault) {
  const window=kind==='bookmark'?{...root,app:'Google Chrome',bundleId:'com.google.Chrome'}:
    kind==='finder'?{...root,app:'Finder',bundleId:'com.apple.finder'}:root
  const job={kind,...structuredClone(spec[kind])}
  let saved=structuredClone(seed[kind])
  let rev=0,mode='list',draft=old,first='',second='',loaded=false,editing,commits=0
  const ops=[]
  const row=(title,body)=>node('AXRow',title,body,{identifier:'16',canPress:true})
  const group=(title,children)=>node('AXGroup',title,'',{children})
  const button=title=>node('AXButton',title)
  const control=(label,value)=>node('AXTextField',label,value)
  const text=(label,value)=>node('AXStaticText',label,value)
  function contents() {
    if(kind==='bookmark') {
      const item=saved.roots.bar.children[0]
      if(mode==='editor')return [node('AXDialog','编辑书签','',{identifier:fault==='unrelated'?'99':item.id,children:[
        control('名称',draft),control('网址',item.url),text('文件夹',folder),button('保存'),button('取消')]})]
      if(mode==='menu')return [node('AXMenu',item.name,'',{identifier:item.id,children:[
        node('AXMenuItem','修改','',{canPress:true})]})]
      const rows=[row(item.name,item.url)]
      if(fault==='duplicate')rows.push(row(old,url))
      if(fault==='collision')rows.push(row(value,url))
      return [group(folder,rows)]
    }
    if(kind==='form')return [control('地区',first),...(loaded?[control('颜色',second),button('提交测试表单')]:[]),
      ...(saved.submissions?[text('样本已接收','')]:[])]
    if(kind==='finder')return [text('范围',fault==='wrongFolder'?'另一区域':folder),
      node('AXTextField','搜索',first,{subrole:'AXSearchField'}),group(folder,loaded?
        [row(old,saved.name?'1':'0'),...(fault==='duplicate'?[row(old,'0')]:[])]:[])]
    if(kind==='checklist')return saved.map(x=>node('AXCheckBox',x.label,x.value,{canPress:true}))
    if(kind==='sheet')return [text('工作簿',saved.book),group(job.sheet,[
      node('AXCell','B3',editing??saved.cells[1].value,{identifier:'B3',focused:fault!=='lostFocus',canSetValue:true})]),button('保存')]
    const doc=saved.destination??saved
    return [node('AXTextArea',job.label,editing??doc.body,{identifier:doc.id,canSetValue:true}),button('保存')]
  }
  function outline() {
    let id=rev*100
    const map=n=>({...n,ref:'@e'+(++id),children:n.children.map(map)})
    return {root:map(node('AXWindow','', '',{children:contents()}))}
  }
  const find=(n,id)=>n.ref===id?n:n.children.map(c=>find(c,id)).find(Boolean)
  function input(a,n) {
    ops.push(n.title)
    if(kind==='bookmark') {
      if(n.role==='AXRow')mode='menu'
      if(n.title==='修改'){mode='editor';draft=saved.roots.bar.children[0].name}
      if(n.title==='名称')draft=a.text
      if(n.title==='取消')mode='list'
      if(n.title==='保存'){
        commits++;mode='list';saved.roots.bar.children[0].name=draft
        if(fault==='otherChanged')saved.roots.bar.children[1].url='about:blank'
        if(fault==='changedURL')saved.roots.bar.children[0].url='about:blank'
      }
    } else if(kind==='form') {
      if(n.title==='地区')first=a.text
      if(n.title==='颜色')second=a.text
      if(n.title==='提交测试表单'){commits++;saved={values:[first,second],submissions:fault==='twice'?2:1}}
    } else if(kind==='finder') {
      if(n.title==='搜索')first=a.text
      else saved={folder,name:n.title,recordId:'16'}
    } else if(kind==='checklist') {
      const item=saved.find(x=>x.label===n.title)
      item.value=item.value==='1'?'0':'1'
      if(fault==='extra')saved.reverse()
    } else if(n.title==='保存') {
      commits++
      if(kind==='sheet') {
        saved.cells[1].value=editing
        if(fault==='collateral')saved.cells[2].formula=''
      } else (saved.destination??saved).body=editing
      if(fault==='notSaved')saved=structuredClone(seed[kind])
    } else {
      editing=a.text
      if(fault==='sourceChanged')saved.sources[1].version++
    }
  }
  const invoke=async(tool,args)=>{
    const ok=data=>({isError:false,result:{details:{tool,...data}}})
    if(tool==='find_roots') return ok({windows:[window],returned:1,totalMatches:1,hasMore:false})
    if(tool!=='observe_ui' && args.stateId!=='state'+rev)throw Error('stale state')
    if(tool==='wait_for') {
      loaded=!!first
      return ok({baseStateId:args.stateId,stateId:'state'+(++rev),outline:outline(),found:loaded})
    }
    if(tool==='act_ui') {
      const [action]=args.actions
      input(action,find(outline().root,action.ref))
      if(fault==='lost'&&commits) return ok({status:'post_action_observation_failed'})
    }
    return ok({status:'ok',view:'full',target:window,capture:{stateId:'state'+(++rev)},outline:outline(),
      execution:tool==='act_ui'?{outcome:'worked'}:undefined})
  }
  const judge=independentJudge(kind,async()=>structuredClone(saved))
  return {invoke,job,judge,ops,get saved(){return saved},get commits(){return commits}}
}
export async function recipe(kind,fault,options={}) {
  const env=environment(kind,fault)
  const {invoke,job,judge,ops}=env
  const driver=createBackend(invoke,{allowWrites:true,allowCapture:true})
  const signal=new AbortController().signal
  const [w]=await driver.find({},signal)
  const initial=await driver.bind(w,signal)
  const result=await runWorkflow({driver,initial,job,signal,judge,simulated:true,
    confirmDiff:async changes=>changes.length===2 && fault!=='decline',...options})
  return {result,ops,saved:env.saved,commits:env.commits}
}
