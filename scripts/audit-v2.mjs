// Reads an existing pinned source snapshot without loading either setup hook,
// the desktop bridge or native binaries. Only the pure parser and the checked
// declaration block are exercised with synthetic data.
import { readFileSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { tools,auditPackage,releaseRevision } from '../drivers/pi-computer-use.mjs'
import { stripTypeScriptTypes } from 'node:module'
import { parseTree } from '../core/observe.mjs'

const [source='dist/upstream-67e9e2f',file]=process.argv.slice(2)
const audit=auditPackage(source)
const release=audit.revision===releaseRevision
const parser=resolve(source,'src/outline.ts')
// Node refuses runtime type stripping under node_modules.
const outline=await import(release?'data:text/javascript;base64,'+
  Buffer.from(stripTypeScriptTypes(readFileSync(parser,'utf8'))).toString('base64'):pathToFileURL(parser))
const look=outline.parseLookResponse({lookId:'look-1',outline:{
  role:'AXWindow',children:[{role:'AXTextField',title:'项目',value:'蓝色',canSetValue:true,ref:'wire-a'},
    {role:'AXButton',title:'筛选',canPress:true,ref:'wire-b'}]}})
const serialized=outline.serializeOutline(look.parsedOutline)
const {nodes}=parseTree(JSON.parse(JSON.stringify(serialized)))
assert.deepEqual(nodes.map(n=>[n.role,n.ref]),[['window','@e1'],['field','@e2'],['button','@e3']])
assert.equal(nodes[1].canSet,true)
assert.equal(nodes[2].canPress,true)
if(file) {
  const typebox=resolve(homedir(),'.pi/agent/install/releases/1.4.0/node_modules/typebox')
  const {Type}=await import(pathToFileURL(resolve(typebox,'build/index.mjs')))
  const src=readFileSync(resolve(source,'extensions/computer-use.ts'),'utf8')
  const declarations=src.slice(src.indexOf('const stateId ='),src.indexOf(release?'function formatConfigStatus':'const COMPUTER_USE_TOOL_NAMES'))
  const context={Type,defineTool:x=>x}
  for(const [,name] of declarations.matchAll(/execute: (\w+)/g)) context[name]=()=>{throw Error('disabled')}
  const list=release?'[findTool,observeTool,searchUiTool,expandUiTool,inspectUiTool,actTool,readTextTool,waitForTool]':'COMPUTER_USE_TOOLS'
  const definitions=runInNewContext(declarations+'\n'+list,context,{timeout:1000})
  const schemas=Object.fromEntries(tools.map(name=>[name,definitions.find(d=>d.name===name).parameters]))
  assert.equal(schemas.act_ui.properties.actions.maxItems,20)
  writeFileSync(file,JSON.stringify(schemas),{mode:0o600,flag:'wx'})
}
console.log(JSON.stringify({...audit,serializedNodes:nodes.length,schemas:file?tools.length:0,native:false}))
