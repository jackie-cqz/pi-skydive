import {profiles} from './desktop.mjs'
import {normal} from './observe.mjs'

// Stable aliases disambiguate localized system apps and identically named
// companion processes. Other apps use the signed system catalog directly.
const applications=[
  ...profiles.filter(p=>p.bundle),
  {id:'wechat',name:'微信',bundle:'com.tencent.xinWeChat'},
  {id:'calculator',name:'计算器',bundle:'com.apple.calculator'}
]
export function knownBundle(app){
  const key=normal(app)
  return applications.find(p=>[p.id,p.bundle,p.name].some(a=>normal(a)===key))?.bundle
}
