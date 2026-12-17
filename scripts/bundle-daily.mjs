import {cpSync,mkdirSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {auditPackage,releaseRevision} from '../drivers/pi-computer-use.mjs'
const source=resolve('dist/p6/node_modules/@injaneity/pi-computer-use')
assert.equal(auditPackage(source).revision,releaseRevision)
const target=resolve(process.argv[2])
assert.equal(JSON.parse(readFileSync(resolve(target,'package.json'))).name,'pi-skydive')
const out=resolve(target,'vendor/pi-computer-use')
mkdirSync(resolve(target,'vendor'))
for(const entry of ['LICENSE','package.json','src','extensions','native/macos/bridge.swift','scripts/setup-helper.mjs']){
  cpSync(resolve(source,entry),resolve(out,entry),{recursive:true,errorOnExist:true,force:false})
}
assert.equal(auditPackage(out).revision,releaseRevision)
console.log('PASS pinned backend sources and license bundled')
