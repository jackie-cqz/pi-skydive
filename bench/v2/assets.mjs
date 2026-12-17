import { mkdtemp,mkdir,readFile,readdir,writeFile,lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { requireThat } from '../../core/policy.mjs'
import { verifyBookmark } from '../../core/office.mjs'

const files={
  '观察.txt':'十月报告\r\n观察 12 次\r\n待整理\r\n尾注\r\n',
  '统计.csv':'品种,数量,单位\r\n牡丹,4,株\r\n芍药,7,株\r\n',
  '订单A.csv':'order,currency,amount\nA-23,CNY,42.60\nA-17,USD,72.13\nA-49,CNY,12.60\n',
  '订单B.csv':'order,currency,amount\nA-49,CNY,12.62\nA-23,CNY,42.60\n',
  '交接单.txt':'',
  '离线资料/春季项目.txt':'one\n','其他目录/春季项目.txt':'two\n',
  '导入书签.html':'<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<meta charset="utf-8">\n<title>测试收藏</title>\n<h1>测试收藏</h1>\n<dl><p>\n<dt><h3>离线资料</h3>\n<dl><p>\n<dt><a href="https://example.invalid/items/16">春季项目</a>\n<dt><a href="https://example.invalid/17">其他</a>\n</dl><p>\n</dl><p>\n'
}
const outcomes={
  document:{'观察.txt':'十月报告\r\n观察 17 次\r\n已归档\r\n尾注\r\n'},
  sheet:{'统计.csv':'品种,数量,单位\r\n牡丹,4,株\r\n芍药,10,株\r\n'},
  reconcile:{'交接单.txt':'A-17 | USD | 72.13 | 缺失 | 待核对\nA-49 | CNY | 12.60 | 12.62 | -0.02'}
}
export async function prepare(base=tmpdir()) {
  const root=await mkdtemp(join(base,'skydive-lab-'))
  for(const name of ['离线资料','其他目录'])await mkdir(join(root,name),{mode:0o700})
  for(const [name,body] of Object.entries(files))await writeFile(join(root,name),body,{flag:'wx',mode:0o600})
  return root
}

export async function judgeFiles(root,task) {
  requireThat(Object.hasOwn(outcomes,task) && !(await lstat(root)).isSymbolicLink(),'invalid_trial')
  const expected={...files,...outcomes[task]}
  const list=await readdir(root,{recursive:true,withFileTypes:true})
  requireThat(list.length===Object.keys(expected).length+2 && list.every(x=>!x.isSymbolicLink()),'unexpected_file')
  for(const [name,body] of Object.entries(expected)) {
    const path=join(root,name)
    if(!(await lstat(path)).isFile() || !isDeepStrictEqual(await readFile(path),Buffer.from(body)))return false
  }
  return true
}

export async function judgeBookmarkFiles(before,after) {
  const data=await Promise.all([before,after].map(async path=>JSON.parse(await readFile(path,'utf8'))))
  return verifyBookmark(...data,{folder:'离线资料',old:'春季项目',value:'夏季项目'})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [op,a,b]=process.argv.slice(2)
  if(op==='prepare')console.log(await prepare())
  else if(op==='judge'||op==='bookmarks') {
    const ok=op==='judge'?await judgeFiles(a,b):await judgeBookmarkFiles(a,b)
    console.log(ok?'PASS':'FAIL')
    if(!ok)process.exitCode=1
  } else throw Error('Use prepare, judge <dir> <task>, or bookmarks <before> <after>')
}
