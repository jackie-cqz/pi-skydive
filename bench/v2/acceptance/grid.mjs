import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {backend,bind} from './run.mjs'
import {prepare} from '../assets.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {editGrid} from '../../../core/office.mjs'
import {rejectOverlays} from '../../../core/observe.mjs'
const local=name=>fileURLToPath(new URL(name,import.meta.url))
export async function grid({invoke,signal,proof}){
  const dir=await prepare(process.cwd())
  const file=dir+'/统计.xlsx'
  const judge=op=>execFileSync('python3',[local('workbook.py'),op,file])
  judge('seed')
  const pid=Number(execFileSync(local('../../../dist/acceptance/open-lab'),['grid',file],{encoding:'utf8',timeout:18000}).trim())
  check(Number.isSafeInteger(pid)&&pid>1,'bad_pid')
  const q={pid,bundleId:'com.microsoft.Excel',kind:'window'}
  const d=backend(invoke)
  try{
    await sleep(2200)
    const roots=await d.find(q,signal)
    proof.windows=roots.map(r=>[r.title.includes('统计'),r.available])
    const f=await bind(d,q,r=>r.title.includes('统计'),signal)
    check(roots.length===1&&f.root.title.includes('统计'),'wrong_workbook')
    function gridState(frame) {
      rejectOverlays(frame)
      const only=predicate=>{
        const matches=frame.nodes.filter(predicate)
        check(frame.complete&&matches.length===1&&matches[0].visible,'unknown_grid')
        return matches[0]
      }
      const area=only(n=>n.role==='layoutarea'&&n.focused)
      const sheet=only(n=>n.parent===area&&n.identifier==='库存'&&n.label.startsWith('选定, 库存,'))
      const box=only(n=>n.identifier==='NameBox'&&!n.focused)
      const editor=only(n=>n.identifier==='XLFormulaEditor'&&n.focused)
      check(frame.nodes.filter(n=>n.focused).every(n=>n===area||n===editor),'other_focus')
      return {area,sheet,box,editor}
    }
    const initial=gridState(f)
    check(initial.box.value==='B3'&&initial.editor.label==='编辑栏. B,3 7','wrong_cell')
    const input={book:'统计.xlsx',sheet:initial.sheet.identifier,selection:initial.box.value,complete:true,
      cells:[{address:'B3',value:initial.editor.label.split(' ').at(-1)}]}
    const value=editGrid(input,{book:'统计.xlsx',sheet:'库存',address:'B3',old:'7',value:'10'}).cells[0].value
    proof.selection={focus:initial.area.focused,formulaFocus:initial.editor.focused,
      sheet:input.sheet,address:input.selection,old:input.cells[0].value}
    const send=async(frame,area,action)=>{
      check(frame.nodes.includes(area)&&area.focused&&area.visible&&area.role==='layoutarea'&&frame.root.pid===pid,'wrong_focus')
      const r=await invoke('act_ui',{stateId:frame.id,actions:[{...action,ref:area.ref}]},signal)
      check(!r.isError,'dispatch_failed')
      await sleep(230)
      return bind(d,q,r=>r.title.includes('统计'),signal)
    }
    const fresh=await d.observe(signal)
    const before=gridState(fresh)
    check(before.box.value==='B3'&&before.editor.label===initial.editor.label,'cell_changed')
    let next=await send(fresh,before.area,{action:'typeText',text:value})
    const inspect=f=>f.nodes.filter(n=>n.focused||['NameBox','XLFormulaEditor'].includes(n.identifier))
      .map(n=>[n.role,n.label.slice(0,26),n.value.slice(0,12),n.focused])
    proof.afterInput=inspect(next)
    const typed=gridState(next)
    check(typed.box.value==='B3'&&typed.editor.label==='编辑栏. B,3 10','no_input_evidence')
    next=await send(next,typed.area,{action:'keypress',keys:['return']})
    proof.afterEnter=inspect(next)
    const after=gridState(next)
    check(after.box.value==='B4'&&after.editor.label.startsWith('编辑栏. B,4'),'no_commit_evidence')
    await send(next,after.area,{action:'keypress',keys:['cmd','s']})
    proof.saveRequests=1
    await sleep(1250)
    judge('judge')
    proof.fileMatch=true
  }finally{
    d.close()
    const current=execFileSync('/bin/ps',['-p',String(pid),'-o','comm='],{encoding:'utf8'}).trim()
    if(current==='/Applications/Microsoft Excel.app/Contents/MacOS/Microsoft Excel')process.kill(pid,'SIGTERM')
  }
}
