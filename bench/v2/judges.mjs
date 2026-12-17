import { isDeepStrictEqual as equal } from 'node:util'
import { verifyBookmark } from '../../core/office.mjs'

// The read function must read the isolated asset rather than the AX outline.
// No test fixture state, raw content or filesystem path goes to the planner.
export function independentJudge(kind,read) {
  return {
    read,
    async verify(expected,signal) {
      const actual=await read(signal)
      if(kind==='bookmark') return verifyBookmark(expected.before,actual,expected)
      if(kind==='checklist') {
        const {before,items}=expected
        const after=before.map(x=>({...x,value:items.find(i=>i.label===x.label)?.value??x.value}))
        return items.every(i=>before.filter(x=>x.label===i.label).length===1) && equal(after,actual)
      }
      return equal(actual,expected)
    }
  }
}
