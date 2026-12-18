import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseUser,authorize,editorReport} from '../core/goal-spec.mjs'
import {createEffects} from '../core/effects.mjs'

test('only explicit final editor inspections with matching visible evidence can request an answer',()=>{
  const view={popupReadback:{label:'Orchid',alignedAbove:[30,12,70,20],closed:true,focusMoved:true},
    visualFocus:{line:[{text:'A'}]}}
  const zh='在目录中搜索「Orchid」，进入结果，检查文本框是否包含 A，保留现有内容。'
  assert.equal(editorReport(zh,view),true)
  assert.equal(editorReport('Search for "Orchid", check whether the editor contains A, do not edit.',view),true)
  for(const t of [zh+'然后打开下一项',zh.replace('Orchid','Other'),zh.replace('保留现有内容','等待变化'),
    zh.replace('是否包含 A','是否包含 A 并点击下一页'),zh.replace('，保留现有内容','')])
    assert.equal(editorReport(t,view),false)
  for(const extra of [{partial:true},{overlayBlocked:true},{visualFocus:{line:[]}},{popupReadback:{}}])
    assert.equal(editorReport(zh,{...view,...extra}),false)
})

test('a model cannot choose how far the literal runs into the stop condition',()=>{
  for(const value of ['小王','小王 核对后停止']){
    assert.throws(()=>authorize('在 App 中负责人填成小王 核对后停止','App',{},[{label:'负责人',value}]),/scope_required/)
  }
  const user='在 App 的「表格」窗口中，分类填成「 A，B 」，负责人填成小王，核对后停止。'
  const spec=parseUser(user)
  assert.equal(spec.title,'表格')
  assert.equal(spec.goals[0].value,' A，B ')
  assert.equal(user.slice(...spec.goals[1].span),'负责人填成小王')
  for(const body of ['组别填成蓝组，然后提交','组别填成蓝组，组别填成红组','不要把组别填成绿组','组别填成「红组','组别填成甲 乙']){
    assert.throws(()=>parseUser('在 App 中'+body))
  }
  const en=parseUser('In the Google Chrome window titled “Registration - Google Chrome”, set Group to “Blue Team” and City to “Hangzhou”. Verify both values and stop.')
  assert.equal(en.goals.length,2)
})

test('a separate preview has its own effect but never releases a pending submission',()=>{
  const effects=createEffects()
  const frame={root:{windowId:1},nodes:['预览','发送'].map((label,i)=>({ref:'@e'+i,label,can:['press']}))}
  const reserve=i=>effects.reserve(frame,{action:'press',ref:'@e'+i})
  reserve(0).settle()
  reserve(1).settle()
  effects.stop()
  assert.throws(()=>reserve(1),/duplicate_effect/)
})
