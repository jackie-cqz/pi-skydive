// A request can shrink the budget. Only the original user entry supplies
// effects and operands. These local objects are never serialized as prompts.
import {Fault,requireThat as check} from './policy.mjs'
import {scopedGoals,editorQuestion,parseUser} from './goal-spec.mjs'
import {lookupInspection,userScope,instructions} from './user-scope.mjs'
import {playbackTitle} from './playback.mjs'
import {knownBundle} from './application-names.mjs'
import {normal} from './observe.mjs'

const forbidden=/支付|购买|订阅|授权|密码|验证码|转账|删除|发布|发送|提交|保存|登录|账号|下载|运行脚本|清空|粘贴|剪切|上传|\b(?:send|buy|pay|subscribe|purchase|delete|save|publish|submit|password|token|login|install|upload|download|paste)\b/iu
export const safeName=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=96&&
  !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)&&!forbidden.test(s)
const noOpen=/(?:不要|禁止|勿|别|不)(?:去)?打开(?:这个|该|这份)?(?:文档|文件|条目|项目|它)?|(?:do not|don't|without) open(?:ing)?(?: (?:the )?(?:file|item|it))?/giu
const select=/选择|选中|选取|选定|单选|高亮|\b(?:select|highlight|pick|choose)\b/iu
const read=/告诉|查看|核对|检查|读取|显示|查询|多少|什么|\b(?:read|check|report|show|tell|find out|what)\b/iu
const quotes=/「([^「」]+)」|“([^“”]+)”|"([^"]+)"/gu
const operand=match=>match.slice(1,4).find(Boolean)
const mentions=(s,app)=>normal(s).includes(normal(app))
function matchApp(text,app){
  const s=text.normalize('NFC')
  const i=s.toLowerCase().indexOf(app.toLowerCase())
  if(i<0)return false
  // App names embedded in an operand, e.g. a document title, are not grants.
  const prefix=s.slice(0,i).trim()
  return prefix.length<64&&/^(?:(?:请|帮我|麻烦你?|现在|先|在|用|打开|启动|进入|切换到|到|我的|一下|让|the\b|please\b|in\b|on\b|using\b|open\b|launch\b|use\b|go to\b)\s*)*$/iu.test(prefix)&&
    !/^[a-zA-Z0-9_.-]/.test(s.slice(i+app.length))
}
export function taskLimits(request,complexity=1,paged=false){
  const limits=request.limits??{}
  check(limits&&typeof limits==='object'&&!Array.isArray(limits)&&Object.keys(limits).every(k=>['rounds','writes'].includes(k)),'invalid_limits')
  const cap={rounds:paged?6:complexity>3?4:3,writes:paged||complexity>3?8:6}
  for(const [key,n] of Object.entries(limits)){
    check(Number.isInteger(n)&&n>=1&&n<=cap[key],'invalid_limits')
    cap[key]=n
  }
  return cap
}
export function validateExecute(r,config,entry,previous){
  check(config.plan==='auto'&&['shadow','batch','stream'].includes(config.general),'mode_disabled')
  check(typeof entry==='string'&&entry.length>0,'scope_required')
  check(r.version===3&&r.op==='execute'&&r.mode==='auto'&&typeof r.appHint==='string'&&r.appHint===r.appHint.trim()&&
    Object.keys(r).every(k=>['version','op','mode','appHint','windowId','limits'].includes(k)),'invalid_request')
  if(r.windowId!==undefined)check(Number.isSafeInteger(r.windowId)&&r.windowId>0&&previous?.identity[2]===r.windowId&&
    previous.app===r.appHint&&previous.expires>performance.now(),'stale_frame')
  check(r.limits!==null,'invalid_limits')
  taskLimits(r,1,true)
}

// No-open is a path constraint, not permission for a generic click.
// Actions still need an exact object and an independently provable effect.
export function taskScope(user,app){
  check(typeof user==='string'&&user.trim()&&user.length<=2048&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(user),'scope_required')
  user=user.trim().normalize('NFC')
  const inspection=lookupInspection(user)
  if(inspection&&editorQuestion(user,inspection.query)){
    check(normal(inspection.app)===normal(app)||knownBundle(app)&&knownBundle(app)===knownBundle(inspection.app),'user_restricted')
    return {kind:'lookup',query:inspection.query,user,app}
  }
  check(safeName(app)&&matchApp(user,app),'scope_required')
  const masked=user.replace(quotes,' ')
  const bare=masked.replace(noOpen,'')
  const notOpen=bare!==masked
  const scope=userScope(notOpen?bare:user)
  const opText=instructions(bare).replace(/(?:不要|别|禁止|不)(?:提交|发送)|do not (?:submit|send)/giu,'')
  check(!forbidden.test(opText),'user_restricted')
  const named=user.slice(user.toLowerCase().indexOf(app.toLowerCase())+app.length)
  const describe=named.replace(quotes,' ')
  check(!/[「」“”"]/.test(describe),'ambiguous_target')
  const common={app,user,scope,notOpen}
  check(!/(?:只要|只需|仅需|仅限|只|仅)(?:搜索|查找|选中|展开|打开).*(?:播放|填入|填写|修改|改成|点击)/u.test(describe),'user_restricted')
  const window=/的「([^」]+)」(?:窗口|网页|页面)|window titled [“"]([^”"]+)[”"]/iu.exec(named)
  if(window){
    common.windowTitle=window[1]??window[2]
    check(safeName(common.windowTitle),'scope_required')
  }
  if(scope==='read'&&/(?:停止|取消操作|不要操作|禁止操作|不要执行|stop|cancel)/iu.test(describe))check(false,'user_restricted')
  if(scope==='read'||scope==='inspect')return {...common,kind:'inspect',readOnly:true}
  if(notOpen)check(scope==='normal'&&select.test(describe)&&!/(?:打开|双击|回车|输入|填写|改成|open|double.click|enter)/iu.test(describe.replace(noOpen,'')),'user_restricted')
  const by=/(?:搜索|查找|search for )\s*[「“"]([^「」“”"]{1,96})[」”"]\s*(?:的|by )\s*[「“"]([^「」“”"]{1,96})[」”"]\s*(?:并播放|and play(?: it)?)[。.!！]?$/iu.exec(user)
  const artist=by&&(/by /iu.test(by[0])?by[2]:by[1])
  const media=by?(/by /iu.test(by[0])?by[1]:by[2]):playbackTitle(user)
  if(media){
    check(scope==='normal'&&!notOpen&&safeName(media)&&(!artist||safeName(artist)),'user_restricted')
    return {...common,kind:'media',title:media,artist,launch:/打开|启动|\b(?:open|launch)\b/iu.test(user.slice(0,user.length-named.length-app.length))}
  }
  if(!notOpen&&scope==='normal'){
    // Prefer explicit state assignments over an ambiguous selection verb.
    try{
      const {goals}=parseUser(user)
      if(goals.some(g=>g.op==='choose'&&!/目录|列表|文件夹/u.test(g.label))&&!read.test(describe))
        return {...common,kind:'state'}
    }catch(e){if(!(e instanceof Fault))throw e}
  }
  if(select.test(describe)&&scope==='normal'&&(!/选择/u.test(describe)||/列表|目录|文件夹|详情|修改时间|选中/u.test(describe))&&!/(?:填|改成|设置|切换|开启|关闭|复制|输入|打开|双击|\b(?:fill|change|type|open|set)\b)/iu.test(describe.replace(noOpen,''))){
    const path=/(?:用|通过|在)搜索框|using (?:the )?search (?:box|field)/iu.test(describe)
    const match=read.exec(describe)
    const index=match?named.indexOf(match[0]):-1
    return {...common,kind:'selection',property:!!match,searchRequired:path,
      ...(index>0?{subject:named.slice(0,index),attribute:named.slice(index)}:{})}
  }
  // Split at the explicitly requested navigation boundary, never at a
  // keyword inside an assignment. Preserve the key on the far side.
  const nav=/(?:^|[，,；;。])\s*(?:然后|再|并|点击|进入|then |click )*\s*(下一步|详情|Next|Details)\s*[，,；;。]/iu.exec(instructions(named))
  if(nav&&read.test(describe)&&scope==='normal'){
    const at=user.indexOf(nav[0])
    check(at>0&&user.indexOf(nav[0],at+1)<0,'ambiguous_target')
    return {...common,kind:'detail',button:nav[1],prefix:user.slice(0,at),suffix:user.slice(at+nav[0].length)}
  }
  const implicit=/[，,；;。]\s*(?:然后|再|并)?(?:读取|查阅|查看|告诉我|显示)(?:详情页?|下一页)(?:里的|中的|的)?/u.exec(named)
  if(implicit&&scope==='normal')return {...common,kind:'detail',
    prefix:user.slice(0,user.length-named.length+implicit.index),suffix:named.slice(implicit.index+implicit[0].length)}
  return {...common,kind:'state'}
}
export function bindScope(task,frame){
  if(!['detail','state'].includes(task.kind))return task
  let goals
  try{goals=scopedGoals(task.prefix??task.user,task.app,frame.root,frame.nodes)}
  catch(e){
    if(!(e instanceof Fault)||e.message!=='scope_required'||task.kind==='detail'||task.scope==='draft')throw e
    return {...task,kind:'inspect',readOnly:true,unresolved:true}
  }
  check(goals.every(g=>safeName(g.label)&&g.op!=='copy'),'unsupported_goal')
  return {...task,goals}
}

export function literalMatch(task,name){
  if(!safeName(name))return false
  const body=(task.suffix??task.user.slice(task.user.toLowerCase().indexOf(task.app.toLowerCase())+task.app.length)).normalize('NFC')
  if(!mentions(body,name))return false
  if([...body.matchAll(quotes)].some(m=>operand(m)===name))return true
  const unquoted=body.replace(quotes,' ')
  // Prevent weak substring matches, e.g. "Manual" in "Manual2".
  const i=unquoted.indexOf(name)
  if(i<0)return false
  const before=unquoted.slice(0,i),after=unquoted.slice(i+name.length)
  if(/\p{Script=Han}$/u.test(before)&&/^\p{Script=Han}/u.test(name)&&
    !/(?:在|到|从|的|里|中|下|读取|查询|核对|显示|查看|选取|选中|选定|选择|高亮|告诉我|检查|进入|点击|更改|打开|开启|关闭|把|将|修改|填写|填入|选|为|成|叫|是)$/u.test(before))return false
  if(/^\p{Script=Han}/u.test(after)&&/\p{Script=Han}$/u.test(name)&&
    !/^(?:的|文件夹|列表|目录|里|中|下|并|然后|再|告诉我|设为|选|填|改为|改成|是否|是多少|是什么|那一项)/u.test(after))return false
  const latin=/[a-zA-Z0-9_]/u
  return !(latin.test(name[0])&&latin.test(unquoted[i-1]??'')||
    latin.test(name.at(-1))&&latin.test(unquoted[i+name.length]??''))
}

// Optional provider hint only. The tool still validates the actual branch
// entry at execution time. Never narrow a discussion or a tool reply.
export function executeHint(text){
  if(typeof text!=='string'||text.length>2048)return
  const name=/^(?:请|帮我|请帮我)?(?:在|用)\s*([\p{L}\p{N}._-]+?(?: [a-zA-Z0-9_.-]+)*?)(?=\s+(?:中|的|里|[\p{Script=Han}])|[中里，,]|的[^，。]*?(?:目录|列表|文件夹))/u.exec(text)?.[1]
    ??/^(?:please )?in ([a-zA-Z0-9_.-]+)(?=,| (?:select|pick|highlight) )/iu.exec(text)?.[1]
    ??/^(?:(?:请|帮我)?(?:打开|启动)|(?:please )?(?:open|launch) )\s*([\p{L}\p{N}._-]+?(?: [a-zA-Z0-9_.-]+)*?)\s*[,，]?\s*(?=(?:并)?(?:查找|搜索)|search (?:for |and play )|find )/iu.exec(text)?.[1]
  if(!name||name.length>80)return
  try{
    const task=taskScope(text,name)
    if(task.kind==='media'||task.kind==='detail'||task.kind==='selection'&&!task.searchRequired||
      task.kind==='state'&&!task.windowTitle&&parseUser(text).goals.some(g=>['equals','choose','ensure'].includes(g.op)))
      return {version:3,op:'execute',appHint:name,mode:'auto'}
  }catch(e){if(!(e instanceof Fault))throw e}
}
