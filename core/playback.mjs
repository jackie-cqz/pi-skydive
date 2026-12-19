// Read-only completion proof for an explicit final playback goal. Never
// choose a track or change playback based on a parsed title.
export function playbackTitle(user){
  if(typeof user!=='string'||user.length>1024)return
  const m=/(?:搜索|查找|\bsearch(?: for)? |\bfind )\s*(?:[「“"]([^「」“”"\n]{1,96})[」”"]|([^，。！？,;；「」“”"\n]{1,96}?))\s*[,，]?\s*(?:并播放|然后播放|再播放|and play(?: it)?)\s*[。！.!]?\s*$/iu.exec(user)
  const title=(m?.[1]??m?.[2])?.trim()
  if(title&&!/[\p{Cc}\p{Cf}]/u.test(title))return title
}

export function hasResults(frame,title){
  if(!title||!frame.visual||frame.partial||frame.obstructed||frame.popup)return false
  const h=frame.size[1],hits=frame.nodes.flatMap(n=>n.ocr).filter(t=>t.box&&t.text===title)
  return hits.some(t=>t.box[1]<h*.23)&&hits.some(t=>t.box[1]>h*.23&&t.box[1]<h-100)
}

export function playbackProof(frame,title){
  const samples=frame.footer
  if(!hasResults(frame,title)||samples?.length!==2)return
  const [a,b]=samples
  const lines=s=>s.words.filter(t=>t.text===title&&t.box?.[1]>=frame.size[1]-100)
  const left=lines(a),right=lines(b)
  if(left.length!==1||right.length!==1||left[0].box.some((n,i)=>Math.abs(n-right[0].box[i])>3))return
  const bars=(s,y)=>s.bars.filter(([top,height,end])=>top+height<=y&&y-top<=80&&
    height>=2&&height<=8&&end>=3&&end<frame.size[0])
  const before=bars(a,left[0].box[1]),after=bars(b,right[0].box[1])
  if(before.length!==1||after.length!==1)return
  const [[y,h,start]]=before,[[next,height,end]]=after
  if(next!==y||height!==h||end-start<2||end-start>frame.size[0]*.04)return
  return {start,end,width:frame.size[0]}
}
