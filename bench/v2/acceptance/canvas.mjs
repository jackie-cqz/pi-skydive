import {compileTask} from '../../../core/task-v2.mjs'
import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {backend,bind,closeChild} from './run.mjs'
import {observeFrame,rejectOverlays} from '../../../core/observe.mjs'
import {imagePolicy,guide,projectMarker,inputProbe} from '../../../core/experience.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {applicationTarget,presentApp} from '../../../drivers/applications.mjs'
import {assertConsole} from './session.mjs'

const bundle='local.pi.skydive.canvas'
const app=fileURLToPath(new URL('../../../dist/acceptance/SkydiveCanvas.app',import.meta.url))
const target=applicationTarget(compileTask({version:2,op:'open',goal:'打开'+bundle,appHint:bundle}))
const equal=(a,b)=>['x','y','width','height'].every(k=>a[k]===b[k])
function present(signal,pid){
  let launching=false
  return presentApp(target,{signal,confirm:async(prompt,detail)=>{
    if(detail===bundle)return true
    const [name,id,path,selected]=JSON.parse(detail)
    if(name!=='SkydiveCanvas'||id!==bundle||path!==app)return false
    if(pid)return selected===pid
    if(selected==null&&prompt.includes('启动'))return launching=true
    return launching&&Number.isSafeInteger(selected)&&selected>0&&prompt.includes('切到前台')
  }})
}

export async function canvas({scenario,proof,save,signal,invoke,platform}){
  const pointer=scenario==='pointer'
  const drive=pointer||scenario==='canvas'
  check(process.env.SKY_CANVAS_PERMISSION===(drive?'drive':'local'),'no_permission')
  execFileSync('/usr/bin/codesign',['--verify','--strict',app])
  const p=spawn(app+'/Contents/MacOS/Canvas',['trial'],{stdio:['pipe','pipe','ignore']})
  const lines=createInterface({input:p.stdout})
  p.stdin.on('error',()=>{})
  const ask=async line=>{
    signal.throwIfAborted()
    const pending=once(lines,'line',{signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})
    p.stdin.write(line+'\n')
    const [lineOut]=await pending.catch(()=>{throw Error(p.exitCode==null?'timeout_read':'canvas_quit')})
    const result=JSON.parse(lineOut)
    if(result.failed)proof.failedStage=[result.stage,result.domain,result.code]
    check(!result.failed,'capture_failed')
    return result
  }
  const d=backend(invoke)
  try{
    await once(p,'spawn')
    await sleep(850)
    let initial=await ask('status')
    for(let i=0;i<18&&(!initial.front||!initial.visible||initial.id<=0);i++){
      await sleep(200)
      initial=await ask('status')
    }
    proof.initial={front:initial.front,visible:initial.visible,screen:initial.screen>0,valid:initial.id>0}
    const root={pid:p.pid,bundleId:bundle,windowId:initial.id}
    function live(s){
      check(s.id===root.windowId&&s.id>0&&p.exitCode==null&&s.front&&s.visible&&!s.mini&&!s.hidden&&s.screen>0,'not_front')
      return s
    }
    live(initial)
    if(scenario==='vision'){
      proof.policy=imagePolicy({mode:'screenOnly',capabilities:{windowOnly:true,noAX:true,localOCR:true},consent:{capture:true,ocr:true}})
      proof.frames=[]
      await ask('capture') // warm Vision before timing the snapshots
      for(const change of ['resize','move','cover']){
        assertConsole()
        const at=performance.now()
        const sample=live(await ask('capture')),pixels=sample.pixels
        const {width,height,boxes,recognized}=pixels
        const snap={root,stateId:randomUUID(),bounds:sample.bounds,screen:sample.screen,scale:sample.scale,
          width,height,windowOnly:true,at,crop:{x:0,y:0,width,height},thumbnail:pixels.preview,redacted:true}
        const current={...live(await ask('status')),root,stateId:snap.stateId}
        const vector=guide(snap,current,[...boxes,null],performance.now())
        const row={change,ageMs:Math.round(performance.now()-at),width,height,scale:sample.scale,recognized,markers:boxes.length,guide:vector.missing.join()==='3'&&vector.svg.includes('<rect ')}
        proof.frames.push(row)
        check(recognized&&row.guide,'recognition_failed')
        await ask(change)
        await sleep(105)
        const next=live(await ask('status'))
        const changed=change==='cover'?next.obscured:
          change==='resize'?next.bounds.width!==sample.bounds.width:next.bounds.x!==sample.bounds.x
        check(changed,change+'_failed')
        const now=performance.now()
        check(now-at<=500,'expired_before_change')
        try{projectMarker(snap,{...next,root,stateId:snap.stateId},boxes[0],now)}
        catch(e){proof[change+'Rejected']=e.message==='stale_geometry'}
        check(proof[change+'Rejected'],'stale_coordinates')
        if(change==='cover'){await ask('uncover');await sleep(150)}
      }
      await ask('minimize');await sleep(900)
      proof.minimized=(await ask('status')).mini
      await ask('restore');await sleep(950)
      proof.restored=live(await ask('status')).front
      check(proof.minimized&&proof.restored,'restore_failed')
      return
    }
    if(scenario==='lifecycle'){
      await ask('hide');await sleep(600)
      check((await ask('status')).hidden,'hide_failed')
      proof.unhide=await present(signal,p.pid)
      await sleep(500)
      const state=await ask('status')
      proof.afterShow={hidden:state.hidden,active:state.front}
      check(proof.unhide.state==='app_active'&&live(await ask('status')).front,'show_failed')
      const died=once(p,'exit')
      p.stdin.end()
      await died
      await sleep(600)
      proof.launch=await present(signal)
      check(proof.launch.state==='app_active'&&proof.launch.verified>0,'launch_failed')
      return
    }
    if(scenario==='editing'){
      const query={pid:p.pid,kind:'window',bundleId:bundle}
      const input=async(role,action,expected)=>{
        const f=rejectOverlays(await bind(d,query,r=>r.title==='Skydive Canvas QA'&&r.windowId===root.windowId,signal))
        const fields=f.nodes.filter(n=>n.role===role&&n.visible&&n.canSet&&n.focused)
        const before=live(await ask('status'))
        check(f.complete&&fields.length===1&&before.focused&&!before.obscured&&
          (fields[0].value??'')===expected&&before.length===expected.length&&performance.now()-f.at<500,'unknown_focus')
        const res=await invoke('act_ui',{stateId:f.id,actions:[{...action,ref:fields[0].ref}]},signal)
        check(!res.isError,'edit_error')
        await sleep(260)
        return live(await ask('status'))
      }
      await ask('focus');await sleep(200)
      const typed=await input('field',{action:'typeText',text:'52727'},'')
      proof.digits=typed.digits
      check(typed.digits,'digits_changed')
      await ask('document');await sleep(350)
      const multi=await input('document',{action:'setText',text:'Sky27\nBlue42'},'')
      proof.lines=multi.multiline
      proof.caret=multi.caret
      check(multi.multiline&&multi.selected===0,'text_changed')
      const select=await input('document',{action:'keypress',keys:['shift',multi.caret?'left':'right']},'Sky27\nBlue42')
      proof.selection=select.selected
      check(select.selected===1&&select.multiline,'selection_changed')
      return
    }
    check(drive,'bad_mode')
    if(pointer)check(platform?.name==='macos','platform_missing')
    const query={pid:p.pid,kind:'window',bundleId:bundle}
    const observe=async()=>{
      const frame=rejectOverlays(await bind(d,query,r=>r.title==='Skydive Canvas QA'&&r.windowId===initial.id,signal))
      const before=live(await ask('status'))
      const at=performance.now()
      const r=await invoke('observe_ui',{root:frame.root.ref,mode:'visual',readText:'never'},signal)
      check(!r.isError,'image_failed')
      const view=rejectOverlays(observeFrame(r.result.details,frame.root,frame))
      const images=r.result.content.filter(c=>c.type==='image')
      check(images.length===1,'no_image')
      const observed=performance.now()
      const sample=live(await ask('image '+images[0].data))
      const {width,height,boxes}=sample.pixels
      proof.timings??=[]
      proof.timings.push([Math.round(observed-at),Math.round(performance.now()-observed)])
      proof.geometry={width,height,scale:sample.scale,reported:view.geometry}
      check(equal(before.bounds,sample.bounds)&&before.screen===sample.screen&&before.scale===sample.scale&&
        width===view.geometry.width&&height===view.geometry.height&&view.geometry.scale===sample.scale&&
        view.geometry.space==='window-relative-screenshot-pixels','geometry_changed')
      const snapshot={root:view.root,stateId:view.id,bounds:sample.bounds,screen:sample.screen,scale:sample.scale,
        width,height,windowOnly:true,at,crop:{x:0,y:0,width,height}}
      const current={...live(await ask('status')),root:view.root,stateId:view.id,nodes:view.nodes}
      check(equal(current.bounds,snapshot.bounds),'geometry_changed')
      return {snapshot,current,boxes,lookId:r.result.details.lookId}
    }
    await observe() // Warm the capture service without dispatching a stale action.
    proof.events=[]
    for(const action of pointer?['moveMouse','drag','scroll']:['click','moveMouse','setText','keypress']){
      if(action==='setText'){await ask('focus');await sleep(200)}
      const {snapshot,current,boxes,lookId}=await observe()
      const node=current.nodes.find(n=>n.focused&&n.role==='field')
      const args={snapshot,current,now:performance.now(),mode:'drive',boxes:action==='drag'?boxes:[boxes[0]]}
      let cmd
      if(action==='scroll')cmd={...inputProbe({...args,action:'moveMouse'}),action,scrollY:80}
      else if(action==='setText'){
        check(node?.visible&&node.canSet&&!node.value&&current.length===0,'field_not_empty')
        cmd={action,ref:node.ref,text:'Sky27'}
      }else cmd=inputProbe({...args,action,node,key:current.caret===0?'right':'left'})
      if(cmd.ref)check(current.focused&&node&&current.typed===(action==='keypress'),'unproven_focus')
      check(!current.obscured&&performance.now()-snapshot.at<=500,'stale_or_covered')
      let result
      if(pointer){
        // Separate explicit native foreground probe. No retry of act_ui and no
        // model input. Only the two detected targets of this child are eligible.
        assertConsole()
        check(lookId&&snapshot.root.pid===p.pid&&snapshot.root.windowId===initial.id&&
          snapshot.root.bundleId===bundle&&process.env.SKY_VERIFY==='pointer'&&
          performance.now()-snapshot.at<=500,'stale_input')
        signal.throwIfAborted()
        const point=cmd.path?.[0]??{x:cmd.x,y:cmd.y}
        const params=action==='drag'?{path:cmd.path}:action==='scroll'?{scrollX:0,scrollY:80}:{}
        const out=await platform.act({lookId,pid:p.pid,target:point,action,params:{...params,delivery:'hid'},
          policy:'foreground'},{signal,timeoutMs:4000})
        ;(proof.native??=[]).push([action,out.outcome,out.performed?.delivery,out.error?.code])
        result={isError:out.performed?.delivery!=='hid'||!!out.error}
      }else result=await invoke('act_ui',{stateId:snapshot.stateId,actions:[cmd]},signal)
      await sleep(250)
      const after=live(await ask('status'))
      const ok={click:after.hits===current.hits+1,moveMouse:after.moves>current.moves||(!current.pointer&&after.pointer),
        drag:after.drops===current.drops+1,scroll:after.wheel>current.wheel,setText:after.typed,
        keypress:after.typed&&after.caret===current.caret+(current.caret===0?1:-1)}[action]
      if(action==='setText')proof.edit={length:after.length,caret:after.caret,lowercase:after.lowercase}
      proof.events.push({action,ok})
      save()
      check(!result.isError&&ok,action+'_unverified')
    }
    check(proof.events.every(x=>x.ok),'event_unverified')
  }finally{d.close();lines.close();p.stdin.end();await closeChild(p)}
}
