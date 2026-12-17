import {requireThat} from './policy.mjs'

export function canUseDaily(task,daily){
  return !!daily?.ready&&!task.previewOnly&&!task.recipe
}

const clean=s=>s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,96)
export function windowLabel(w,i){
  return (i+1)+'. '+clean(w.app)+' · '+clean(w.title)+' · '+w.pid+'/'+w.windowId+' · '+w.bundleId
}

// Never use window order or focus to break ties. A supplied title narrows
// the eligible set and must still identify exactly one usable window.
export function selectDailyWindow(windows,windowTitle){
  requireThat(windows.length,'no_window')
  const candidates=windows.filter(w=>dailyWindowAllowed(w)&&
    (windowTitle===undefined||w.title.normalize('NFC')===windowTitle.normalize('NFC')))
  requireThat(candidates.length,windowTitle===undefined?'unavailable_window':'window_not_found')
  requireThat(candidates.length===1,'ambiguous_window')
  return candidates[0]
}

export function protectedApp(name,bundle){
  const blocked=/^(?:com\.apple\.(?:terminal|systempreferences|securityagent|keychainaccess|loginwindow|passwords|authkituiagent)|com\.googlecode\.iterm2|com\.agilebits\.|com\.1password\.|com\.bitwarden\.)/i
  return blocked.test(bundle)||/密码|钥匙串|系统设置|终端|password|terminal|keychain|system settings|iterm/i.test(name)
}

export function dailyWindowAllowed(w){
  return w.kind==='window'&&w.available&&!protectedApp(w.app,w.bundleId)
}
