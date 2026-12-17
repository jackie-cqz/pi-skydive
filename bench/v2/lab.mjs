import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const page=readFileSync(new URL('../../fixtures/v2/index.html',import.meta.url))
const js=readFileSync(new URL('../../fixtures/v2/lab.js',import.meta.url))
export function lab({loseReceipt=false}={}) {
  const state={values:[],attempts:0,submissions:0,clicks:0,hits:0,
    items:['海岸','林地','湿地'].map(label=>({label,value:'1'}))}
  function route(method,path,body={}) {
    if(method==='GET'&&path==='/')return [200,page,'text/html']
    if(method==='GET'&&path==='/lab.js')return [200,js,'text/javascript']
    if(method==='GET'&&path==='/state')return [200,structuredClone(state)]
    if(method!=='POST'||!body||typeof body!=='object')return [400,{}]
    if(path==='/submit') {
      state.attempts++
      if(state.submissions)return [409,{}]
      if(!Array.isArray(body.values)||body.values.length!==2||
        !body.values.every(s=>typeof s==='string'&&/^[\p{L}\p{N} -]{1,24}$/u.test(s)))return [400,{}]
      state.values=[...body.values];state.submissions++
      return loseReceipt?[503,{}]:[200,{accepted:true}]
    }
    if(path==='/check') {
      const row=state.items.find(x=>x.label===body.label)
      if(!row || !['0','1'].includes(body.value))return [400,{}]
      state.checkWrites=(state.checkWrites??0)+1
      row.value=body.value
      return [200,{accepted:true}]
    }
    if(path==='/canvas'&&Number.isFinite(body.x)&&Number.isFinite(body.y)) {
      const hit=Math.hypot(body.x-280,body.y-75)<=32
      state.clicks++
      if(hit)state.hits++
      return [200,{hit}]
    }
    return [404,{}]
  }
  return {route,read:()=>structuredClone(state)}
}

// Bind only on an explicit CLI invocation. A fresh URL scopes each trial.
export function serve(options) {
  const fixture=lab(options),key=randomBytes(16).toString('hex')
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    if(req.headers.host!==host || (req.method==='POST' &&
      (req.headers.origin!=='http://'+host || req.headers['content-type']!=='application/json'))) {
      res.writeHead(403).end();return
    }
    if(req.url==='/'+key) {
      res.setHeader('Set-Cookie','trial='+key+'; Path=/; HttpOnly; SameSite=Strict')
      res.writeHead(303,{Location:'/'}).end();return
    }
    if(!req.headers.cookie?.split('; ').includes('trial='+key)){res.writeHead(403).end();return}
    try {
      let data=''
      req.setEncoding('utf8')
      for await(const part of req) {
        data+=part
        if(data.length>2048){res.writeHead(413).end();return}
      }
      const [status,result,type='application/json']=fixture.route(req.method,req.url,data?JSON.parse(data):{})
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8'}).end(Buffer.isBuffer(result)?result:JSON.stringify(result))
    } catch {res.writeHead(400).end()}
  })
  const url=()=>'http://127.0.0.1:'+server.address().port+'/'+key
  server.listen(0,'127.0.0.1',()=>{if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)console.log(url())})
  return {server,url,read:fixture.read}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)serve()
