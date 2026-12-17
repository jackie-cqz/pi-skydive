import assert from 'node:assert/strict'
import {fork,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {readdirSync,existsSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {openDaily,build} from '../../drivers/daily.mjs'

// Crash only this throwaway host after HELLO. The real worker handles parent
// disconnect, requests socket shutdown and removes its nonce-owned directory.
if(process.argv[2]==='--throwaway-host'&&process.send){
  await openDaily({signal:AbortSignal.timeout(20000),flow:true})
  process.send({hello:true})
  process.once('message',()=>process.exit(17))
}else{
  assert.equal(process.argv[2],'--native','Requires a real isolated read-only helper')
  const list=()=>readdirSync('/private/tmp').filter(n=>/^sky-daily-[a-zA-Z0-9]{6}$/.test(n))
  const before=new Set(list())
  const host=fork(new URL(import.meta.url),['--throwaway-host'],{stdio:['ignore','ignore','inherit','ipc']})
  const exited=once(host,'exit')
  try{
    const [hello]=await once(host,'message',{signal:AbortSignal.timeout(20000)})
    assert.equal(hello.hello,true)
    const fresh=list().filter(n=>!before.has(n))
    assert.equal(fresh.length,1,'Run separately from all other Pi desktop trials')
    const path='/private/tmp/'+fresh[0]
    assert.ok(existsSync(path+'/bridge.sock'))
    const members=()=>execFileSync('/bin/ps',['-ax','-o','pid=,ppid=,command='],{encoding:'utf8',maxBuffer:8*1024*1024})
      .split('\n').filter(s=>s.includes(path+'/bridge.sock')||Number(s.trim().split(/\s+/)[1])===host.pid)
      .map(s=>Number(s.trim().split(/\s+/)[0]))
    const ids=members()
    assert.ok(ids.length>=2)
    const alive=id=>{try{process.kill(id,0);return true}catch{return false}}
    const start=performance.now()
    host.send('exit')
    assert.equal((await exited)[0],17)
    for(let i=0;i<120&&(existsSync(path)||ids.some(alive));i++)await sleep(100)
    assert.ok(!existsSync(path)&&!ids.some(alive))
    console.log(JSON.stringify({build:build.slice(0,12),crash:true,children:ids.length,remaining:0,
      sockets:0,dirs:0,ms:performance.now()-start}))
  }finally{if(host.connected)host.disconnect()}
}
