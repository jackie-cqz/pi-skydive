export function dailyChoice(task,daily){
  if(!daily?.ready||task.previewOnly||task.recipe)return
  if(task.op==='windows')return '仅在本机列出窗口'
  if(task.writes)return '选择窗口 · 核对后执行'
  return '选择窗口 · 只读'
}

export function protectedApp(name,bundle){
  const blocked=/^(?:com\.apple\.(?:terminal|systempreferences|securityagent|keychainaccess|loginwindow|passwords|authkituiagent)|com\.googlecode\.iterm2|com\.agilebits\.|com\.1password\.|com\.bitwarden\.)/i
  return blocked.test(bundle)||/密码|钥匙串|系统设置|终端|password|terminal|keychain|system settings|iterm/i.test(name)
}

export function dailyWindowAllowed(w){
  return w.kind==='window'&&w.available&&!protectedApp(w.app,w.bundleId)
}
