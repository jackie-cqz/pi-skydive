import {requireThat as check} from './policy.mjs'

const fields={
  navigate:['choice'],press:['ref'],keypress:['ref','keys'],
  setText:['ref','text'],typeText:['ref','text'],visualType:['text'],
  click:['ref','x','y','button','clickCount'],scroll:['ref','x','y','scrollX','scrollY'],
  moveMouse:['x','y'],drag:['path']
}

const operands=new Set(Object.values(fields).flat())

// A window-wide Find command is independent of selection. Never infer a
// recipient for text, edits, submit keys or arbitrary global shortcuts.
export function findShortcut(keys){
  if(!Array.isArray(keys)||keys.length!==2||keys.some(k=>typeof k!=='string'))return false
  return /^(cmd|command|meta)$/i.test(keys[0].trim())&&keys[1].trim().toLowerCase()==='f'
}

export function canonicalAction(input){
  check(input&&typeof input.action==='string'&&Object.hasOwn(fields,input.action),'invalid_action')
  let a=input
  if(input.action==='press'&&input.keys!==undefined){
    check(findShortcut(input.keys),'invalid_action')
    a={...input,action:'keypress'}
  }
  check(Object.keys(a).every(k=>!operands.has(k)||fields[a.action].includes(k)),'invalid_action')
  if(a.action==='keypress'&&findShortcut(a.keys))a={...a,keys:['cmd','f']}
  if(a.action==='press'&&/^@[pt]\d+$/.test(a.ref))a={action:'click',ref:a.ref}
  return a
}

export function findWindow(frame){
  const windows=frame.nodes.filter(n=>n.role==='Window')
  const root=windows[0]
  check(frame.root.kind==='window'&&!frame.partial&&!frame.popup&&!frame.obstructed&&
    windows.length===1&&root===frame.nodes[0]&&!root.picture&&!root.disabled&&root.ref,'missing_target')
  return root.ref
}

// The planner can correct these mistakes only before a dispatch. Never
// expose native error strings, field values or a replacement action.
export const corrections=new Map([
  ['invalid_action','按动作类型传参。press 只传可按控件 ref，组合键用 keypress 和 keys。'],
  ['invalid_keys','用 keypress 和非空 keys 数组发送按键。'],
  ['missing_target','请使用当前可见控件的 ref。窗口查找可用 keypress 和 ["cmd","f"]，无需 ref。'],
  ['not_pressable','该控件不可按。请用可按的控件，快捷键使用 keypress。'],
  ['unseen_target','请使用本次观察返回的引用，或重新 observe。'],
  ['need_visual_point','坐标必须位于最新的视觉观察内。缺少画面时请先 observe 并带 vision=true。'],
  ['missing_navigation','只能使用当前观察提供的导航编号。'],
  ['invalid_navigation','导航只传 action 和当前 choice。'],
  ['stale_frame','请重新 observe 并使用新 frame，不要重用旧引用或坐标。']
])
