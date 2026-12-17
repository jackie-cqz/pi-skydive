// Independent synthetic examples of three common editing workflows. Each
// begins with all required controls in one view. No dialog or save is implied.
const area = (title,value,locked=false) => ({AXRole:'AXTextArea',AXTitle:title,AXValue:value,
  AXEnabled:true,set:locked?null:'AXValue'})
const field = (title,value,locked=false) => ({...area(title,value,locked),AXRole:'AXTextField'})
const check = (title,value) => ({AXRole:'AXCheckBox',AXTitle:title,AXValue:value,AXEnabled:true,press:true})
const children = (start,items) => Array.from(items.keys(),i=>start+i)
const page = (...items) => [{AXRole:'AXWindow',AXChildren:[1]},
  {AXRole:'AXWebArea',AXURL:'https://example.invalid/preferences',AXChildren:children(2,items)},...items]
const document = (...items) => [{AXRole:'AXWindow',AXChildren:children(1,items)},...items]
export const workflows = [
  {name:'report',app:'writer',nodes:[],tree:document(
    area('标题','十月巡检',true),area('地点','东区',true),area('设备','设备 18 台'),
    area('值班','早班 阿青'),area('进度','核查中')),
    steps:[{op:'verify',label:'标题',value:'十月巡检'},{op:'verify',label:'地点',value:'东区'},
      {op:'replace',label:'设备',old:'18',value:'21'},{op:'replace',label:'值班',old:'阿青',value:'小江'},
      {op:'replace',label:'进度',old:'核查中',value:'已复核'}],
    attempts:[3,4,5],expected:['十月巡检','东区','设备 21 台','早班 小江','已复核']},
  {name:'preferences',app:'chrome',nodes:[],tree:page(
    check('高对比度',0),check('行号',0),check('紧凑模式',1),check('日期',1)),
    steps:[{op:'verify',label:'日期',value:'on'},{op:'toggle',label:'高对比度',value:'on'},
      {op:'toggle',label:'行号',value:'on'},{op:'toggle',label:'紧凑模式',value:'off'}],
    attempts:[1,2,3],expected:['on','on','off','on']},
  {name:'link-editor',app:'chrome',nodes:[],tree:page(
    field('分组','离线资料',true),field('名称','春季目录'),field('网址','https://example.invalid/spring')),
    steps:[{op:'verify',label:'分组',value:'离线资料'},{op:'replace',label:'名称',old:'春季目录',value:'夏季目录'},
      {op:'replace',label:'网址',old:'https://example.invalid/spring',value:'https://example.invalid/summer'}],
    attempts:[2,3],expected:['离线资料','夏季目录','https://example.invalid/summer']}
]
