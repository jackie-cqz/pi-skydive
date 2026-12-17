import {pathToFileURL} from 'node:url'
import {compileLocalTask,namedApplication} from '../core/local-commands.mjs'
import {applicationTarget} from '../drivers/applications.mjs'
import {selector,describeTask} from '../core/task-v2.mjs'

// Preview explicit /dive syntax. No session,
// system query, tool call, model request, or execution option.
export function preview(goal,appHint) {
  const named=namedApplication(goal)
  const app=appHint??named
  if(named && appHint) {
    const key=name=>{const q=selector(name);return (q.bundleId??q.app).toLowerCase()}
    if(key(appHint)!==key(named))throw new Error('unclear_app')
  }
  if(!app)return '请提供明确的应用名称。'
  const request={version:2,op:named?'open':'task',goal,appHint:app}
  const task=compileLocalTask(request)
  const target=named&&applicationTarget(task)
  if(target)return target.name+' · '+target.query+'\n查找唯一应用 → 按需确认启动、显示或切到前台 → 核对进程与前台状态'
  if(task.previewOnly)return '缺少可独立核对的条件，无法生成操作步骤。'
  return describeTask(task)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  console.log('Pi Skydive V2 · 离线预览 · 未查询或操作桌面')
  try {
    if(process.argv.length<3||process.argv.length>4)console.log('用法 npm run preview:v2 -- "目标" [应用名称]')
    else console.log(preview(process.argv[2],process.argv[3]))
  } catch {
    console.error('目标不明确、应用名称不一致或超出预览范围。')
    process.exitCode=1
  }
}
