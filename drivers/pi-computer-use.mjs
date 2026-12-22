import { readFileSync, realpathSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Fault,requireThat } from '../core/policy.mjs'
import { roots,observeFrame,parseTree,safeId,locate } from '../core/observe.mjs'

export const backend = '@injaneity/pi-computer-use'
export const revision = '67e9e2f77643f84605b738a3198048a88e92190e'
export const releaseRevision = '4b8dbd7eaa13328ab1a8a4b55d0be0b077de7d62'
const releaseRuntime='d4f835bcd8c79bbfa50be21b73e672c89af560bba934ffa0987da7f8ca0a48da'
export const version = '0.5.1'
const blobs = {
  "extensions/computer-use.ts": "463293637bd92d5e985daa63eacfd807d6462b72",
  "src/bridge.ts": "cd47b6397764e51168cfc7629e02c2fa24d0183d",
  "src/outline.ts": "229e60450c01b3b22d10c3e5dcfb173458054058",
  "src/config.ts": "5b954f6d14c963a3238ddfaff140f397ede166c2",
  "scripts/setup-helper.mjs": "207c291607fb955f6d3aad1c2d965b619c573d64"
}
export const reads = Object.freeze(['find_roots','observe_ui','search_ui','expand_ui','inspect_ui','read_text'])
export const tools = Object.freeze([...reads,'wait_for','act_ui'])
export const outlineTools=Object.freeze(['search_ui','inspect_ui','expand_ui','read_text','wait_for'])
export const workerTools=(writes,native)=>['find_roots','observe_ui',...(native?outlineTools:[]),...(writes?['act_ui']:[])]
const restricted = new Set([...tools,'launch_browser','navigate_browser','evaluate_browser'])
export function auditPackage(dir) {
  const pkg=JSON.parse(readFileSync(resolve(dir,'package.json'),'utf8'))
  requireThat(pkg.name===backend && pkg.version===version && pkg.license==='MIT' &&
    pkg.scripts?.postinstall==='node scripts/setup-helper.mjs --postinstall','backend_version')
  const entry=readFileSync(resolve(dir,'extensions/computer-use.ts'))
  if(createHash('sha1').update('blob '+entry.length+'\0').update(entry).digest('hex')===
    'eec9992668f0aebc07929bb4b7a570c67981a516') {
    const hash=createHash('sha256')
    const files=['package.json','scripts/setup-helper.mjs','native/macos/bridge.swift']
    for(const folder of ['src','extensions']) {
      const base=resolve(dir,folder)
      for(const item of readdirSync(base,{recursive:true,withFileTypes:true})) {
        requireThat(item.isFile()||item.isDirectory(),'backend_drift')
        if(item.isFile())files.push(folder+item.parentPath.slice(base.length)+'/'+item.name)
      }
    }
    for(const file of files.sort()) {
      hash.update(file+'\0').update(createHash('sha256').update(readFileSync(resolve(dir,file))).digest())
    }
    requireThat(hash.digest('hex')===releaseRuntime,'backend_drift')
    return {backend,version,revision:releaseRevision,files:files.length}
  }
  for(const [path,sha] of Object.entries(blobs)) {
    const data=readFileSync(resolve(dir,path))
    const hash=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
    requireThat(hash===sha,'backend_drift')
  }
  return {backend,version,revision,files:Object.keys(blobs).length}
}
export function diagnose(registered,callable,required=reads) {
  try {
    const entries=required.map(name=>{
      const found=registered.filter(t=>t.name===name)
      requireThat(found.length,'missing_backend')
      requireThat(found.length===1 && !found[0].namespace,'duplicate_tool')
      if(callable) requireThat(callable.filter(t=>t.name===name).length===1,'tool_unavailable')
      return realpathSync(found[0].sourceInfo.path)
    })
    const dir=resolve(entries[0],'../..')
    requireThat(entries.every(p=>p===resolve(dir,'extensions/computer-use.ts')),'wrong_source')
    return {...auditPackage(dir),status:'source_checked',callable:!!callable}
  } catch(e) {return {status:e instanceof Fault?e.message:'unverified_source'}}
}

// Only for a dedicated Pi loadout. A permit covers exactly one nested call.
// No tool name or arbitrary parameters are accepted from model output.
export function interlock() {
  let pending=null,closed=false
  return {
    check(event) {
      if(!restricted.has(event.toolName)) return
      if(!closed && pending && event.parentToolCallId===pending.id && event.toolName===pending.name &&
        isDeepStrictEqual(event.input,pending.input) && !pending.used) {pending.used=true;return}
      return {block:true,reason:'desktop_scope'}
    },
    async invoke(ctx,id,name,input,signal) {
      signal.throwIfAborted()
      requireThat(!closed && !pending && id && tools.includes(name),'desktop_scope')
      const permit=pending={id,name,input:structuredClone(input),used:false}
      try {
        const result=await ctx.executeTool(name,input,{signal})
        requireThat(permit.used,'missing_call_hook')
        return result
      } finally { if(pending===permit) pending=null }
    },
    shutdown(){closed=true;pending=null}
  }
}

export function createBackend(invoke,{allowWrites=false,allowCapture=false,clock=()=>performance.now(),sourceRevision=revision}={}) {
  requireThat([revision,releaseRevision].includes(sourceRevision),'backend_drift')
  let current,root,closed=false,sequence=0
  const seen=new Set(), counts={reads:0,writes:0}
  const valid=frame=>requireThat(!closed && frame && frame===current,'stale_state')
  async function call(name,args,signal) {
    signal.throwIfAborted()
    requireThat(!closed && tools.includes(name),'stopped')
    if(name==='act_ui') {
      requireThat(allowWrites && allowCapture,'write_disabled')
      counts.writes++
    } else {
      if(['wait_for','search_ui','expand_ui'].includes(name)) requireThat(allowCapture,'capture_disabled')
      counts.reads++
    }
    const ticket=++sequence
    const result=await invoke(name,args,signal)
    signal.throwIfAborted()
    requireThat(!closed && ticket===sequence,'stale_state')
    requireThat(result?.isError===false && result.result?.details?.tool===name,'backend_error')
    requireThat(allowCapture || (!result.result.details.imageReason &&
      !result.result.content?.some(c=>c.type==='image')),'unexpected_image')
    return result.result.details
  }
  function accept(d,prior) {
    const frame=observeFrame(d,root,prior,clock)
    requireThat(!seen.has(frame.id),'stale_state')
    seen.add(frame.id)
    root=frame.root
    return current=frame
  }
  async function observe(signal) {
    requireThat(root,'not_bound')
    const prior=current
    current=undefined
    const args={root:root.ref,mode:'semantic'}
    if(sourceRevision===revision)args.detail='outline'
    return accept(await call('observe_ui',args,signal),prior)
  }
  let candidates=[]
  return {
    counts, observe,
    async find(query,signal) {
      current=root=undefined
      candidates=[]
      candidates=roots(await call('find_roots',query,signal),query)
      return candidates.slice()
    },
    async bind(selected,signal) {
      requireThat(candidates.includes(selected) && selected.available,'unavailable_window')
      candidates=[]
      root=selected
      return observe(signal)
    },
    async inspect(frame,node,signal,depth) {
      valid(frame)
      requireThat(frame.nodes.includes(node),'stale_ref')
      const args={stateId:frame.id,ref:node.ref}
      if(depth!=null) {
        requireThat(Number.isInteger(depth)&&depth>=1&&depth<=8,'invalid_depth')
        args.depth=depth
      }
      const d=await call(depth?'expand_ui':'inspect_ui',args,signal)
      requireThat(d.stateId===frame.id && d.target?.ref===node.ref,'stale_ref')
      return d.target
    },
    async search(frame,text,signal) {
      valid(frame)
      const d=await call('search_ui',{stateId:frame.id,text},signal)
      requireThat(d.stateId===frame.id && Array.isArray(d.matches) && !d.hasMore &&
        d.totalMatches===d.matches.length,'incomplete_search')
      return d.matches.map(m=>{
        const node=frame.nodes.find(n=>n.ref===m.ref)
        requireThat(node,'stale_ref')
        return node
      })
    },
    async readText(frame,source,signal) {
      valid(frame)
      const historical=typeof source==='string' && /^@o\d+$/.test(source)
      requireThat(historical||frame.nodes.includes(source),'stale_ref')
      const ref=historical?source:source.ref
      let offset=0,total,text=''
      for(let i=0;i<32;i++) {
        valid(frame)
        const d=await call('read_text',{ref,offset,...(historical?{}:{stateId:frame.id})},signal)
        // Stored @o output counts bytes. AX text pages count Unicode scalars.
        const size=historical?d.totalBytes:d.totalChars
        requireThat(d.ref===ref && d.offset===offset && typeof d.text==='string' &&
          typeof d.hasMore==='boolean' && (total===undefined||size===total),'bad_page')
        total=size
        const count=historical?Buffer.byteLength(d.text):Array.from(d.text).length
        if(historical) requireThat(count===d.limit && Number.isSafeInteger(total),'bad_page')
        requireThat((count>0||!d.hasMore) && offset+count<=65536,'truncated')
        offset+=count;text+=d.text
        if(!d.hasMore) {
          requireThat((!historical||d.complete===true) && d.complete!==false && (total===undefined||total===offset),'truncated')
          return {text,historical,stateId:historical?null:frame.id}
        }
      }
      throw new Fault('truncated')
    },
    async wait(frame,condition,signal,target) {
      valid(frame)
      if(!allowCapture || sourceRevision===releaseRevision) {
        // Upstream wait_for uses automatic images. Stay on the semantic route.
        const until=clock()+Math.min(3000,condition.timeoutMs)
        for(let i=0;i<12 && clock()<until;i++) {
          await sleep(180,undefined,{signal})
          const next=await observe(signal)
          const node=locate(next,target??{role:'text',label:condition.text},true)
          if(!!node===(condition.until==='present') && clock()<=until) return next
        }
        throw new Fault('wait_timeout')
      }
      current=undefined
      const d=await call('wait_for',{stateId:frame.id,...condition},signal)
      requireThat(d.baseStateId===frame.id && safeId(d.stateId) && !seen.has(d.stateId),'stale_state')
      requireThat(d.found===true && !d.timedOut && !!d.gone===(condition.until==='absent'),'wait_timeout')
      parseTree(d.outline)
      seen.add(d.stateId)
      // A wait target is a search match, not a window identity. Re-observe the bound window.
      return observe(signal)
    },
    async act(frame,node,action,signal,expect) {
      valid(frame)
      const age=clock()-frame.at
      requireThat(frame.complete && frame.nodes.includes(node) && node.visible &&
        action.ref===node.ref && age>=0 && age<2000,'stale_ref')
      const allowed=(...extra)=>Object.keys(action).every(k=>['action','ref',...extra].includes(k))
      const delta=[action.scrollX??0,action.scrollY??0]
      requireThat((action.action==='press' && node.canPress && allowed()) ||
        (action.action==='setText' && node.canSet && typeof action.text==='string' &&
          action.text.length<=65536 && !action.text.includes('\0') && allowed('text')) ||
        (action.action==='scroll' && node.canScroll && allowed('scrollX','scrollY') &&
          delta.every(v=>Number.isFinite(v) && Math.abs(v)<=800) && delta.some(Boolean)),'unsupported_action')
      current=undefined
      const d=await call('act_ui',{stateId:frame.id,actions:[action],...(expect?{expect}:{})},signal)
      const x=d.execution
      requireThat(d.status==='ok' && x?.outcome==='worked' && !x.error &&
        (x.actionCount==null||x.actionCount===1) && !x.backgroundAttempt &&
        (!expect||x.verification?.status==='verified') &&
        (!x.verification||x.verification.status==='verified'),'unverified_action')
      return accept(d,frame)
    },
    close(){closed=true;sequence++;current=root=undefined;candidates=[];seen.clear()}
  }
}
