import {mkdtempSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {createBackend,releaseRevision} from '../../../drivers/pi-computer-use.mjs'
import {requireThat as check} from '../../../core/policy.mjs'

const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export async function closeChild(child) {
  if(child.exitCode!=null||child.signalCode!=null)return
  const done=once(child,'exit')
  child.kill('SIGTERM')
  try {await Promise.race([done,sleep(3000,null,{ref:false})])}finally{
    if(child.exitCode==null&&child.signalCode==null){child.kill('SIGKILL');await done}
  }
}
export async function browser(url,body,{profile=mkdtempSync(process.cwd()+'/profile-'),app=true}={}) {
  const proc=spawn(chrome,['--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
    '--disable-sync','--disable-background-networking','--disable-component-update','--disable-extensions',
    '--force-renderer-accessibility','--disable-default-apps','--no-proxy-server','--disable-session-crashed-bubble',
    '--window-position=40,42','--window-size=950,800',...(app?['--app='+url]:['--new-window',url])],{stdio:'ignore'})
  await once(proc,'spawn')
  try {
    await sleep(1600)
    check(proc.exitCode==null,'chrome_exited')
    return await body({pid:proc.pid,bundleId:'com.google.Chrome',kind:'window'},profile)
  } finally {await closeChild(proc)}
}
export async function bind(driver,query,test,signal) {
  for(let i=0;i<18;i++){
    const roots=await driver.find(query,signal)
    const matching=roots.filter(test)
    check(matching.length<2,'ambiguous_window')
    if(matching[0]?.available)return driver.bind(matching[0],signal)
    await sleep(320,undefined,{signal})
  }
  throw Error('no_matching_window')
}
export const backend=invoke=>createBackend(invoke,{sourceRevision:releaseRevision,allowCapture:true,allowWrites:true})
export async function run(c){
  if(['canvas','vision','lifecycle','pointer','editing'].includes(c.scenario))return (await import('./canvas.mjs')).canvas(c)
  if(c.scenario==='web')return (await import('./web.mjs')).web(c)
  if(c.scenario==='bookmark')return (await import('./bookmark.mjs')).bookmark(c)
  if(['stops','privacy'].includes(c.scenario))return (await import('./stops.mjs')).stops(c)
  if(['document','reconcile'].includes(c.scenario))return (await import('./office.mjs')).office(c)
  if(c.scenario==='sheet')return (await import('./grid.mjs')).grid(c)
  if(c.scenario==='finder')return (await import('./finder.mjs')).finder(c)
  if(c.scenario==='retention')return (await import('./retention.mjs')).retention(c)
  if(c.scenario==='background')return (await import('./background.mjs')).background(c)
  if(c.scenario==='panel')return (await import('./panel.mjs')).panel(c)
  if(c.scenario==='voice')return (await import('./voice.mjs')).voice(c)
  throw Error('unsupported_scenario')
}
