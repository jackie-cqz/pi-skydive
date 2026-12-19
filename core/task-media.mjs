import {placeholderLine} from './user-scope.mjs'
import {hasResults,playbackProof,resumeBox} from './playback.mjs'
import {queryMatch,searchFocus,searchSuggestions,atCaret,usableCaret} from './visual.mjs'
import {requireThat as check} from './policy.mjs'
import {unique} from './planner-view.mjs'

// A footer match without motion is inconclusive. Do not double click
// a possibly active item just because one sample missed its progress.
export function samePlaybackLabel(frame,task){
  const footer=word=>word.box&&word.box[1]>=frame.size[1]-100
  const rows=frame.footer?.flatMap(sample=>sample.words)??[]
  const visible=frame.nodes.flatMap(n=>n.ocr??[]).filter(footer)
  return [...rows,...visible].some(t=>footer(t)&&t.text===task.title)
}

export function mediaChoices(f,task,ledger,add,facts){
  if(!f.visual)return
  const title=task.title,root=f.nodes[0]
  const words=f.nodes.flatMap(n=>n.ocr).filter(t=>t.box)
  if(f.popup){
    const rows=f.popup.rows
    const item=unique(rows.filter(n=>n.text===title))
    check(!ledger.confirmed&&ledger.typed&&item&&queryMatch(f)===item.ref&&f.popup.scope?.layer&&
      !rows.some(n=>/广告|购买|付费|订阅|推广|sponsored|purchase|subscribe|^ad$/iu.test(n.text)),'restricted_result')
    if(task.artist)check(rows.some(n=>n.text===task.artist&&Math.abs(n.box[1]-item.box[1])<item.box[3]*.7),'missing_result')
    add('popup',root,'g1',{item,drive:true,visual:true,boundary:true})
    return
  }
  if(!ledger.typed&&!ledger.confirmed&&f.caret?.searchStart&&usableCaret(f)&&!f.obstructed&&!atCaret(f,title)){
    add('search',root,'g1',{visual:true,boundary:true})
    return
  }
  if(!ledger.confirmed&&searchSuggestions(f,title)){
    add('confirmSearch',root,'g1',{visual:true,boundary:true})
    return
  }
  // A previous result can remain visible behind an unsubmitted query.
  if(ledger.searchStart&&!ledger.confirmed)return
  if(hasResults(f,title)){
    // Duplicate result rows only matter when choosing a new row. The
    // active track can prove the goal without selecting any of them.
    const proof=playbackProof(f,title,task.artist)
    if(proof){facts.set('g1',{proof});return}
    if(samePlaybackLabel(f,task)){
      const box=resumeBox(f,title,task.artist)
      if(box&&!ledger.played)add('resume',root,'g1',{box,drive:true,visual:true,boundary:true})
      return
    }
    const rows=words.filter(t=>t.text===title&&t.box[1]>f.size[1]*.23&&t.box[1]<f.size[1]-100)
    const artist=task.artist
    const row=unique(artist?rows.filter(r=>words.some(t=>t.text===artist&&
      Math.abs(t.box[1]-r.box[1])<Math.max(t.box[3],r.box[3])*.7)):rows)
    check(row,'missing_result')
    const near=t=>Math.abs(t.box[1]-row.box[1])<Math.max(row.box[3],t.box[3])*.7
    check(!words.some(t=>near(t)&&/广告|购买|付费|订阅|推广|sponsored|purchase|subscribe|^ad$/iu.test(t.text)),'restricted_result')
    if(!ledger.played)add('play',root,'g1',{box:row.box,drive:true,visual:true,boundary:true})
    return
  }
  if(ledger.played||ledger.confirmed)return
  if(ledger.typed||atCaret(f,title))return
  const focus=searchFocus(f,f.nodes)
  const line=f.caret?.line??[]
  if(focus?.position==='near'&&usableCaret(f)&&(!line.length||placeholderLine(f,focus.box))){
    add('search',root,'g1',{visual:true,boundary:true})
  }else if(focus&&!ledger.focused&&!f.popup){
    add('focus',root,'g1',{box:focus.box,drive:true,visual:true,boundary:true})
  }else if(!ledger.focused&&!f.popup&&!f.caret){
    add('find',root,'g1',{visual:true,boundary:true})
  }
}
