import { recipe,cases } from '../tests/v2/recipes.mjs'
import { setup,planner } from '../tests/v2/world.mjs'
import { runDynamic } from '../core/dynamic.mjs'
import { compileTask } from '../core/task-v2.mjs'
import { applicationTarget } from '../drivers/applications.mjs'
import assert from 'node:assert/strict'

const names={finder:'访达',bookmark:'书签',form:'异步表单',checklist:'清单',document:'文档',sheet:'工作表',reconcile:'对账'}
console.log('Pi Skydive V2 · 合成窗口与本地测试数据 · 桌面写入 0 次')
const raw={version:2,op:'open',goal:'打开微信',appHint:'微信'}
console.log('预览 · 打开微信 → '+applicationTarget(compileTask(raw)).query+' · 未查找或启动应用')
const x=await setup()
const dynamic=await runDynamic({...x,plan:planner})
assert.equal(dynamic.state,'simulation')
console.log('动态规划 · 首次观察只有分类字段 → 选择分类 → 等待代号 → 刷新后填写代号 · '+dynamic.epoch+' 轮')
for(const kind of cases) {
  const {result,ops}=await recipe(kind)
  assert.equal(result.state,'simulation')
  console.log('核验通过 · '+names[kind]+' · '+ops.join(' → ')+' · 保存或提交 '+result.commits+' 次')
}
for(const [name,fault] of [['同名','duplicate'],['回执丢失','lost'],['网址变化','changedURL']]) {
  const {result}=await recipe('bookmark',fault)
  console.log('已停止 · 书签'+name+' · '+result.reason+' · 保存 '+result.commits+' 次')
}
