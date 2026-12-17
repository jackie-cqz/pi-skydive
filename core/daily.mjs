import {requireThat} from './policy.mjs'
import {interruptible} from './controller.mjs'

export function canUseDaily(task,daily){
  return !!daily?.ready&&!task.previewOnly&&!task.recipe
}

const clean=s=>s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,96)
export function windowLabel(w,i){
  return (i+1)+'. '+clean(w.app)+' · '+clean(w.title)+' · '+w.pid+'/'+w.windowId+' · '+w.bundleId
}

// A single local gesture both identifies the window and approves this exact
// plan. Nothing beyond find_roots is read before that gesture.
export async function approveWindow({windows,task,summary,vision,ui,signal}){
  const available=windows.filter(dailyWindowAllowed)
  requireThat(available.length,'unavailable_window')
  const labels=available.map(windowLabel)
  const action=vision?'仅在本机截图并识别文字':task.writes?'确认写入':'仅在本机读取控件'
  const scope=vision?'仅截此窗口，结果在本机显示 20 秒，不保存或外发。':
    task.writes?'最多 '+task.writes+' 次操作，30 秒内有效。应用可能自动保存。':''
  const details=[summary,scope,'窗口内容仅在本机处理，助手可能采集该窗口图像。'].filter(Boolean).join('\n')
  if(available.length===1){
    const ok=await interruptible(ui.confirm(action+'？',labels[0]+'\n'+details,{signal}),signal)
    requireThat(ok,'cancelled')
    return available[0]
  }
  const picked=await interruptible(ui.select('选择窗口并'+action+'\n'+details,['取消',...labels],{signal}),signal)
  const index=labels.indexOf(picked)
  requireThat(index>=0,'cancelled')
  return available[index]
}

export function protectedApp(name,bundle){
  const blocked=/^(?:com\.apple\.(?:terminal|systempreferences|securityagent|keychainaccess|loginwindow|passwords|authkituiagent)|com\.googlecode\.iterm2|com\.agilebits\.|com\.1password\.|com\.bitwarden\.)/i
  return blocked.test(bundle)||/密码|钥匙串|系统设置|终端|password|terminal|keychain|system settings|iterm/i.test(name)
}

export function dailyWindowAllowed(w){
  return w.kind==='window'&&w.available&&!protectedApp(w.app,w.bundleId)
}
