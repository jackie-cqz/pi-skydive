import {digest,identity} from './frame-id.mjs'
import {requireThat as check} from './policy.mjs'

const same=(a,b)=>digest(a)===digest(b)
const rect=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0
const overlaps=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h
const secure=/password|passcode|密码|验证码|one.time.code|private key|api[ _-]?key|[•●]{3}/iu
// CG level 103 is used for small hover tips. For observations,
// discard one bounded tip belonging to the same process. Do not discard
// menus, multiple layers or a tip over the main-window hit-test point.
// Point preflight additionally checks the projected click neighbourhood.
export function observationLayers(rows,root,point){
  if(rows.length!==2)return rows
  const [tip,main]=rows
  if(main.id!==root.windowId||main.layer!==0||tip.layer!==103||!Number.isSafeInteger(tip.id)||
    tip.id<=0||tip.id===main.id||!rect(tip.box)||!rect(main.box)||!overlaps(tip.box,main.box))return rows
  const [x,y,w,h]=main.box,[,,a,b]=tip.box
  if(a>Math.min(280,w/4)||b>Math.min(48,h/8)||overlaps(tip.box,[x+w/2,y+h/2,1,1]))return rows
  if(point){
    const {size,input}=point
    const px=x+input.x*w/size[0],py=y+input.y*h/size[1]
    if(point.caret&&overlaps(tip.box,[x,py-point.caret[3]*h/size[1],w,2*point.caret[3]*h/size[1]]))return rows
    if(!Number.isFinite(px)||!Number.isFinite(py)||overlaps(tip.box,[px-8,py-8,16,16]))return rows
  }
  return [main]
}
export function layerScope(rows,root){
  const main=rows.at(-1)
  if(!main||main.id!==root.windowId||!rect(main.box))return
  const overlays=rows.slice(0,-1).filter(r=>rect(r.box)&&overlaps(r.box,main.box))
  // Only one raised, smaller, same-process surface may be associated with
  // the foreground window. Do not guess between overlapping panels.
  const [layer]=overlays
  if(!layer)return {main}
  const [, ,w,h]=layer.box
  if(overlays.length!==1||layer.layer<=main.layer||layer.layer>101||w<40||h<20||
     w*h>=main.box[2]*main.box[3]||!Number.isSafeInteger(layer.id)||layer.id<=0)return {main,blocked:true}
  return {main,layer}
}

export function editorAllowed(frame,line=[]){
  if(line.some(t=>secure.test(t.text)))return false
  return frame.visual&&!frame.partial&&!frame.popup?.rows?.some(t=>secure.test(t.text))&&!frame.nodes.some(n=>n.can.includes('typeText')||
    n.can.includes('setText')||[n.label,n.value,...n.ocr.map(t=>t.text)].some(t=>secure.test(t)))
}
// Project the whole caret, not only its centre. The worker also checks the
// actual window at the point immediately before sending any input.
export function exposedCaret(box,size,scope){
  if(!rect(box)||!rect(scope?.main?.box)||scope.blocked||!size?.every(n=>Number.isFinite(n)&&n>0))return
  const [x,y,w,h]=box,[width,height]=size,[a,b,c,d]=scope.main.box
  if(size.length!==2||x<0||y<0||x+w>width||y+h>height)return
  const screen=[a+x*c/width,b+y*d/height,w*c/width,h*d/height]
  if(scope.layer&&(!rect(scope.layer.box)||overlaps(screen,scope.layer.box)))return
  return [screen[0]+screen[2]/2,screen[1]+screen[3]/2]
}
export function usableCaret(frame){
  const p=frame.popup
  return !!frame.caret&&(!p||!!(frame.caret.exposed&&p.scope?.layer&&
    exposedCaret(frame.caret.box,frame.size,p.scope)))
}

// Only annotate an observed placeholder. A caret elsewhere in this
// window is not evidence of focus in the search control.
export function searchFocus(frame,controls){
  if(!frame.visual||frame.partial||frame.obstructed)return
  const labels=controls.flatMap(n=>n.ocr??[]).filter(t=>rect(t.box)&&
    /^(?:search|find|filter|搜索|查找|筛选)(?:…|\.\.\.)?$/iu.test(t.text.trim()))
  if(labels.length!==1)return
  const [{box,ref}]=labels
  if(!usableCaret(frame))return {box,ref,position:'unknown'}
  const [x,y,,h]=frame.caret.box,[a,b,w,d]=box
  const onLine=Math.abs(y+h/2-b-d/2)<=Math.max(h,d)/2
  return {box,ref,position:onLine&&x>=a-h&&x<=a+w+h?'near':'elsewhere'}
}
export function sameCaret(before,now){
  const a=before.caret,b=now.caret
  return !!(usableCaret(before)&&usableCaret(now)&&same(before.popup?.scope??null,now.popup?.scope??null)&&
    before.popup?.hash===now.popup?.hash&&rect(a.box)&&same(a.box,b.box)&&a.phases?.length===2&&a.phases[0]!==a.phases[1]&&
    same(a.phases,b.phases)&&same(before.size,now.size)&&same(identity(before.root),identity(now.root)))
}

// Merge repeat observations of one glyph run without collapsing distinct
// controls with the same label or treating a substring as a new target.
export function mergeWords(existing,words){
  if(!words.length)return []
  // Only overlapping rows can describe the same text. Clamp the outer
  // bands so even unusually large or off-screen boxes have bounded cost.
  const rows=[],added=[]
  const band=y=>Math.max(0,Math.min(64,Math.floor(y/32)))
  function remember(word){
    const [,y,,h]=word.box
    for(let i=band(y),end=band(y+h);i<=end;i++)(rows[i]??=[]).push(word)
  }
  for(const word of existing)if(rect(word.box))remember(word)
  next:
  for(const word of words){
    if(!rect(word.box)||!word.text?.trim())continue
    const [x,y,w,h]=word.box
    const start=band(y)
    for(let i=start,end=band(y+h);i<=end;i++){
      for(const n of rows[i]??[]){
        const [a,b,c,d]=n.box
        // Compare tall boxes just once, in their first shared band.
        if((i>start&&band(b)<i)||!overlaps(word.box,n.box))continue
        const overlap=(Math.min(x+w,a+c)-Math.max(x,a))*(Math.min(y+h,b+d)-Math.max(y,b))
        if(overlap<.55*Math.min(w*h,c*d))continue
        if(n.text===word.text||n.text.includes(word.text))continue next
      }
    }
    added.push(word)
    remember(word)
  }
  return added
}

export function popupRows(words,[width,height]){
  return words.filter(({text,box})=>typeof text==='string'&&text.trim()&&text.length<=256&&
    rect(box)&&box[0]>=0&&box[1]>=0&&box[0]+box[2]<=width+1&&box[1]+box[3]<=height+1)
    .slice(0,60).map(({text,box},i)=>({ref:'@p'+(i+1),text:text.replace(/[\p{Cc}\p{Cf}]/gu,' '),box}))
}
export function popupTarget(previous,current,ref){
  const a=previous?.popup,b=current?.popup
  const item=a?.rows.find(n=>n.ref===ref)
  if(!item||!b||!same(a.scope,b.scope)||!same(a.size,b.size)||a.hash!==b.hash)return
  const unique=p=>p.rows.filter(n=>n.text===item.text)
  const [target]=unique(b)
  if(unique(a).length!==1||unique(b).length!==1||!same(item.box,target.box))return
  return target
}

// A fresh echo at the original verified search caret is evidence for
// selecting one row, never evidence of a currently writable insertion point.
export function exactEcho(frame,origin,text){
  if(!origin||!text||!frame.popup?.scope?.layer||frame.partial||frame.obstructed||
    !exposedCaret(origin,frame.size,frame.popup.scope)||!editorAllowed(frame))return
  const [x,y,,h]=origin
  const near=frame.nodes.flatMap(n=>n.ocr).filter(t=>rect(t.box)&&
    Math.abs(t.box[1]+t.box[3]/2-y-h/2)<=Math.max(6,h*.6)&&Math.abs(t.box[0]-x)<=Math.max(10,h*.65))
  if(near.length!==1||near[0].text!==text||!exposedCaret(near[0].box,frame.size,frame.popup.scope))return
  const rows=frame.popup.rows.filter(r=>r.text===text)
  if(rows.length===1)return {origin,text,ref:rows[0].ref}
}

export function queryMatch(frame){
  if(frame.queryEcho){
    const {origin,text}=frame.queryEcho
    return exactEcho(frame,origin,text)?.ref
  }
  if(!frame.popup||frame.obstructed||frame.partial||!usableCaret(frame))return
  const hits=frame.popup.rows.filter(r=>atCaret(frame,r.text))
  if(hits.length===1)return hits[0].ref
}

// Evidence for the planner, never an authorization or a submission receipt.
// A label can already have been visible before the click, e.g. in a sidebar.
export function popupReadback(previous,frame,data,ref){
  if(!previous?.visual||!frame.visual||frame.popup||frame.obstructed||frame.partial||
    !data.visualFocus||!same(previous.identity,identity(frame.root))||!same(previous.frame.size,frame.size))return
  let label,sourceBox
  if(ref){
    const before=previous.frame
    const row=before.popup?.rows.find(r=>r.ref===ref)
    if(!row||queryMatch(before)!==ref)return
    sourceBox=before.queryEcho?.origin??before.caret.box
    const [,y,,h]=sourceBox,[,nextY,,height]=frame.caret.box
    if(nextY<y+h&&y<nextY+height)return
    label=row.text
  }else{
    if(!data.sameWindowPixels||!previous.popupReadback||
      !same(previous.frame.caret.box,frame.caret.box))return
    label=previous.popupReadback.label
    sourceBox=previous.popupReadback.sourceBox
  }
  const matches=data.controls.flatMap(n=>n.ocr??[]).filter(t=>t.text===label&&rect(t.box)&&
    frame.nodes.some(n=>n.ocr.some(w=>w.text===label&&same(w.box,t.box)))).map(t=>t.box)
  if(!matches.length)return
  const [x,y,w]=frame.caret.box
  const above=matches.filter(([left,top,width,height])=>top+height<=y&&x<left+width&&x+w>left)
  return {label,matches,sourceBox,focusMoved:true,closed:true,observations:ref?1:previous.popupReadback.observations+1,
    ...(above.length===1?{alignedAbove:above[0]}:{})}
}

// This is a request to recheck a destination, never permission to dispatch
// a click. Require a separate result column below the original query and
// exactly one matching caption above the destination editor.
export function destinationPoint(ticket,action){
  const proof=ticket?.popupReadback
  if(!proof?.alignedAbove||!proof.sourceBox||proof.matches.length!==2||
    action?.action!=='click'||(action.button??'left')!=='left'||(action.clickCount??1)!==1)return false
  const point=action.ref?ticket.words?.get(action.ref)?.center:action
  if(!Number.isFinite(point?.x)||!Number.isFinite(point?.y))return false
  const [x,y,w,h]=proof.sourceBox
  const [left,,width]=proof.alignedAbove
  const alt=proof.matches.find(b=>!same(b,proof.alignedAbove))
  if(!alt)return false
  const [a,b,c,d]=alt
  if(b<y+h||a>=x+w||a+c<=x||a+c>left&&a<left+width)return false
  const inside=([i,j,s,t])=>point.x>=i&&point.x<i+s&&point.y>=j&&point.y<j+t
  if(!action.ref&&inside(alt))return true
  // Returning to the same search field after the verified selection
  // should not restart that query. Other search fields are unrelated.
  const field=ticket.searchFocus
  if(!field?.ref||field.position!=='elsewhere'||!inside(field.box))return false
  const [u,v,l,k]=field.box
  return x>=u-h&&x<=u+l+h&&y<v+k&&v<y+h
}

export function recheckDestination(ticket,current,action){
  if(!destinationPoint(ticket,action)||!current.visualHash||
    ![ticket.visualHash,ticket.alternateHash].includes(current.visualHash)||
    !sameCaret(ticket.frame,current.frame)||current.frame.partial||current.frame.obstructed)return false
  const matches=f=>f.nodes.flatMap(n=>n.ocr).filter(t=>t.text===ticket.popupReadback.label).map(t=>t.box)
  return [ticket.frame,current.frame].every(f=>same(matches(f),ticket.popupReadback.matches))
}

// Distinguish an already-filled search control from an arbitrary editor.
// The lens and empty trailing strip were observed in both real blink phases.
// Require the local crop and full-window OCR to agree on the entire run.
export function existingSearch(frame,text){
  const c=frame.caret
  if(!text||!Number.isInteger(c?.lensStart)||c.origin||c.searchStart||!usableCaret(frame)||
    frame.popup||frame.obstructed||!editorAllowed(frame,c.line)||!atCaret(frame,text))return false
  const [end,y,,h]=c.box,x=c.lensStart
  if(x<0||end<=x||end-x>64||y+h>frame.size[1]/5||c.phases?.length!==2||c.phases[0]===c.phases[1])return false
  const exact=words=>{
    const row=words.filter(t=>rect(t.box)&&overlaps(t.box,[x,y,end-x,h]))
    if(row.length!==1||row[0].text!==text)return false
    const [a,b,w,d]=row[0].box
    return Math.abs(a-x)<=4&&Math.abs(a+w-end)<=4&&Math.abs(b+d/2-y-h/2)<=4
  }
  return exact(c.line??[])&&exact(frame.nodes.flatMap(n=>n.ocr))
}

// A general editor is never a search box solely because text matches.
// Require the whole visible query ending at the live caret, together with
// separate aligned search suggestions or an explicitly labelled search list.
export function searchSuggestions(frame,query){
  if(!query||!usableCaret(frame)||frame.popup||frame.obstructed||!editorAllowed(frame)||
    !atCaret(frame,query))return false
  if(existingSearch(frame,query))return true
  const [end,y,,height]=frame.caret.box
  const words=frame.nodes.flatMap(n=>n.ocr).filter(t=>rect(t.box))
  const hits=words.filter(t=>t.text===query&&Math.abs(t.box[0]+t.box[2]-end)<height*.4&&
    Math.abs(t.box[1]+t.box[3]/2-y-height/2)<height*.45)
  if(hits.length!==1||y>frame.size[1]*.25)return false
  const x=hits[0].box[0]
  // Produced only by the worker that typed into a proven search field.
  // The full original query, start position and live end caret must agree.
  const origin=frame.caret.origin
  if(frame.searchEcho===query&&origin&&Math.abs(origin[0]-x)<=height*.35&&
    Math.abs(origin[1]-y)<=3&&Math.abs(origin[3]-height)<=3)return true
  const below=words.filter(t=>t.box[1]>y+height&&t.box[1]<y+height*20&&Math.abs(t.box[0]-x)<height*5)
  const labels=below.filter(t=>/^(?:搜索建议|搜索历史|建议搜索|search suggestions|recent searches)$/iu.test(t.text))
  const suggestions=below.filter(t=>/^[Q🔍🔎]/u.test(t.text)&&t.text.slice(1).trimStart().startsWith(query))
  return suggestions.some(a=>labels.length||suggestions.some(b=>a.text!==b.text&&
    Math.abs(a.box[0]-b.box[0])<height&&Math.abs(a.box[1]-b.box[1])>height))
}

export function visualAction(frame,a){
  if(a.action==='visualType'){
    check(usableCaret(frame)&&editorAllowed(frame)&&!frame.obstructed,'need_visual_focus')
    check(a.ref===undefined&&a.x===undefined&&a.y===undefined&&typeof a.text==='string'&&
      !!a.text.trim()&&a.text.length<=256&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(a.text),'invalid_text')
    check(!atCaret(frame,a.text),'already_typed')
    return {action:'visualType',text:a.text}
  }
  if(a.action==='click'&&a.ref?.startsWith('@p')){
    check(frame.visual&&frame.popup?.rows.some(n=>n.ref===a.ref)&&a.x===undefined&&a.y===undefined&&
      (a.clickCount??1)===1&&(a.button??'left')==='left','invalid_popup')
    return {action:'click',ref:a.ref}
  }
}

// Avoid appending a second copy when the task opens an existing draft.
export function atCaret(frame,text){
  if(!frame.caret)return false
  const [x,y,,h]=frame.caret.box
  return [...(frame.caret.line??[]),...frame.nodes.flatMap(n=>n.ocr)].some(t=>
    t.text===text&&rect(t.box)&&t.box[0]<x&&Math.abs(t.box[0]+t.box[2]-x)<=Math.max(5,h*.35)&&
    Math.abs(t.box[1]+t.box[3]/2-y-h/2)<=h*.45)
}

// Require a newly visible, exact word on the original caret line. A match
// elsewhere (for example in the results panel) cannot verify an insertion.
export function visualReceipt(before,after,text){
  if(!before.caret||after.obstructed||after.partial||!same(identity(before.root),identity(after.root))||!same(before.size,after.size))return false
  const [x,y,,h]=before.caret.box
  const near=words=>words.filter(t=>rect(t.box)&&
    Math.abs(t.box[1]+t.box[3]/2-y-h/2)<=Math.max(6,h*.6)&&
    Math.abs(t.box[0]-x)<=Math.max(10,h*.65))
  const whole=frame=>near(frame.nodes.flatMap(n=>n.ocr))
  if([...whole(before),...near(before.caret.line??[])].some(t=>t.text===text))return false
  const visible=whole(after)
  if(visible.length===1&&visible[0].text===text)return true
  // Local recovery needs an exact reading AND independent motion and
  // pixel evidence. Never infer text from a cursor displacement alone.
  const caret=after.caret
  if(!usableCaret(after)||!same(caret.origin??null,before.caret.box)||caret.oldPhases?.length!==2||
    caret.oldPhases.some(p=>!p||before.caret.phases.includes(p)))return false
  const [end,top,,height]=caret.box
  if(Math.abs(top-y)>3||Math.abs(height-h)>3||end<=x||end-x>h*1.65*Array.from(text).length)return false
  const local=near(caret.line??[])
  if(local.length!==1||local[0].text!==text)return false
  const [left,,width]=local[0].box
  return Math.abs(left+width-end)<=Math.max(5,h*.4)&&
    !visible.some(t=>t.text!==text&&t.text.includes(text))
}
