import { requireThat } from './policy.mjs'

export const safeId = v => typeof v==='string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(v)
export const normal = s => s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()
const plain = s => typeof s==='string' && s.length<=65536
const positive = i => Number.isSafeInteger(i) && i>0
export const rootKey = w => JSON.stringify([w.bundleId,w.pid,w.windowId,w.nativeWindowRef??null])
const element = s=>typeof s==='string' && /^@e\d+$/.test(s)
const roles = {statictext:'text',textfield:'field',textarea:'document',searchfield:'search',checkbox:'check',
  switch:'check',listitem:'row',menuitem:'menuItem',heading:'text',combobox:'combo',radiobutton:'radio'}
const sensitive = /password|securetext|密码|验证码|token|secret|passcode|private key|api[ _-]?key|信用卡|支付|转账/i

export function roots(details,query) {
  const {windows,totalMatches,returned,hasMore} = details
  requireThat(Array.isArray(windows) && windows.length<=12 && returned===windows.length &&
    totalMatches===returned && hasMore===false,'incomplete_roots')
  const ids = new Set(), refs = new Set()
  return windows.map(w=>{
    requireThat(w && positive(w.pid) && positive(w.windowId) && /^@r\d+$/.test(w.windowRef) &&
      safeId(w.bundleId) && plain(w.app) && plain(w.windowTitle) &&
      ['window','menu','sheet','dialog','popover'].includes(w.kind) &&
      (!query.kind || w.kind===query.kind) && (!query.bundleId || w.bundleId===query.bundleId) &&
      (!query.app || normal(w.app)===normal(query.app)) && (!query.pid || w.pid===query.pid),'invalid_root')
    const id=rootKey(w)
    requireThat(!ids.has(id) && !refs.has(w.windowRef),'ambiguous_root')
    ids.add(id);refs.add(w.windowRef)
    return Object.freeze({pid:w.pid,windowId:w.windowId,bundleId:w.bundleId,kind:w.kind,ref:w.windowRef,
      nativeWindowRef:w.nativeWindowRef,app:w.app,title:w.windowTitle,
      available:w.isMinimized===false && w.isOnscreen===true && w.browserUseAllowed!==false &&
        w.pairing?.confidence!=='low' && (w.kind!=='window'||(w.isModal===false && !w.sheetCount))})
  })
}

// Only the full serialized tree is used for uniqueness. A folded rendering or a
// ranked result cannot prove that another item of the same name is absent.
export function parseTree(outline) {
  requireThat(outline?.root,'no_outline')
  const nodes=[], refs=new Set(), stack=[[outline.root,null,0]]
  let complete=true
  while(stack.length) {
    const [n,parent,depth]=stack.pop()
    requireThat(nodes.length<4000 && depth<=60 && n && element(n.ref) && !refs.has(n.ref) &&
      plain(n.role) && n.role && Array.isArray(n.children) && n.children.length+stack.length<=4000 &&
      [n.title,n.value,n.description,n.identifier,n.subrole].every(plain) &&
      [n.truncated,n.pictureOnly,n.offscreen].every(x=>typeof x==='boolean'),'malformed_outline')
    requireThat(![n.role,n.subrole,n.title,n.description,n.identifier].some(x=>sensitive.test(x)),'protected_control')
    refs.add(n.ref)
    if(n.truncated || n.pictureOnly) complete=false
    const roleName=normal(n.subrole==='AXSearchField'?'searchfield':n.role).replace(/^ax/,'').replace(/[ _-]/g,'')
    const role=roles[roleName]??roleName
    requireThat(!['AXSystemDialog','AXDialog'].includes(n.subrole)||role==='dialog','unexpected_overlay')
    const label=n.title||n.description||(role==='text'?n.value:'')
    const node=Object.freeze({ref:n.ref,role,label,value:n.value,identifier:n.identifier,parent,
      canSet:n.canSetValue===true,canPress:n.canPress===true,canScroll:n.canScroll===true,
      visible:!n.offscreen && !n.pictureOnly && parent?.visible!==false,
      editableAncestor:!!parent && (parent.editableAncestor||['field','document','search','combo','cell'].includes(parent.role)),
      focused:n.focused===true,rect:n.rect})
    nodes.push(node)
    for(let i=n.children.length-1;i>=0;i--) stack.push([n.children[i],node,depth+1])
  }
  return {nodes:Object.freeze(nodes),complete}
}

export function observeFrame(details,root,previous,clock=performance.now.bind(performance)) {
  const {capture,target,view,status,baseStateId}=details
  requireThat(status==='ok' && details.kind!=='browser_page' && safeId(capture?.stateId) &&
    ['full','diff'].includes(view),'invalid_capture')
  // 0.5.1 may issue a fresh @r on each resolution. It is a locator,
  // never proof of identity. Keep the selected PID, window ID and native ref.
  requireThat(target && rootKey(target)===rootKey(root) && /^@r\d+$/.test(target.windowRef),'target_changed')
  if(target.windowRef!==root.ref) root=Object.freeze({...root,ref:target.windowRef})
  requireThat(!previous || previous.id!==capture.stateId,'stale_state')
  if(view==='diff') requireThat(previous && previous.id===baseStateId,'stale_base')
  const {nodes,complete}=parseTree(details.outline)
  return Object.freeze({id:capture.stateId,root,nodes,complete,at:clock(),view,
    changeCount:Array.isArray(details.changes)?details.changes.length:0,
    geometry:{width:capture.width,height:capture.height,scale:capture.scaleFactor,space:capture.coordinateSpace}})
}

export function matches(frame,target) {
  requireThat(frame.complete,'truncated')
  return frame.nodes.filter(n=>n.role===target.role && normal(n.label)===normal(target.label) &&
    (!target.parent || normal(n.parent?.label??'')===normal(target.parent)) &&
    !(n.role==='text' && n.editableAncestor))
}

export function locate(frame,target,optional=false) {
  const list=matches(frame,target)
  requireThat(list.length<=1,'ambiguous')
  requireThat(optional||list.length===1,'missing_target')
  if(list.length) requireThat(list[0].visible,'hidden_target')
  return list[0]
}

export function rejectOverlays(frame) {
  requireThat(!frame.nodes.some(n=>['sheet','dialog','menu','popover','drawer','alert'].includes(n.role)),
    'unexpected_overlay')
  return frame
}
