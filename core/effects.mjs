import {randomBytes,createHmac} from 'node:crypto'
import {requireThat as check} from './policy.mjs'
import {normal} from './observe.mjs'

// A session-local tombstone survives new frames, different input routes and
// turn resets. Never put the HMAC key, body, or object identity in a report.
const editor=n=>n.canSet||n.can?.includes('setText')||n.can?.includes('typeText')
export const business=/发送|提交|保存|支付|购买|确认|删除|授权|发布|send|submit|save|pay|buy|confirm|delete|allow|publish/iu
const trigger=a=>['click','press','drag','keypress'].includes(a.action)
const staticText=n=>['StaticText','Heading','text'].includes(n.role)
const content=n=>[n.label,n.value].filter(Boolean).map(normal)
const fields=f=>f.nodes.filter(n=>editor(n)&&n.visible!==false).map(n=>[n.identifier||n.label,n.value])
const subject=f=>f.nodes.filter(n=>n.selected||staticText(n)&&
  /收件|订单|对象|联系人|客户|recipient|order|account|customer/iu.test([n.identifier,...content(n)].join(' '))).map(content)
const controls=f=>f.nodes.filter(n=>n.canPress||n.can?.includes('press'))
const neutral=a=>a.action==='drag'||a.ref?.startsWith('@p')
const keypress=a=>a.action==='keypress'&&a.keys.map(k=>k.toLowerCase()).join('+')

function classify(frame,a){
  if(!trigger(a))return
  const keys=keypress(a)
  if(keys&&/^(?:tab|escape|left|right|up|down|(?:cmd|command|ctrl|control)\+[acfz])$/.test(keys))return
  const node=frame.nodes.find(n=>n.ref===a.ref)
  if(a.action==='drag')return 'drag'
  if(a.ref?.startsWith('@p'))return 'popup'
  // Only a uniquely named navigation control can avoid a window-wide commit
  // fence. An unclassified button next to Send is still conservative.
  const safe=node&&a.action==='press'&&/^(预览|preview)$/iu.test(node.label)&&
    !business.test(node.identifier??'')&&controls(frame).filter(n=>n.label===node.label).length===1
  const direct=!safe&&controls(frame).some(n=>business.test([n.label,n.identifier].join(' ')))
  const common=direct||business.test(node?.label??'')||keys&&/(return|enter|delete|\+s)$/.test(keys)
  // A press and a shortcut may be two ways to commit the same form. When
  // there is no reliable control identity use the more conservative scope.
  return common||!node||keys?'commit':normal(node.identifier||node.label||'commit')
}

export function createEffects(){
  const secret=randomBytes(32),records=new Map()
  const mac=x=>createHmac('sha256',secret).update(JSON.stringify(x)).digest('hex')
  function reserve(frame,action,transition){
    const category=transition?'state:'+mac([transition.op,transition.label,transition.value]):classify(frame,action)
    if(!category)return
    const {bundleId,windowId}=frame.root
    const base=[bundleId,windowId]
    const body=mac([base,subject(frame),category,fields(frame),
      category==='popup'?frame.popup?.rows.find(n=>n.ref===action.ref)?.text:undefined])
    // Unknown commits also lock alternate routes if the UI cleared the draft.
    const fence=mac([base,'uncertain'])
    check(!records.has(body)&&(neutral(action)||!records.has(fence)),'duplicate_effect')
    const row={state:'pending'}
    records.set(body,row)
    if(category==='commit')records.set(fence,row)
    return {
      cancelBeforeSend(){if(row.state==='pending'){records.delete(body);if(records.get(fence)===row)records.delete(fence)}},
      confirmOutput(){
        if(row.state!=='pending'||transition||category==='commit')return false
        row.state='confirmed'
        return true
      },
      confirmUI(){
        if(row.state!=='pending'||transition)return false
        row.state='confirmed'
        records.delete(body)
        if(records.get(fence)===row)records.delete(fence)
        return true
      },
      confirmTransition(){
        check(transition&&row.state==='pending','invalid_reservation')
        row.state='confirmed'
        records.delete(body)
        return true
      },
      settle(after,receipt){
        if(row.state!=='pending')return false
        const evidence=f=>f.nodes.filter(n=>staticText(n)&&!n.editableAncestor&&n.visible!==false&&content(n).includes(normal(receipt)))
        const fresh=!!(receipt&&after&&frame.id!==after.id&&after.root.bundleId===bundleId&&
          after.root.windowId===windowId&&!evidence(frame).length&&evidence(after).length===1)
        row.state=fresh?'confirmed':'unknown'
        if(fresh&&records.get(fence)===row)records.delete(fence)
        return fresh
      }
    }
  }
  return {reserve,stop(){for(const row of records.values())if(row.state==='pending')row.state='unknown'},
    clear(){records.clear();secret.fill(0)}}
}
