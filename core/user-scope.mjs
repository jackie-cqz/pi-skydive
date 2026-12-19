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

// Quoted operands are data. Keep unbalanced or nested quotes visible to
// the deny rules. Preserve the original text for exact goal parsing.
export function instructions(text){
  return text.replace(/(填成|填为|填写为?|填入|改为|改成|设为|输入|搜索|查找|[:=]|\bto|\btype|\bsearch(?: for)?)\s*(?:「[^「」“”"]*」|“[^「」“”"]*”|"[^「」“”"]*")/giu,'$1…')
}

export function userScope(user){
  if(typeof user!=='string'||!user.trim()||user.length>4096)return 'read'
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
    if(readOnly.test(clause)||denial.test(clause)||stop.test(clause.replace(afterVerify,'')))return 'read'
  }
  return kind
}

// An explicit search followed by a no-edit inspection may focus the one
// search placeholder and select its exact result, never click elsewhere.
export function inspectionAction(frame,action,user){
  const query=searchPhrase.exec(user)?.[1]
  if(!query||action.action!=='click'||(action.button??'left')!=='left'||(action.clickCount??1)!==1)return false
  if(frame.popup)return !!action.ref&&action.ref===queryMatch(frame)&&
    frame.popup.rows.some(r=>r.ref===action.ref&&r.text===query)
  const box=searchFocus(frame,frame.nodes)?.box
  if(!box||action.ref)return false
  const [x,y,w,h]=box
  return action.x>=x&&action.x<x+w&&action.y>=y&&action.y<y+h
}
