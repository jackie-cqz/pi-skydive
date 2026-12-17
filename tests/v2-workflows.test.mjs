import test from 'node:test'
import assert from 'node:assert/strict'
import {textDiff,reconcile,editGrid} from '../core/office.mjs'
import {cases,recipe,environment} from './v2/recipes.mjs'
import {verifyBookmark} from '../core/office.mjs'

test('P8 reject ambiguous folders or wrong persisted identity before opening the menu',async()=>{
  for(const change of ['folder','id','url']) {
    const data=environment('bookmark').saved
    if(change==='folder')data.roots.extra={type:'folder',name:'离线资料',id:'99',children:[]}
    else data.roots.bar.children[0][change]='different'
    const {ops,result}=await recipe('bookmark',null,{judge:{read:async()=>data}})
    assert.deepEqual(ops,[])
    assert.equal(result.reason,change==='folder'?'ambiguous_bookmark':'wrong_bookmark')
  }
})
test('P8 bookmark verdict also checks empty folders and root placement',()=>{
  const {job,saved}=environment('bookmark')
  const edited=structuredClone(saved)
  edited.roots.bar.children[0].name=job.value
  edited.roots.more={type:'folder',id:'199',name:'empty',children:[]}
  assert.throws(()=>verifyBookmark(saved,edited,job),/bookmark_mismatch/)
  edited.roots={moved:edited.roots.bar}
  assert.throws(()=>verifyBookmark(saved,edited,job),/bookmark_mismatch/)
})

for(const kind of cases)test('V2 independent '+kind+' verdict',async()=>{
  const {ops,saved,result,commits}=await recipe(kind)
  assert.equal(result.state,'simulation')
  assert.equal(result.commits,commits)
  assert.equal(result.attempts,ops.length)
  if(kind==='bookmark')assert.deepEqual(ops,['春季项目','修改','名称','保存','夏季项目','修改','取消'])
  if(kind==='finder')assert.deepEqual(ops,['搜索','春季项目'])
  if(kind==='checklist')assert.deepEqual(ops,['湿地'])
  if(kind==='form')assert.equal(saved.submissions,1)
  if(kind==='reconcile')assert.equal(saved.destination.body,'O1 | CNY | 1.00 | 缺失 | 待核对\nO2 | CNY | 0.30 | 0.10 | 0.20')
  if(kind==='document')assert.equal(saved.body,'十月报告\r\n观察 17 次\r\n已归档\r\n尾注\r\n')
  if(kind==='sheet')assert.deepEqual(saved.cells.map(c=>c.value??c.formula),['树木','10','=B3*2'])
})
for(const [kind,fault,num,count] of [
  ['finder','duplicate',1,0],['finder','wrongFolder',0,0],['bookmark','duplicate',0,0],
  ['bookmark','collision',0,0],['bookmark','unrelated',2,0],['bookmark','lost',4,1],
  ['bookmark','changedURL',4,1],['bookmark','otherChanged',7,1],
  ['checklist','extra',1,0],['form','twice',3,1],['form','lost',3,1],
  ['sheet','collateral',2,1],['sheet','lostFocus',0,0],
  ['document','notSaved',2,1],['document','decline',0,0],['reconcile','sourceChanged',1,0]
])test('V2 '+kind+' stops on '+fault,async()=>{
  const {result,ops,commits}=await recipe(kind,fault)
  assert.equal(ops.length,num)
  assert.notEqual(result.state,'simulation')
  assert.equal(commits,count)
  if(commits)assert.equal(result.state,'unverified')
  if(fault==='lost')assert.equal(result.independentMatch,true)
})
test('V2 a lost save remains fenced on restart',async()=>{
  const receipts=new Set()
  assert.equal((await recipe('bookmark','lost',{receipts})).commits,1)
  const retry=await recipe('bookmark',null,{receipts})
  assert.equal(retry.result.reason,'duplicate_commit')
  assert.equal(retry.commits,0)
  assert.deepEqual(retry.ops,[])
})
test('V2 document refuses duplicate lines and formatted text',()=>{
  const changes=[{old:'line',value:'edit'}]
  assert.throws(()=>textDiff({type:'text/html',complete:true,body:'line'},changes))
  assert.throws(()=>textDiff({type:'text/plain',complete:true,body:'line\nline'},changes))
})
test('V2 precision, duplicate rows and currency conflicts',()=>{
  const a={id:'A',version:1,complete:true,rows:[{order:'a',currency:'CNY',value:'999999999999999.99'}]}
  const b={...a,id:'B',rows:[{order:'a',currency:'CNY',value:'0.01'}]}
  assert.match(reconcile(a,b).body,/999999999999999\.98$/)
  assert.throws(()=>reconcile(a,{...b,rows:[...b.rows,...b.rows]}),/invalid_order/)
  b.rows[0].currency='USD'
  assert.throws(()=>reconcile(a,b),/currency_conflict/)
})
test('V2 sheet refuses changing formulas or inserting formulas',()=>{
  const job={book:'X',sheet:'Y',address:'Z2',old:'1',value:'4'}
  const grid={...job,selection:'Z2',complete:true,cells:[{address:'Z2',value:'1',formula:'=1'}]}
  assert.throws(()=>editGrid(grid,job),/wrong_cell/)
  delete grid.cells[0].formula
  assert.throws(()=>editGrid(grid,{...job,value:' ＝1'}),/unsafe_constant/)
})
