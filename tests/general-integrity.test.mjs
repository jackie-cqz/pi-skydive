import assert from 'node:assert/strict'
import test from 'node:test'
import {generalFixture} from '../bench/v3/general-fixture.mjs'
import {dailySettings} from '../core/trace.mjs'
import {lookupRequest} from '../core/visual-run.mjs'
import {executeHint,taskScope} from '../core/task-scope.mjs'
import {mediaChoices} from '../core/task-media.mjs'
import {Fault} from '../core/policy.mjs'
import {hasResults} from '../core/playback.mjs'

async function run(opts){
  const t=generalFixture(opts)
  try{return await t.run()}finally{await t.flow.stop()}
}
test('daily policy, fallback and invalid configs preserve explicit overrides',async()=>{
  assert.equal(dailySettings({}).general,'batch')
  assert.equal(dailySettings({}).continuousMedia,true)
  for(const opt of [{PI_SKYDIVE_REUSE:'off'},{PI_SKYDIVE_MEDIA:'off'},{PI_SKYDIVE_GENERAL:'shadow'},
    {PI_SKYDIVE_GENERAL:'stream'},{PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_GENERAL:'batch'}])
    assert.equal(dailySettings(opt).continuousMedia,undefined)
  assert.equal(dailySettings({PI_SKYDIVE_GENERAL:'off'}).general,undefined)
  assert.equal(dailySettings({PI_SKYDIVE_PLAN:'step',PI_SKYDIVE_GENERAL:'batch'}).general,undefined)
  assert.equal(dailySettings({PI_SKYDIVE_GENERAL:'bad'}).plan,'step')
  const {flow}=generalFixture()
  await flow.disable('reuse')
  assert.equal(flow.config.general,'batch')
  await flow.disable('plan')
  assert.equal(flow.config.general,undefined)
  assert.equal(flow.config.plan,'step')
})
test('only the user turn is narrowed and provider formats preserve the app literal',()=>{
  const s='在资料库的工作目录选中「项目手册」，告诉我修改时间，别打开文件。'
  assert.equal(executeHint(s).appHint,'资料库')
  assert.equal(executeHint('解释一下这句话 '+s),undefined)
  for(const [tool,input] of [[{type:'function',function:{name:'dive_task',parameters:{}}},false],
      [{name:'dive_task',input_schema:{}},false],[{type:'function',name:'dive_task',parameters:{}},true]]){
    const key=input?'input':'messages'
    const body={tools:[tool],[key]:[{role:'user',content:s}]}
    const fixed=lookupRequest(body,true,true).tools[0]
    const schema=fixed.function?.parameters??fixed.input_schema??fixed.parameters
    assert.deepEqual(schema.properties.op.enum,['execute'])
    assert.deepEqual(schema.properties.appHint.enum,['资料库'])
    assert.equal(lookupRequest({...body,[key]:[{role:'tool',content:s}]},true,true),undefined)
  }
})
test('wrong title, partial subject, wrong record and a property name posing as a target cannot be used',async()=>{
  for(const userText of ['在 Shelf 的「Other」窗口里选中工作目录里的「项目手册」，查看修改时间',
    '在 Shelf 选中工作目录的项目手册新版，查看修改时间','在 Shelf 选中工作目录的「其他」，查看项目手册']){
    const {state,details}=await run({opened:true,userText})
    assert.notEqual(details.state,'verified')
    assert.deepEqual(state.history,[])
  }
  const wrong=await run({fault:'wrong_detail',selected:true,opened:true})
  assert.notEqual(wrong.details.state,'verified')
  assert.equal(wrong.correct,undefined)
})
test('receivers may present different controls for the same intent and reveal an implicit detail entry',async()=>{
  for(const menu of [false,true]){
    const out=await run({family:'form',menu,variant:true})
    assert.ok(out.ok,JSON.stringify(out.details))
    assert.equal(out.details.modelRequests,menu?2:0)
  }
  const r=await run({family:'detail',userText:'在 Shelf 中，分类填成「蓝组」，然后查看详情页的修改时间'})
  assert.ok(r.ok)
  const last=JSON.parse(r.payloads.at(-1).messages[0].content)
  assert.deepEqual(last.changes.verified,['g1'])
  assert.ok(last.changes.roles.some(([role,delta])=>role==='TextField'&&delta===-1))
})
test('screen scale can change between AX and visual, a moved control cannot',async()=>{
  for(const drift of [false,true]){
    const out=await run({family:'form',menu:true,mutate(f){
      if(!f.visual)return
      f.size=f.size.map(x=>x*2)
      for(const n of f.nodes)n.box=n.box.map(x=>x*2)
      if(drift)f.nodes.at(-1).box[0]++
    }})
    assert.equal(out.ok,!drift)
    if(drift)assert.equal(out.state.history.length,0)
  }
})
test('separate result surfaces require an exact current, owned echo',async()=>{
  const good=await run({family:'media',popup:true})
  assert.ok(good.ok)
  for(const mutate of [f=>{if(f.popup)delete f.caret.exposed},f=>{if(f.popup)f.popup.rows.push({...f.popup.rows[0]})},
    f=>{if(f.popup)f.popup.rows.push({ref:'@p2',text:'广告',box:[20,55,50,20]})}]){
    const bad=await run({family:'media',popup:true,mutate})
    assert.deepEqual(bad.state.history,['click','visualType'])
    assert.notEqual(bad.details.state,'verified')
  }
})
test('artist must match both the in-row evidence and the advancing footer',()=>{
  const task=taskScope('在 Shelf 中，搜索「甲」的「星空」并播放','Shelf')
  const word=(text,y)=>({text,box:[20,y,50,20]})
  const f={size:[640,480],visual:true,nodes:[{ocr:[word('星空',30),word('星空',190),word('乙',190),word('星空',245),word('甲',245)]}],
    footer:[0,1].map(i=>({words:[word('星空',430),word('乙',430)],bars:[[404,4,40+5*i]]}))}
  const facts=new Map(),offers=[]
  const footer=f.footer
  delete f.footer
  mediaChoices(f,task,{},(...args)=>offers.push(args),facts)
  f.footer=footer
  assert.equal(facts.size,0)
  assert.equal(offers[0][3].box[1],245)
  mediaChoices(f,task,{},()=>{},facts)
  assert.equal(facts.size,0)
  for(const sample of f.footer)sample.words[1].text='甲'
  mediaChoices(f,task,{},()=>assert.fail(),facts)
  assert.ok(facts.has('g1'))
})
test('visual relocation requires stable local pixels and bounded OCR jitter',async()=>{
  for(const [shift,changed,ok] of [[2,false,true],[2,true,false],[35,false,false]]){
    let reads=0
    const outcome=await run({family:'media',mutate(f,state){
      if(state.stage!==3||!f.visual)return
      const row=f.nodes[0].ocr.find(n=>n.box[1]===180)
      if(row&&reads++>1)row.box[0]+=shift
    },tiles:()=>Array(80).fill(changed&&reads>2?'changed':'ok')})
    assert.equal(outcome.ok,ok,JSON.stringify(outcome.details))
    assert.equal(outcome.state.history.filter(x=>x==='visualType').length,1)
    assert.equal(outcome.state.history.filter(x=>x==='click').length,ok?2:1)
  }
})
test('no shortcut opens a write connection when shadowing or when terminal evidence is missing',async()=>{
  const shadow=await run({family:'form',mode:'shadow'})
  assert.ok(shadow.state.access.every(([w,d])=>!w&&!d))
  assert.equal(shadow.details.reason,'shadow_only')
  const absent=await run({family:'detail',mutate(f,state){
    if(state.advanced)f.nodes=f.nodes.filter(n=>n.role!=='StaticText')
  }})
  assert.equal(absent.details.state,'unverified')
  assert.deepEqual(absent.state.history,['setText','press'])
  assert.equal(absent.details.unknown,1)
})
test('a changed document or a sibling replacement blocks a stale ticket',async()=>{
  const t=generalFixture({opened:true,mutate(f,s){if(s.reads===2)f.root.title='New document'}})
  try{
    const {details}=await t.run()
    assert.notEqual(details.state,'verified')
    assert.equal(t.state.history.length,0)
  }finally{await t.flow.stop()}
})

test('a missing preflight entry allows only one read on the same window, never a new subject',async()=>{
  for(const fault of ['transient','persistent','replacement']){
    const r=await run({fault})
    assert.equal(r.ok,fault==='transient',JSON.stringify(r.details))
    assert.deepEqual(r.state.history,r.ok?['press','press']:[])
    if(!r.ok)assert.equal(r.state.lookups,3)
  }
})
test('only read steps may follow a spent action budget, with per-goal evidence',async()=>{
  const result=await run({family:'detail',raw:{limits:{writes:2}}})
  assert.ok(result.ok,JSON.stringify(result.details))
  assert.deepEqual(result.details.outcomes.map(g=>g.status),['verified','verified'])
  const ready=await run({selected:true,opened:true})
  assert.deepEqual(ready.details.outcomes.map(g=>g.status),['already','already'])
  const lost=await run({fault:'lost'})
  assert.deepEqual(lost.details.outcomes.map(g=>g.status),['unknown','blocked'])
  const miss=await run({mutate(f){f.nodes=f.nodes.slice(0,1)}})
  assert.equal(miss.details.route,'handoff')
  assert.deepEqual(miss.state.history,[])
})
test('app activation is scoped before launch, user prohibitions survive quoted operands',async()=>{
  assert.equal(executeHint('打开示例并搜索「蓝天」并播放').appHint,'示例')
  assert.equal(executeHint('只讨论如何打开示例并搜索「蓝天」并播放'),undefined)
  for(const opts of [{raw:{limits:{writes:10}}},{userText:'打开Shelf，只搜索「蓝天」并播放'},
    {userText:'打开Shelf，不要搜索「蓝天」并播放'}]){
    const r=await run({...opts,family:'media'})
    assert.equal(r.state.launches,0)
    assert.equal(r.state.history.length,0)
  }
})

test('held-out outlines, headings and menus use the same evidence rules',async()=>{
  const {families,holdout}=await import('../bench/v3/general.mjs')
  for(const family of families)for(let index=0;index<30;index++){
    const out=await run({family,index,...holdout(family,index)})
    assert.ok(out.ok,JSON.stringify({family,index,reason:out.details.reason}))
  }
})
test('a missed playback sample can only trigger a fresh read, never another click',async()=>{
  for(const miss of ['initial','final','permanent']){
    let n=0
    const out=await run({family:'media',playing:true,mutate(f){
      if(!f.footer)return
      n++
      if(miss==='permanent'||n===(miss==='initial'?1:2))f.footer[1].bars[0][2]=4
    }})
    assert.equal(out.ok,miss!=='permanent')
    assert.ok(out.state.access.every(([w,d])=>!w&&!d))
    assert.equal(out.state.history.length,0)
    assert.equal(out.details.modelRequests,0)
    if(!out.ok)assert.equal(out.details.reason,'playback_unconfirmed')
  }
})


test('paired title brackets and reversed verb order use the installed execute route',async()=>{
  for(const text of ['打开Shelf，搜索并播放《蓝天》。','请打开Shelf，查找《蓝天》然后播放。',
    'Open Shelf, search and play "蓝天".','打开Shelf，搜索并播放蓝天']){
    const hint=executeHint(text)
    assert.equal(hint?.appHint,'Shelf')
    const r=await run({family:'media',userText:text,fault:'activating'})
    assert.ok(r.ok,JSON.stringify(r.details))
    assert.equal(r.state.launches,1)
    assert.equal(r.details.playback.end,7)
  }
  for(const text of ['不要搜索并播放《蓝天》','只搜索并播放《蓝天》','搜索并播放《蓝天」','搜索并播放《蓝天》，然后购买']){
    const r=await run({family:'media',userText:'打开Shelf，'+text})
    assert.equal(r.state.launches,0)
    assert.deepEqual(r.state.history,[])
  }
})

test('identical rows cannot override active playback or authorize guessing a row',async()=>{
  for(const mode of ['batch','stream']){
    const opts={family:'media',fault:'duplicate',mode}
    const active=await run({...opts,playing:true})
    assert.ok(active.ok)
    assert.equal(active.details.modelRequests,0)
    assert.deepEqual(active.state.history,[])
    const paused=await run({...opts,paused:true})
    assert.ok(paused.ok,JSON.stringify(paused.details))
    assert.deepEqual(paused.state.history,['click'])
    assert.equal(paused.details.playback.end,7)
    for(const mutate of [s=>delete s.play,s=>s.play[0]++,s=>s.words[0].text='其他',s=>s.bars[0][2]++]){
      const uncertain=await run({...opts,paused:true,mutate:f=>{if(f.footer)mutate(f.footer[1])}})
      assert.equal(uncertain.ok,false)
      assert.deepEqual(uncertain.state.history,[])
    }
    const lost=await run({...opts,fault:'lost',paused:true})
    assert.equal(lost.details.unknown,1)
    assert.deepEqual(lost.state.history,['click'])
  }
})

test('only bounded same-process tooltip geometry can be ignored and only on reads',async()=>{
  const {verifyMain}=await import('../core/surface.mjs')
  const w={pid:5,bundleId:'sample',windowId:1,framePoints:{x:0,y:0,w:900,h:600}}
  const main={id:1,box:[0,0,900,600],layer:0}
  const tip={id:3,box:[450,570,78,24],layer:103}
  const check=(overlays,reading)=>verifyMain(w,async()=>w,async ([op])=>op==='layers'?[...overlays,main]:{hit:true},reading)
  assert.equal(await check([tip],true),true)
  assert.equal(await check([tip],false),false)
  for(const other of [[tip,tip],[{...tip,layer:101}],[{...tip,box:[430,280,90,40]}],[{...tip,box:[100,20,300,90]}]])
    assert.equal(await check(other,true),false)
})

test('point preflight projects around the exact click, with an exclusion margin',async()=>{
  const {observationLayers}=await import('../core/visual.mjs')
  const main={id:1,box:[100,50,800,600],layer:0},root={windowId:1}
  const point={size:[1600,1200],input:{x:800,y:1100}}
  const tip={id:2,layer:103,box:[500,618,60,22]}
  assert.deepEqual(observationLayers([tip,main],root,point),[main])
  for(const box of [[480,590,60,24],[480,607,60,24]]){
    const rows=[{...tip,box},main]
    assert.equal(observationLayers(rows,root,point),rows)
  }
})

test('interrupted playback observation rebinds once, without replaying the click',async()=>{
  const {Fault}=await import('../core/policy.mjs')
  for(const reason of ['window_uncertain','overlay_changed','target_changed']){
    let interrupted=false
    const r=await run({family:'media',paused:true,hook:(phase,state)=>{
      if(!interrupted&&phase==='observe'&&state.history.length===1){
        interrupted=true
        throw new Fault(reason)
      }
    }})
    assert.equal(interrupted,true)
    assert.deepEqual(r.state.history,['click'])
    assert.equal(r.ok,reason!=='target_changed',JSON.stringify(r.details))
    if(r.ok)assert.deepEqual(r.state.access.at(-1),[false,false])
  }
})

test('a preflight interrupted by an overlay can be renewed only once on the original target',async()=>{
  const {Fault}=await import('../core/policy.mjs')
  for(const kind of ['transient','persistent','changed']){
    let reads=0
    const result=await run({family:'media',paused:true,hook:(phase,state)=>{
      if(phase!=='observe'||!state.access.at(-1)[0]||state.history.length)return
      if(++reads===1||kind==='persistent')throw new Fault('overlay_changed')
    },mutate:f=>{
      if(kind==='changed'&&reads>1&&f.footer)for(const s of f.footer)s.play[0]+=30
    }})
    assert.equal(reads,2)
    assert.equal(result.ok,kind==='transient',JSON.stringify(result.details))
    assert.deepEqual(result.state.history,result.ok?['click']:[])
    assert.equal(result.details.preflightRenewed,true)
  }
})
test('a matching footer cannot skip a requested search on a different page',async()=>{
  const result=await run({family:'media',mutate(f,state){
    if(!f.visual||state.stage>=3)return
    f.footer=[12,15].map(end=>({bars:[[403,3,end]],words:[{text:'蓝天',box:[30,420,42,20]}]}))
  }})
  assert.deepEqual(result.state.history.slice(0,3),['click','visualType','confirmSearch'])
})

const continuous={family:'media',config:dailySettings({})}
test('daily media uses one private worker for the current window, including separate result panels',async()=>{
  for(const popup of [false,true]){
    const r=await run({...continuous,popup,index:Number(popup)})
    assert.ok(r.ok,JSON.stringify(r.details))
    assert.deepEqual(r.state.access,[[true,true]])
    assert.deepEqual(r.state.history,['click','visualType',popup?'click':'confirmSearch','click'])
    assert.equal(r.details.searchInput,true)
    assert.equal(r.details.searchConfirmed,true)
    assert.equal(r.details.played,true)
    assert.equal(r.details.modelRequests,0)
    assert.equal(r.state.active,0)
  }
})

test('an empty search and visible stale results need a new exact echo and confirmation',async()=>{
  for(const changed of [false,true]){
    const t=generalFixture({...continuous,mutate(f,state){
      if(!f.visual||state.stage>2)return
      const ocr=f.nodes[0].ocr
      if(state.stage===1){
        f.caret.searchStart=true
        ocr.length=0
        ocr.push({text:'蓝天',box:[80,85,40,20]})
      }else{
        ocr.splice(1)
        f.caret.origin=[changed?30:100,30,2,20]
        f.searchEcho='蓝天'
      }
      ocr.push({text:'蓝天',box:[80,210,40,20]})
      f.footer=[12,15].map(end=>({bars:[[403,3,end]],words:[{text:'蓝天',box:[30,420,42,20]}]}))
    }})
    t.state.stage=1
    try{
      const r=await t.run()
      assert.equal(r.ok,!changed,JSON.stringify(r.details))
      assert.equal(r.details.emptySearch,true)
      assert.deepEqual(r.state.history,changed?['visualType']:['visualType','confirmSearch','click'])
    }finally{await t.flow.stop()}
  }
})

test('an exact result heading can replace obscured toolbar text only after submission',()=>{
  const f={size:[1000,800],visual:true,nodes:[{ocr:[{text:'星空',box:[130,120,50,16]},{text:'星空',box:[120,250,50,16]}]}]}
  assert.equal(hasResults(f,'星空'),false)
  f.submittedQuery='星空'
  assert.equal(hasResults(f,'星空'),false)
  f.nodes[0].ocr[0].box[3]=25
  assert.equal(hasResults(f,'星空'),true)
  assert.equal(hasResults({...f,searchEcho:'星空'},'星空'),false)
  assert.equal(hasResults({...f,caret:{searchStart:true}},'星空'),false)
  assert.equal(hasResults({...f,submittedQuery:'星河'},'星空'),false)
})

test('daily media recovers a broken observation once before or after a write and never replays it',async()=>{
  for(const [n,reason] of [[0,'backend_error'],[2,'capture_failed'],[3,'observation_failed'],[4,'visual_ocr_failed']]){
    let interrupted=false
    const r=await run({...continuous,hook(phase,s){
      if(phase==='observe'&&!interrupted&&s.history.length===n){
        interrupted=true
        throw new Fault(reason)
      }
    }})
    assert.ok(r.ok,JSON.stringify(r.details))
    assert.equal(r.details.recoveredObservation,reason)
    assert.equal(r.state.peak,1)
    assert.equal(r.state.active,0)
    assert.equal(r.state.access.length,2)
    assert.deepEqual(r.state.history,['click','visualType','confirmSearch','click'])
    assert.equal(r.details.unknown,0)
  }
})

test('backend errors stop on repeated read failure, changed identity or an ambiguous delivery',async()=>{
  for(const fault of ['persistent','identity','delivery']){
    let reads=0
    const r=await run({...continuous,hook(phase,s){
      if(phase==='effect'&&fault==='delivery')throw new Fault('backend_error')
      if(phase!=='observe')return
      if(++reads===1&&fault!=='delivery'||fault==='persistent')throw new Fault('backend_error')
    },mutate(f){
      if(reads>1&&fault==='identity')f.root.windowId++
    }})
    assert.equal(r.ok,false)
    assert.equal(reads,fault==='delivery'?1:2)
    assert.equal(r.details.unknown,fault==='delivery'?1:0)
    assert.deepEqual(r.state.history,fault==='delivery'?['click']:[])
    assert.equal(r.state.active,0)
  }
})

test('late search results get one read-only resample without repeating Return',async()=>{
  for(const late of [true,false]){
    let results=0
    const r=await run({...continuous,hook(phase,state){
      if(phase==='observe'&&state.stage===3)results++
    },mutate(f,state){
      if(state.stage===3&&(!late||results<2))f.nodes[0].ocr.length=0
    }})
    assert.equal(results,2)
    assert.equal(r.ok,late,JSON.stringify(r.details))
    assert.equal(r.state.history.filter(a=>a==='confirmSearch').length,1)
    assert.equal(r.details.unknown,late?0:1)
  }
})

test('continuous search resamples missing focus and missing echo without replaying either effect',async()=>{
  for(const failure of ['blink','echo','persistent','obstructed','moved']){
    let misses=0
    const r=await run({...continuous,mutate(f,state){
      if(state.stage!==(failure==='blink'?1:2))return
      if(++misses===1)return // delivery acknowledgement
      if(misses===2||failure==='persistent'){
        delete f.caret
        f.nodes[0].ocr=[]
        if(failure==='obstructed')f.obstructed=true
      }else if(failure==='moved')f.root.windowId++
    }})
    const ok=['blink','echo'].includes(failure)
    assert.equal(r.ok,ok,JSON.stringify(r.details))
    assert.deepEqual(r.state.history,ok?['click','visualType','confirmSearch','click']:['click','visualType'])
    assert.equal(misses,failure==='obstructed'?2:3)
  }
})

test('delayed window publication tolerates two empty launch lists only on the original instance',async()=>{
  for(const fault of ['late','missing','restart']){
    const {createFlow}=await import('../core/flow.mjs')
    let lists=0
    const t=generalFixture({...continuous,createFlow(api,config){
      return createFlow({...api,
        async openDaily(opts){
          const w=await api.openDaily(opts)
          return {...w,async invoke(name,...args){
            if(name==='find_roots'&&(++lists<=2||fault==='missing'))
              return {result:{details:{windows:[],returned:0,hasMore:false}}}
            return w.invoke(name,...args)
          }}
        },
        async runningApp(...args){
          const instance=await api.runningApp(...args)
          return lists===2&&fault==='restart'?{...instance,processStart:'new'}:instance
        }
      },config)
    }})
    try{
      const r=await t.run()
      assert.equal(r.ok,fault==='late',JSON.stringify(r.details))
      assert.equal(lists,fault==='restart'?2:3)
      if(!r.ok)assert.deepEqual(r.state.history,[])
      assert.equal(r.state.launches,1)
    }finally{await t.flow.stop()}
  }
})
