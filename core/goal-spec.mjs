import {requireThat as check} from './policy.mjs'
import {draftOnly,instructions,userScope} from './user-scope.mjs'
import {knownBundle} from './application-names.mjs'

const quotes=new Map([['「','」'],['“','”'],['"','"']])
const invalid=()=>check(false,'scope_required')

// Recognize only an explicit, terminal inspection question. This can end
// tool use for a reply, never authorize an action or decide the answer.
export function editorReport(user,data){
  const p=data?.popupReadback,focus=data?.visualFocus
  if(!p?.closed||!p.focusMoved||!p.alignedAbove||!focus||data.partial||data.overlayBlocked||
    !focus.uniformBox&&!focus.line?.length||typeof user!=='string'||user.length>2048)return false
  return editorQuestion(user,p.label)
}

export function editorQuestion(user,label){
  if(typeof user!=='string'||user.length>2048)return false
  const parts=user.trim().split(/[，,。；;！？!?\n]+|\.\s+/u).map(s=>s.trim()).filter(Boolean)
  const checkAt=parts.findIndex(s=>/^(?:请|再|并|然后)?(?:核对|确认|检查|查看|verify\b|check\b|tell me\b)/iu.test(s))
  if(checkAt<1)return false
  const lead=parts.slice(0,checkAt).join(' '),question=parts[checkAt],tail=parts.slice(checkAt+1)
  const subjects=[...lead.matchAll(/[「“"]([^」”"]+)[」”"]/gu)]
  if(subjects.length!==1||subjects[0][1]!==label||!/(?:搜索|查找|search|find|look up)/iu.test(lead))return false
  if(!/(?:输入框|编辑区|编辑器|草稿|文本框|field|editor|draft|text ?box)/iu.test(question)||
     !/(?:是否|有没有|是不是|有无|if\b|whether\b)/iu.test(question)||
     /(?:然后|再|并|之后|否则|如果|等待|直到|修改|清空|填写|点击|发送|提交|删除|\b(?:then|and|else|wait|until|change|write|click|send|submit|delete)\b)/iu.test(question))return false
  const preserve=/^(?:(?:只读|只核对|核对后停止|保留(?:现有|原有|当前)?(?:草稿|内容|文本))|(?:不要|禁止|勿|不)(?:重复)?(?:输入|修改|编辑|清空|发送|提交|写入)|(?:preserve|keep) (?:the )?(?:existing |current )?(?:draft|text|content)(?: unchanged)?|(?:do not|don't) (?:edit|write|type(?: again)?|send|submit|change|clear)(?: anything)?|read.only)\.?$/iu
  return tail.length>0&&tail.every(s=>preserve.test(s))
}
const end=/^(?:核对后停止|核对后停下|检查无误就停|核对|完成后停止|verify(?: both values| all values)? and stop)$/iu

// Scan only the original utterance. Neither AX labels nor the planner's
// proposed values influence boundaries. Keep offsets in UTF-16 for JS slice.
function split(text,offset){
  const parts=[]
  let close,start=0
  function emit(i){
    const raw=text.slice(start,i),value=raw.trim()
    if(!value)invalid()
    const from=offset+start+raw.indexOf(value)
    parts.push({value,span:[from,from+value.length]})
    start=i+1
  }
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(close){
      if(c===close)close=undefined
      else if(quotes.has(c)||/[」”]/u.test(c))invalid()
    }else if(quotes.has(c))close=quotes.get(c)
    else if(/[」”]/u.test(c))invalid()
    else if(text.slice(i,i+5).toLowerCase()===' and '&&!/^ and stop$/i.test(text.slice(i))){
      emit(i);i+=4;start=i+1
    }
    else if(/[，,、；;。]/u.test(c)||c==='.'&&text[i+1]===' ')emit(i)
  }
  if(close)invalid()
  emit(text.length)
  return parts
}

export function literalValue(word,max=1024){
  const raw=word.trim(),close=quotes.get(raw[0])
  const value=close?raw.slice(1,-1):raw
  if(!value.trim()||Buffer.byteLength(value)>max||/[「」“”"\p{Cc}\p{Cf}\p{Cs}]/u.test(value))invalid()
  if(close){if(!raw.endsWith(close))invalid()}
  else if(/[\s，,、；;。:=：]|核对|停止|然后|再点|之后|并且|不要|别改|只读|提交|发送|删除|填成|改为|填入|\b(?:and|then|stop|verify|submit|don't)\b/iu.test(value))invalid()
  return value
}

function parseClause(raw){
  const toggle=/^(开启|勾选|关闭|取消勾选|打开|启用|check |uncheck |enable |disable |turn on |turn off )(.+)$/iu.exec(raw)
  if(toggle)return {op:'ensure',label:literalValue(toggle[2],96),value:!/^(关闭|取消勾选|disable|turn off|uncheck)/iu.test(toggle[1])}
  const enRadio=/^choose (.+?) in (.+)$/iu.exec(raw)
  const radio=/^(?:把|将)?(.+?)(?:选择|选中|选)(.+)$/u.exec(raw)??(enRadio&&[raw,enRadio[2],enRadio[1]])
  if(radio)return {op:'choose',label:literalValue(radio[1],96),value:literalValue(radio[2],96)}
  const wait=/^(?:等待|等到|wait for )(.+?)(?:出现)?$/iu.exec(raw)
  if(wait)return {op:'expect',label:literalValue(wait[1],96)}
  const copy=/^把(.+?)复制到(.+)$/u.exec(raw)
  if(copy)return {op:'copy',source:literalValue(copy[1],96),label:literalValue(copy[2],96)}
  const pair=/^(?:(?:把|将|填写|填入)\s*)?(.+?)\s*(填写为|填写|填成|填为|填入|设为|改为|改成|=|：|:)\s*(.+)$/u.exec(raw)
    ??/^(?:set\s+)?(.+?)\s+to\s+(.+)$/iu.exec(raw)
  if(!pair)invalid()
  const state=['改成','改为','设为'].includes(pair[2])&&pair.length===4
  return {op:state?'equals':'set',label:literalValue(pair[1],96),value:literalValue(pair.at(-1))}
}

export function parseUser(message){
  const scope=userScope(message)
  if(['read','inspect'].includes(scope)||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(message))invalid()
  const text=message.trim().replace(/[。.]$/u,'')
  const zh=/^(?:请帮我|帮我|请)?(?:在|给)\s*([^，,「」]{1,80}?)(?:\s*的「([^」]+)」(?:窗口|页面|网页))?\s*(?:中|里|上|，|,)/u.exec(text)
  const en=/^(?:please )?in (?:the )?([^,]{1,80}?)(?: window titled [“"]([^”"]+)[”"])?,/iu.exec(text)
  const match=zh??en
  if(!match)invalid()
  const app=match[1].trim(),title=match[2]
  const body=text.slice(match[0].length).replace(/^\s*[，,：:]?\s*/u,'')
  const parts=split(body,message.indexOf(text)+text.length-body.length)
  while(parts.length&&(end.test(parts.at(-1).value)||draftOnly.test(parts.at(-1).value)))parts.pop()
  const goals=[]
  for(const {value,span} of parts){
    const seq=/^(?:然后|再|接着|then )/iu.test(value)
    const clause=value.replace(/^(?:先|然后|再|接着|并|then |and )/iu,'')
    if(/不要|禁止|只读|不许|不要改|^(?:别|不|勿|never |do not )/iu.test(instructions(clause)))invalid()
    const goal=parseClause(clause)
    if(scope==='draft'&&goal.op==='equals')goal.op='set' // draft grants never authorize choices
    if(scope==='draft'&&!['set','copy'].includes(goal.op))invalid()
    if(goals.some(g=>g.label.normalize('NFC')===goal.label.normalize('NFC')))invalid()
    goals.push({...goal,id:'g'+(goals.length+1),span,after:seq?goals.map(g=>g.id):[]})
  }
  if(!app||!goals.length||goals.length>6)invalid()
  return {app,title,goals,forbid:['commit']}
}

export function scopedGoals(message,app,root,nodes=[]){
  const spec=parseUser(message)
  check([app,root.app,root.bundleId].includes(spec.app)||
    !!root.bundleId&&knownBundle(spec.app)===root.bundleId,'scope_required')
  check(!spec.title||spec.title===root.title,'scope_required')
  return spec.goals.map(g=>{
    if(g.op!=='equals')return g
    const matches=nodes.filter(n=>n.label===g.label&&
      ['TextField','TextArea','RadioGroup','Group','ComboBox','PopUpButton','CheckBox'].includes(n.role))
    check(matches.length<=1,'ambiguous_target')
    if(matches.length)check(matches[0].role!=='CheckBox','unsupported_goal')
    // A hidden target cannot be guessed from a verb. A later frame must
    // expose an exact group and option before any choice is permitted.
    return {...g,op:matches[0]?.role==='TextField'?'set':'choose',stateGoal:true}
  })
}

export function authorize(user,app,root,items,nodes){
  const goals=scopedGoals(user,app,root,nodes??items.map(i=>i.node).filter(Boolean))
  check(items.length===goals.length&&items.every((item,i)=>{
    const g=goals[i]
    return item.label===g.label&&(item.copy?g.op==='copy'&&item.copy.label===g.source:g.op==='set'&&item.value===g.value)
  }),'scope_required')
}
