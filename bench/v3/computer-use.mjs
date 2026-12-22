import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {receiver} from './native.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'

const [approval,...layouts]=process.argv.slice(2)
assert.equal(approval,'--paid-deepseek')
assert.ok(layouts.length)
const script=fileURLToPath(new URL('./daily.py',import.meta.url))
for(const layout of layouts){
  assert.match(layout,/^(playing|edit|closed)2?$/)
  const player=layout.startsWith('playing')
  const tree=layout.startsWith('closed')
  const item=layout.endsWith('2')?'会议计划':'项目手册'
  const userText=tree?'在 SkydiveLab 里选中「'+item+'」，告诉我修改时间。':
    player?'我SkydiveLab现在播放的音乐，帮我暂停吧':'帮我把 SkydiveLab 里的分类换成蓝组。'
  const form=await receiver(1,layout)
  try{
    const {appHint,windowId}=form
    const before=await form.read('status','status')
    assert.ok(before.available&&before.id===windowId&&!before.history.length)
    const spec={appHint,userText,layout,native:true,...(tree?{expected:before.value}:{})}
    const {stdout}=await promisify(execFile)('python3',['-B',script,approval],{
      env:{...process.env,SKY_TRIAL:JSON.stringify(spec)},timeout:130000})
    const info=JSON.parse(stdout)
    const after=await form.read('status','status')
    console.log(JSON.stringify({layout,...info,history:after.history,playing:after.playing,filled:after.text==='蓝组'}))
    assert.ok(info.status==='done'&&info.answered&&info.reloaded&&info.writes===(tree?2:1))
    assert.ok(info.results.every(x=>x.build===fingerprint().slice(0,12)&&!x.unknown))
    assert.equal(info.results.filter(x=>x.op==='act_ui'&&x.verified===1).length,info.writes)
    if(tree){
      assert.ok(!before.selected&&after.selected&&info.correct)
      assert.deepEqual(after.history,['reveal','selectRow'])
    }else if(player){
      assert.ok(before.playing&&!after.playing)
      assert.deepEqual(after.history,['pause'])
    }else{
      assert.ok(!before.text&&after.text==='蓝组'&&!after.advanced)
      assert.deepEqual(after.history,['set'])
    }
  }finally{await form.close()}
}
