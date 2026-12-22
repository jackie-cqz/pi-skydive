import {queryMatch,searchFocus} from './visual.mjs'

// A restriction can only narrow the normal grant. Never use a tool's goal,
// a screen label or the planner's paraphrase as the user's instructions.
export const draftOnly=/^(?:(?:不要|禁止|别|勿|不)(?:提交|发送)|(?:do not|don['’]t) (?:submit|send)|停在草稿)$/iu
const readOnly=/只读|(?:仅限?|只)(?:查?看|浏览|观察|列出|预览|检查|核对)|预览计划|\b(?:read[ -]?only|(?:preview|observe|view|inspect) only|only (?:preview|observe|view|inspect|list))\b/iu
const denial=/不要|禁止|不许|不允许|不准|不可|不能|勿|(?<![组类级区分性])别(?:再|去|帮|给|把|在|点|搜|查|输|填|改|写|打|选|提|发|执|动|操|展|按|用|滚|切|做)|不(?:用|必|需要?)?(?:再|去|进行|帮我)?(?:搜|查找|操作|执行|点|输入|填|改|写|打开|选|提交|发送|展开|按|滚动|切换)|\b(?:never|don['’]t|do\s+not|without (?:writing|changing|searching|clicking)|no (?:writes?|changes?|actions?|search))\b/iu
const stop=/停止|停下|先停|暂停|取消(?:操作|任务|执行)|^(?:请|先)?取消$|不用了|\b(?:stop|cancel)\b/iu
const afterVerify=/(?:核对后停止|核对后停下|完成后停止|verify(?: both values| all values)? and stop)$/iu
const inspectOnly=/^(?:禁止|不要|勿|不)(?:编辑|修改|写入|清空)$|^(?:do not|don['’]t) (?:edit|change|write|clear)$/iu
export const searchPhrase=/(?:搜索|查找|search for |search )[「“"]([^」”"]{1,96})[」”"]/iu

// A compound request may explicitly authorize one search while forbidding
// changes to the destination. Parse only the original clauses. No app,
// query or selection can be supplied by tool arguments or by the UI.
export function lookupInspection(user){
  if(typeof user!=='string'||user.length>2048||/[\p{Cc}\p{Cf}]/u.test(user))return
  const parts=user.split(/[，,。；;！？!?]|\.(?:\s|$)/u).map(s=>s.trim()).filter(Boolean)
  const [launch,search,select,inspect,...tail]=parts
  if(!tail.length||!tail.some(s=>draftOnly.test(s))||
    !tail.every(s=>draftOnly.test(s)||/^(?:保留(?:现有|当前|原有)?(?:草稿|内容|文本)|(?:不要|禁止|勿)重复输入|(?:keep|preserve) (?:the )?(?:existing |current )?(?:draft|text|content)|do not type again)$/iu.test(s)))return
  const app=/^(?:请|帮我)?(?:打开|启动|open |launch )\s*([\p{L}\p{N} ._-]{1,80})$/iu.exec(launch)?.[1]
  const match=/^(?:用搜索框|在搜索框(?:中|里)?)?(?:搜索|查找|search(?: for)? |find )\s*(?:联系人|文档|文件|项目|条目|记录|会话|contact |document |file |item )?\s*(?:“([^“”「」"]+)”|「([^“”「」"]+)」|"([^“”「」"]+)")$/iu.exec(search)
  const query=match?.slice(1).find(Boolean)
  if(!app||!query||query.trim()!==query||query.length>96||
    /密码|验证码|发送|提交|删除|支付|购买|授权|登录|保存|发布|password|token|secret|send|submit|delete|pay|login|publish|buy|save/iu.test(query))return
  if(!/^(?:从搜索结果(?:中|里)?(?:进入|打开|选择)(?:这个|该|对应的?)?(?:聊天|会话|结果|条目|文件|文档|记录|项目|页面|窗口)?|(?:open|select) (?:it|the (?:item|match|result)) from (?:the )?search results)$/iu.test(select))return
  if(!/^(?:核对|确认|检查|查看|verify |check ).*(?:是否|有没有|有无|whether |if )/iu.test(inspect))return
  const controls=[launch,select,inspect].join(' ').normalize('NFKC').replace(/\s+(?=\p{Script=Han})/gu,'')
  if(readOnly.test(controls)||denial.test(controls)||stop.test(controls))return
  return {app,query}
}

// Quoted operands are data. Keep unbalanced or nested quotes visible to
// the deny rules. Preserve the original text for exact goal parsing.
export function instructions(text){
  return text.replace(/(填成|填为|填写为?|填入|改为|改成|设为|输入|搜索|查找|[:=]|\bto|\btype|\bsearch(?: for)?)\s*(?:「[^「」“”"]*」|“[^「」“”"]*”|"[^「」“”"]*")/giu,'$1…')
}

export function userScope(user,{native=false}={}){
  if(typeof user!=='string'||!user.trim()||user.length>4096)return 'read'
  if(lookupInspection(user))return 'inspect'
  const clauses=instructions(user.normalize('NFKC')).replace(/[\p{Cf}]/gu,'')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu,'')
    .replace(/\bdo\s+not\b/giu,'do not')
    .split(/[,，。；;！？!?\n]+|\.(?:\s|$)/u).map(s=>s.trim()).filter(Boolean)
  if(!clauses.length)return 'read'
  let kind='normal'
  for(const clause of clauses){
    if(draftOnly.test(clause)){
      if(kind==='inspect')return 'read'
      kind='draft'
      continue
    }
    if(inspectOnly.test(clause)&&searchPhrase.test(user)){
      if(kind==='draft')return 'read'
      kind='inspect'
      continue
    }
    // A terminal postcondition is different from an immediate stop.
    // Pause with an object is not an unconditional request to stop Pi.
    // Keep standalone cancellations and control of the agent local.
    const pauseAgent=/暂停(?:一下)?(?:当前|这个|本次)?(?:任务|操作|自动化|执行|控制)|(?:任务|操作|自动化|执行|控制).*暂停|^(?:请|先)*暂停(?:吧|一下|一下吧)?$/u
    const directive=native&&!pauseAgent.test(clause)&&!(clauses.length===1&&/^(?:请)?(?:先)?帮我(?:先)?暂停(?:一下)?吧?$/u.test(clause))
      ?clause.replace(/暂停/gu,''):clause
    if(readOnly.test(clause)||denial.test(clause)||stop.test(directive.replace(afterVerify,'')))return 'read'
  }
  return kind
}

// An explicit search followed by a no-edit inspection may focus the one
// search placeholder and select its exact result, never click elsewhere.
export function inspectionAction(frame,action,user,focusBox){
  const lookup=lookupInspection(user)
  const query=lookup?.query??searchPhrase.exec(user)?.[1]
  if(lookup&&action.action==='visualType'){
    const field=searchFocus(frame,frame.nodes)
    if(!focusBox||field?.position!=='near'||action.text!==query)return false
    // The caret can become part of the OCR bounding box on focus.
    // Compare the text centres and require substantial overlap in both axes.
    const [x,y,w,h]=field.box,[a,b,c,d]=focusBox
    if(Math.abs(x+w/2-a-c/2)>3||Math.abs(y+h/2-b-d/2)>3||
      Math.min(x+w,a+c)-Math.max(x,a)<.75*Math.max(w,c)||
      Math.min(y+h,b+d)-Math.max(y,b)<.75*Math.max(h,d))return false
    // A blinking caret alone does not distinguish an editor from search.
    return placeholderLine(frame,field.box)
  }
  if(!query||action.action!=='click'||(action.button??'left')!=='left'||(action.clickCount??1)!==1)return false
  if(frame.popup)return !!action.ref&&action.ref===queryMatch(frame)&&
    frame.popup.rows.some(r=>r.ref===action.ref&&r.text===query)
  const box=searchFocus(frame,frame.nodes)?.box
  if(!box||action.ref)return false
  const [x,y,w,h]=box
  return action.x>=x&&action.x<x+w&&action.y>=y&&action.y<y+h
}

export function placeholderLine(frame,[x,y,,h]){
  const line=frame.caret.line
  return line?.length===1&&line[0].box&&Math.abs(line[0].box[0]-x)<=h&&
    Math.abs(line[0].box[1]-y)<=h/2&&
    /^(?:search|find|filter|搜索|查找|筛选)(?:…|\.\.\.)?$/iu.test(line[0].text.trim())
}
