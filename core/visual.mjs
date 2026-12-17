import {digest,identity} from './frame-id.mjs'
import {requireThat as check} from './policy.mjs'

const same=(a,b)=>digest(a)===digest(b)
const rect=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0
const overlaps=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h
const secure=/password|passcode|密码|验证码|one.time.code|private key|api[ _-]?key|[•●]{3}/iu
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

export function editorAllowed(frame){
  return frame.visual&&!frame.partial&&!frame.nodes.some(n=>n.can.includes('typeText')||
    n.can.includes('setText')||[n.label,n.value,...n.ocr.map(t=>t.text)].some(t=>secure.test(t)))
}
export function sameCaret(before,now){
  const a=before.caret,b=now.caret
  return !!(a&&b&&rect(a.box)&&same(a.box,b.box)&&a.phases?.length===2&&a.phases[0]!==a.phases[1]&&
    same(a.phases,b.phases)&&same(before.size,now.size)&&same(identity(before.root),identity(now.root)))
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

export function visualAction(frame,a){
  if(a.action==='visualType'){
    check(frame.visual&&frame.caret&&editorAllowed(frame)&&!frame.obstructed&&!frame.popup,'need_visual_focus')
    check(a.ref===undefined&&a.x===undefined&&a.y===undefined&&typeof a.text==='string'&&
      !!a.text.trim()&&a.text.length<=256&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(a.text),'invalid_text')
    return {action:'visualType',text:a.text}
  }
  if(a.action==='click'&&a.ref?.startsWith('@p')){
    check(frame.visual&&frame.popup?.rows.some(n=>n.ref===a.ref)&&a.x===undefined&&a.y===undefined&&
      (a.clickCount??1)===1&&(a.button??'left')==='left','invalid_popup')
    return {action:'click',ref:a.ref}
  }
}

// Require a newly visible, exact word on the original caret line. A match
// elsewhere (for example in the results panel) cannot verify an insertion.
export function visualReceipt(before,after,text){
  if(!before.caret||!same(identity(before.root),identity(after.root))||!same(before.size,after.size))return false
  const [x,y,,h]=before.caret.box
  const near=frame=>frame.nodes.flatMap(n=>n.ocr).filter(t=>rect(t.box)&&
    Math.abs(t.box[1]+t.box[3]/2-y-h/2)<=Math.max(6,h*.6)&&
    Math.abs(t.box[0]-x)<=Math.max(10,h*.65))
  const visible=near(after)
  return !near(before).some(t=>t.text===text)&&visible.length===1&&visible[0].text===text
}
