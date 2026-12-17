import { createHash } from 'node:crypto'
import { requireThat } from './policy.mjs'

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function textDiff(source,edits) {
  requireThat(source?.type==='text/plain' && source.complete===true && typeof source.body==='string' &&
    source.body.length<=65536 && !source.body.includes('\0'),'unsafe_document')
  requireThat(Array.isArray(edits) && edits.length>=1 && edits.length<=32,'invalid_changes')
  const lines=source.body.split(/(\r\n|\n|\r)/)
  const seen=new Set()
  const changes=edits.map(({old,value})=>{
    requireThat([old,value].every(s=>typeof s==='string' && s && !/[\r\n\0]/.test(s)) && old!==value,'invalid_line')
    const i=lines.indexOf(old)
    requireThat(i>=0 && i%2===0 && i===lines.lastIndexOf(old) && !seen.has(i),'ambiguous_line')
    seen.add(i)
    return {line:i/2+1,old,value}
  })
  for(const change of changes) lines[(change.line-1)*2]=change.value
  return {changes,body:lines.join(''),before:digest(source)}
}

export function editGrid(grid,{book,sheet,address,old,value}) {
  requireThat(grid?.complete===true && grid.book===book && grid.sheet===sheet && grid.selection===address &&
    /^[A-Z]{1,3}[1-9]\d{0,5}$/.test(address) && Array.isArray(grid.cells),'wrong_grid')
  const addresses = new Set()
  for(const cell of grid.cells) {
    requireThat(!addresses.has(cell.address),'duplicate_cell')
    addresses.add(cell.address)
  }
  const i=grid.cells.findIndex(c=>c.address===address)
  requireThat(i>=0 && !grid.cells[i].formula && typeof old==='string' && grid.cells[i].value===old,'wrong_cell')
  requireThat(typeof value==='string' && value.trim() && !/^[=+@-]|[\p{Cc}\p{Cf}]/u.test(value.normalize('NFKC').trim()),'unsafe_constant')
  const result=structuredClone(grid)
  result.cells[i].value=value
  return result
}

function money(raw) {
  requireThat(typeof raw==='string' && /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,2})?$/.test(raw),'invalid_amount')
  const [whole,fraction='']=raw.replace(/^-/,'').split('.')
  return (BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')))*(raw.startsWith('-')?-1n:1n)
}
function amount(v) {
  const abs=v<0n?-v:v
  return (v<0n?'-':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0')
}

// The source identities and versions are independent of backend state IDs.
export function reconcile(a,b) {
  requireThat(a.id!==b.id && a.id && b.id && a.version && b.version,'source_identity')
  const index=source=>{
    requireThat(source.complete===true && Array.isArray(source.rows) && source.rows.length<=2000,'incomplete_source')
    const map=new Map()
    for(const {order,currency,value} of source.rows) {
      requireThat(typeof order==='string' && /^[A-Za-z0-9_-]{1,48}$/.test(order) && !map.has(order),'invalid_order')
      requireThat(['CNY','USD','EUR','GBP'].includes(currency),'unsupported_currency')
      map.set(order,{currency,cents:money(value)})
    }
    return map
  }
  const left=index(a),right=index(b),lines=[]
  for(const key of [...new Set([...left.keys(),...right.keys()])].sort()) {
    const l=left.get(key),r=right.get(key)
    requireThat(!l||!r||l.currency===r.currency,'currency_conflict')
    if(l?.cents===r?.cents)continue
    lines.push([key,(l??r).currency,l?amount(l.cents):'缺失',r?amount(r.cents):'缺失',
      l&&r?amount(l.cents-r.cents):'待核对'].join(' | '))
  }
  return {sources:digest([a,b]),body:lines.join('\n')||'无差异',differences:lines.length}
}

export function verifySources(summary,a,b) {
  requireThat(summary.sources===digest([a,b]),'source_changed')
}

// Keep other bookmarks, object IDs, folder membership and exact URLs in the
// independent verdict. Ignore unrelated file-level browser timestamps.
function bookmarkTree(data) {
  const rows=[],ids=new Set()
  function visit(n,path,depth,root) {
    requireThat(depth<40 && n && typeof n.name==='string' && typeof n.id==='string' && n.id && !ids.has(n.id),'bad_bookmarks')
    ids.add(n.id)
    if(n.type==='folder') {
      requireThat(Array.isArray(n.children),'bad_bookmarks')
      rows.push({type:n.type,id:n.id,path,name:n.name,root})
      n.children.forEach(child=>visit(child,[...path,[n.id,n.name]],depth+1,root))
    } else {
      requireThat(n.type==='url' && typeof n.url==='string','bad_bookmarks')
      rows.push({type:n.type,id:n.id,path,name:n.name,url:n.url,root})
    }
  }
  requireThat(data?.roots && typeof data.roots==='object' && !Array.isArray(data.roots),'bad_bookmarks')
  for(const key of Object.keys(data.roots).sort())visit(data.roots[key],[],0,key)
  return rows
}

export function bookmarkRows(data) {
  return bookmarkTree(data).filter(r=>r.type==='url').map(({id,path,name,url})=>({id,path,name,url}))
}

export function bookmarkChange(before,{folder,old,value}) {
  const rows=bookmarkTree(before)
  const folders=rows.filter(r=>r.type==='folder' && r.name===folder)
  requireThat(folders.length===1 && value!==old,'ambiguous_bookmark')
  const children=rows.filter(r=>r.path.at(-1)?.[0]===folders[0].id)
  const targets=children.filter(r=>r.name===old)
  requireThat(targets.length===1 && targets[0].type==='url' &&
    !children.some(r=>r.name===value),'ambiguous_bookmark')
  const [target]=targets
  target.name=value
  return {recordId:target.id,urlDigest:digest(target.url),expected:digest(rows)}
}

export function verifyBookmark(before,after,request) {
  requireThat(bookmarkChange(before,request).expected===digest(bookmarkTree(after)),'bookmark_mismatch')
  return true
}
