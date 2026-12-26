// Parse both orders of a single search + play request. Brackets are
// syntax only in matched pairs. Never substitute a title from the screen.
const name=String.raw`(?:《([^《》「」“”"\n]{1,96})》|「([^《》「」“”"\n]{1,96})」|“([^《》「」“”"\n]{1,96})”|"([^《》「」“”"\n]{1,96})"|([^，。！？,;；《》「」“”"\n]{1,96}?))`
const orders=[
  new RegExp(String.raw`(?:搜索|查找|\bsearch(?: for)? |\bfind )\s*${name}\s*[,，]?\s*(?:并播放|然后播放|再播放|and play(?: it)?)\s*[。！.!]?\s*$`,'iu'),
  new RegExp(String.raw`(?:(?:搜索|查找)\s*(?:并|并且|然后|再)播放|\b(?:search(?: for)?|find) and play )\s*${name}\s*[。！.!]?\s*$`,'iu')
]
export function playbackTitle(user){
  if(typeof user!=='string'||user.length>1024||/[\p{Cc}\p{Cf}]/u.test(user))return
  for(const order of orders){
    const m=order.exec(user)
    if(!m)continue
    const title=m.slice(1).find(Boolean)?.trim()
    if(title&&!/(?:不要|禁止|别|勿|不用|不必|无需|不能|不许|不准|不|只|仅)\s*$/u.test(user.slice(0,m.index)))return title
  }
}

export function hasResults(frame,title){
  if(!title||!frame.visual||frame.partial||frame.obstructed||frame.popup)return false
  // A history chip and a recommendation can both repeat the title while
  // the input is empty. Require a toolbar match and a separate result.
  if(frame.caret?.searchStart||frame.searchEcho)return false
  const h=frame.size[1],hits=frame.nodes.flatMap(n=>n.ocr).filter(t=>t.box&&t.text===title)
  const rows=hits.filter(t=>t.box[1]>h*.23&&t.box[1]<h-100)
  if(!rows.length)return false
  // A blinking insertion point can hide part of the toolbar title. Only
  // after a verified search may a distinct, larger result heading replace it.
  return hits.some(t=>t.box[1]<Math.min(96,h*.12))||!!(frame.submittedQuery===title&&
    hits.some(t=>t.box[1]<h*.23&&rows.some(r=>t.box[3]>=r.box[3]*1.25)))
}

function track(frame,title,artist){
  const samples=frame.footer
  if(!hasResults(frame,title)||samples?.length!==2)return
  const [a,b]=samples
  const matches=text=>{
    const [left,right]=samples.map(s=>s.words.filter(t=>t.text===text&&t.box?.[1]>=frame.size[1]-100))
    if(left.length===1&&right.length===1&&left[0].box.every((n,i)=>Math.abs(n-right[0].box[i])<=3))
      return [left[0].box,right[0].box]
  }
  const titles=matches(title)
  if(!titles||artist&&!matches(artist))return
  const bars=(s,y)=>s.bars.filter(([top,height,end])=>top+height<=y&&y-top<=80&&
    height>=2&&height<=8&&end>=3&&end<frame.size[0])
  const before=bars(a,titles[0][1]),after=bars(b,titles[1][1])
  if(before.length!==1||after.length!==1)return
  const [[y,h,start]]=before,[[next,height,end]]=after
  if(next===y&&height===h)return {start,end,width:frame.size[0]}
}
export function playbackProof(frame,title,artist){
  const bar=track(frame,title,artist)
  if(bar&&!frame.footer.some(s=>s.play)&&bar.end-bar.start>=2&&bar.end-bar.start<=bar.width*.04)return bar
}

// A stopped bar alone could mean buffering. Require a stable play glyph
// in both samples, and rebind this same target again before dispatch.
export function resumeBox(frame,title,artist){
  const bar=track(frame,title,artist)
  if(!bar||bar.start!==bar.end||frame.footer.some(s=>s.pause))return
  const [a,b]=frame.footer.map(s=>s.play)
  if(!Array.isArray(a)||a.length!==4||!a.every(Number.isSafeInteger)||!a.every((n,i)=>n===b?.[i]))return
  const [x,y,w,h]=a
  if(w>=8&&h>=10&&w<=36&&h<=40&&x>bar.width*.25&&x+w<bar.width*.75&&
    y>=frame.size[1]-100&&y+h<=frame.size[1])return a
}

// One pixel can be antialiasing. A third independent capture can extend
// the interval, never discard a jump, reversal, title or glyph conflict.
export function slowProgress(first,middle,width){
  if(!first||!middle||!first.pause||!middle.pause||first.play||middle.play||
    first.bars.length!==1||middle.bars.length!==1||
    !first.pause.every((v,i)=>v===middle.pause[i]))return false
  const [y,h,x]=first.bars[0],[top,height,end]=middle.bars[0]
  return top===y&&height===h&&x>=3&&end<width&&end>=x&&end-x<2
}

export function extendProgress(first,middle,last,width){
  if(!slowProgress(first,middle,width)||!last?.pause||last.play||last.bars.length!==1||
    !first.pause.every((v,i)=>v===last.pause[i]))return
  const [y,h,x]=middle.bars[0],[top,height,end]=last.bars[0]
  if(y!==top||h!==height||end<x||end>=width||end-first.bars[0][2]>width*.04)return
  // Each text fact used by the verifier must also appear in the middle.
  const words=last.words.filter(t=>t.box&&middle.words.some(m=>m.text===t.text&&
    m.box&&m.box.every((v,i)=>Math.abs(v-t.box[i])<=3)))
  return {...last,words}
}
