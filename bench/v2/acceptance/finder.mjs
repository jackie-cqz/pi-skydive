import {mkdtempSync,mkdirSync,writeFileSync,unlinkSync,rmdirSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {basename} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {roots,observeFrame} from '../../../core/observe.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {rejectOverlays} from '../../../core/observe.mjs'

function seed(){
  const dir=mkdtempSync(fileURLToPath(new URL('../../../dist/acceptance/SkySearch-',import.meta.url)))
  const id=basename(dir),name='Blue-'+id.slice(-6)+'.txt'
  mkdirSync(dir+'/One')
  mkdirSync(dir+'/Two')
  const file=process.cwd()+'/'+id+'.savedSearch'
  const scope=pathToFileURL(dir).href
  const query='kMDItemFSName == "*'+id.slice(-6)+'*.txt"cd'
  const raw='<key>RawQuery</key><string>'+query+'</string>'
  const paths='<array><string>'+dir+'</string></array>'
  writeFileSync(file,'<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>'+
    '<key>CompatibleVersion</key><integer>1</integer>'+raw+
    '<key>RawQueryDict</key><dict><key>FinderFilesOnly</key><true/>'+raw+
    '<key>SearchScopes</key><array><string>'+scope+'</string></array></dict>'+
    '<key>SearchCriteria</key><dict><key>CurrentFolderPath</key>'+paths+
    '<key>FXScopeArrayOfPaths</key>'+paths+'<key>FXScope</key><integer>1396925811</integer>'+
    '<key>FXCriteriaSlices</key><array><dict><key>criteria</key><array><string>com_apple_RawQueryAttribute</string><integer>104</integer></array>'+
    '<key>displayValues</key><array><string>Raw query</string><string>'+query+'</string></array>'+
    '<key>rowType</key><integer>0</integer><key>subrows</key><array/></dict></array></dict></dict></plist>',{flag:'wx'})
  return {dir,id,file,name}
}
function selection(id,file){
  const script=`on run argv
    tell application "Finder"
      if (name of front Finder window) does not contain (item 1 of argv) then return "other"
      set picked to selection as alias list
      if (count of picked) is 0 then return "empty"
      if (count of picked) is not 1 then return "count"
      if POSIX path of (item 1 of picked) is not (item 2 of argv) then return "mismatch"
      if size of (info for (item 1 of picked)) is not 23 then return "size"
      return "verified"
    end tell
  end run`
  try {
    return execFileSync('/usr/bin/osascript',['-e',script,id,file],{encoding:'utf8',timeout:18000,stdio:['ignore','pipe','pipe']}).trim()
  }catch(e){
    return e.stderr?.includes('-1743')?'automation_denied':e.signal?'timeout':'judge_error'
  }
}
export async function finder(ctx){
  const {proof,invoke,signal}=ctx
  for(const duplicate of [true,false]){
    const report=proof[duplicate?'duplicate':'unique']={selections:0}
    const {dir,id,file,name}=seed()
    const query={text:id,kind:'window',bundleId:'com.apple.finder'}
    let current,selected,finderId
    const confirmWindow=()=>{
      const script='tell application "Finder"\nif (name of front Finder window) does not contain "'+id+'" then return 0\nreturn id of front Finder window\nend tell'
      const actual=Number(execFileSync('/usr/bin/osascript',['-e',script],{timeout:4000,encoding:'utf8'}))
      check(finderId>0&&finderId===actual&&actual===selected.windowId,'finder_identity')
      report.idChecks=(report.idChecks??0)+1
    }
    // Require both strong native pairing and an independent window ID from Finder.
    const observe=async()=>{
      confirmWindow()
      const reply=await invoke('observe_ui',{root:(current?.root??selected).ref,mode:'semantic'},signal)
      check(!reply.isError,'observe_failed')
      return observeFrame(reply.result.details, current?.root??selected,current)
    }
    const results=f=>f.nodes.filter(n=>n.role==='image'&&n.label===name&&n.identifier===name&&n.visible)
    const valid=f=>check(f.complete&&f.root.title.includes(id)&&f.nodes.some(n=>n.role==='window'&&n.label.includes(id)),'wrong_scope')
    const action=async(node,a)=>{
      valid(current)
      confirmWindow()
      check(current.nodes.includes(node)&&node.visible&&performance.now()-current.at<2000,'stale_ref')
      const reply=await invoke('act_ui',{stateId:current.id,actions:[{...a,ref:node.ref}]},signal)
      check(!reply.isError,'finder_action')
      await sleep(320)
      if(a.action!=='click')current=await observe()
    }
    try{
      execFileSync('/usr/bin/open',['-a','Finder',file])
      await sleep(850)
      const arrange='tell application "Finder"\nset owned to every Finder window whose name contains "'+id+'"\nif (count of owned) is not 1 then error "missing"\nactivate\nset current view of item 1 of owned to icon view\nset index of item 1 of owned to 1\nreturn id of item 1 of owned\nend tell'
      finderId=Number(execFileSync('/usr/bin/osascript',['-e',arrange],{timeout:4000,encoding:'utf8'}))
      await sleep(850)
      const raw=await invoke('find_roots',query,signal)
      check(!raw.isError,'no_roots')
      const windows=roots(raw.result.details,query)
      const owned=windows.filter(r=>r.title.includes(id))
      check(owned.length===1,'no_match')
      report.finderIdVerified=owned[0].windowId===finderId
      selected=owned[0]
      const match=raw.result.details.windows.find(w=>w.windowId===finderId)
      check(report.finderIdVerified&&match.isOnscreen===true&&match.isMinimized===false&&
        match.isModal===false&&!match.sheetCount&&match.browserUseAllowed!==false&&
        selected.available&&['exact','high'].includes(match.pairing?.confidence),'unconfirmed_window')
      report.pairing=match.pairing.confidence
      current=await observe()
      report.evidence=[current.complete,current.root.title.includes(id),current.nodes.some(n=>n.role==='window'&&n.label.includes(id)),current.nodes.length,current.nodes[0].role]
      valid(current)
      report.initial=results(current).length
      check(report.initial===0,'preexisting')
      const search=rejectOverlays(current).nodes.filter(n=>n.role==='search'&&n.visible)
      check(search.length===1,'ambiguous_search')
      if(!search[0].canSet&&search[0].canPress)await action(search[0],{action:'press'})
      const fields=rejectOverlays(current).nodes.filter(n=>n.role==='search'&&n.focused&&n.canSet&&n.visible&&!n.value)
      check(fields.length===1,'scope_unconfirmed')
      await action(fields[0],{action:'setText',text:name})
      const field=current.nodes.find(n=>n.role==='search'&&n.value===name&&n.focused)
      check(field&&!current.nodes.some(n=>['sheet','dialog','alert'].includes(n.role)),'field_changed')
      if(current.nodes.some(n=>n.role==='menu')){
        check(current.nodes.some(n=>n.role==='menuItem'&&n.label.includes(name)),'unexpected_menu')
        await action(field,{action:'keypress',keys:['return']})
      }
      const scopes=rejectOverlays(current).nodes.filter(n=>n.role==='radio'&&n.label.includes(id)&&n.visible&&n.canPress)
      check(scopes.length===1,'unknown_scope')
      await action(scopes[0],{action:'press'})
      const paths=(duplicate?['One','Two']:['One']).map(sub=>dir+'/'+sub+'/'+name)
      for(const path of paths)writeFileSync(path,'Skydive isolated sample',{flag:'wx'})
      let indexed=[]
      for(let i=0;i<18;i++){
        await sleep(370)
        current=rejectOverlays(await observe())
        valid(current)
        indexed=execFileSync('/usr/bin/mdfind',['-onlyin',dir,'kMDItemFSName == "'+name+'"'],{encoding:'utf8'}).trim().split('\n').filter(Boolean)
        if(indexed.length===paths.length&&results(current).length===paths.length)break
      }
      const items=results(current)
      report.results=items.length
      report.indexed=indexed.length
      check(current.nodes.some(n=>n.role==='radio'&&n.label.includes(id))&&current.nodes.some(n=>n.role==='search'&&n.value===name),'lost_scope')
      check(items.length===paths.length&&indexed.length===paths.length&&paths.every(p=>indexed.includes(p)),'incomplete')
      if(items.length>1){report.state='ambiguous';continue}
      check(!duplicate&&indexed[0]===paths[0],'wrong_result')
      // The icon can be indexed while Finder is still arranging the results.
      // Wait for two stable observations, then use only the latest ref.
      await sleep(1100,undefined,{signal})
      current=rejectOverlays(await observe())
      valid(current)
      const settled=results(current)
      check(settled.length===1&&settled[0].rect,'unstable_result')
      await sleep(400,undefined,{signal})
      current=rejectOverlays(await observe())
      const final=results(current)
      check(final.length===1&&JSON.stringify(final[0].rect)===JSON.stringify(settled[0].rect)&&
        current.nodes.some(n=>n.role==='radio'&&n.label.includes(id))&&
        current.nodes.some(n=>n.role==='search'&&n.value===name),'unstable_result')
      report.stable=true
      report.before=selection(id,paths[0])
      check(report.before==='empty','preexisting_selection')
      signal.throwIfAborted()
      report.delivery='pid_down'
      report.selections++
      await action(final[0],{action:'keypress',keys:['down']})
      valid(rejectOverlays(current))
      for(let i=0;i<8;i++){
        report.state=selection(id,paths[0])
        if(report.state!=='empty')break
        await sleep(240,undefined,{signal})
      }
      check(report.state==='verified','selection_unverified')
    }finally{
      const source='tell application "Finder"\nset owned to every Finder window whose name contains "'+id+'"\nif (count of owned) is 1 then close (item 1 of owned)\nreturn count of (every Finder window whose name contains "'+id+'")\nend tell'
      report.closed=execFileSync('/usr/bin/osascript',['-e',source],{encoding:'utf8',timeout:4000}).trim()==='0'

      ctx.save()
      if(report.closed){
        for(const path of ['One','Two']){
          const target=dir+'/'+path+'/'+name
          try{
            if(readFileSync(target,'utf8')==='Skydive isolated sample')unlinkSync(target)
          }catch(e){if(e.code!=='ENOENT')throw e}
          try{rmdirSync(dir+'/'+path)}catch(e){if(e.code!=='ENOTEMPTY')throw e}
        }
        try{rmdirSync(dir)}catch(e){if(e.code!=='ENOTEMPTY')throw e}
      }
    }
  }
}
