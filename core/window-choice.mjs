import {normal} from './observe.mjs'

// Compare complete titles or a document component, never arbitrary substrings.
// Keep punctuation in filenames. A value to type cannot select a window.
const current=/(?:当前|前台|最前面)(?:打开的|活动的|的)?(?:窗口|页面|文档|文件|标签页)|当前打开的(?=\s*[^\s]+\.\w+)|\b(?:current|frontmost|active|focused) (?:window|document|tab)\b/iu
const named=/(?:窗口标题(?:为|是)?|标题为|window (?:titled|named))\s*["“「]([^"”」]+)["”」]/giu
const excluded=/(?:不要|勿|别|禁止|排除|除了|而非|并非|不要在|\bexcept\b|\bnot\b|\bavoid\b)/iu
const split=/\s+(?:—|–|-|\||·)\s+/u
const word=/[\p{Script=Latin}\p{Number}_.-]/u
function mentioned(text,value){
  if(!value||value.length<2)return false
  const i=text.indexOf(value)
  if(i<0)return false
  const left=text[i-1]??'',right=text[i+value.length]??''
  if(word.test(value[0])&&word.test(left)||word.test(value.at(-1))&&word.test(right))return false
  // A free-standing term like “Search” might also be an action/control.
  return /[.]/u.test(value)||/(?:窗口|页面|文档|文件夹?|标签页|测试页|\bwindow|\bfile|\bdocument|\bfolder)\s*$/iu.test(text.slice(0,i))||
    /^\s*(?:窗口|页面|文档|文件夹?|标签页|测试页|\bwindow|\bfile|\bdocument|\bfolder)/iu.test(text.slice(i+value.length))
}

function locator(user){
  const lead=user.split(/[,，;；。\n]/u)[0]
  const scope=lead.split(/(?:输入|填入|填写|改成|改为|替换为|设置为|搜索|查找|\b(?:type|enter|search for|replace with|to)\s+)/iu)[0]
  return {text:normal(scope),names:[...scope.matchAll(named)].map(m=>normal(m[1]))}
}

export function explicitWindow(user){
  const {text,names}=locator(user)
  return !excluded.test(text)&&(names.length>0||current.test(text))
}

export function windowChoice(roots,user,front){
  if(!roots.length||!user||roots.some(w=>w.kind!=='window'))return
  const {text,names}=locator(user)
  if(excluded.test(text)||names.length>1)return
  const matches=roots.filter(w=>{
    const title=normal(w.title)
    if(names.length)return title===names[0]
    return [title,title.split(split)[0]].some(s=>s!==normal(w.app)&&mentioned(text,s))
  })
  const wantsCurrent=current.test(text)
  const focused=wantsCurrent?roots.filter(w=>w.focused&&front(w)):[]
  const active=focused.length===1&&focused[0].available?focused[0]:undefined
  if(matches.length===1){
    const w=matches[0]
    if(w.available&&(!wantsCurrent||w===active))return {root:w,via:wantsCurrent?'focus':'title'}
    return
  }
  if(!wantsCurrent||!active)return
  if(names.length&&!matches.length||matches.length&&!matches.includes(active))return
  // Never fall back to focus when an unrecognised filename is present.
  if(!matches.length&&/(?:[\w-]+\.[a-z0-9]{1,10}\b|["“「])/iu.test(text))return
  return {root:active,via:'focus'}
}
