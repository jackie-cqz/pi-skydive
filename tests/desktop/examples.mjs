const node = (id,role,label,value='',options={}) => ({id,role,label,value,enabled:true,writable:true,...options})
export const examples = {
  files: {
    nodes:[node(11,'row','团队','off'),node(12,'row','项目草稿','off')],
    steps:[{op:'select',label:'项目草稿'}], expected:['off','on'],attempts:[12]
  },
  document: {
    nodes:[node(1,'document','正文','标题\n负责人：小李\n尾注')],
    steps:[{op:'replace',label:'@document',old:'小李',value:'小王'}],
    expected:['标题\n负责人：小王\n尾注'],attempts:[1]
  },
  office: {
    nodes:[node(4,'document','第一段','预算 100'),node(5,'document','第二段','进度 60%')],
    steps:[{op:'replace',label:'第一段',old:'100',value:'150'},{op:'append',label:'第二段',value:' · 已核对'}],
    expected:['预算 150','进度 60% · 已核对'],attempts:[4,5]
  },
  browser: {
    nodes:[node(3,'field','关键词'),node(7,'check','仅本周','off'),node(8,'button','筛选')],
    steps:[{op:'fill',label:'关键词',value:'书籍'},{op:'toggle',label:'仅本周',value:'on'},
      {op:'press',label:'筛选',receipt:'找到三项'}],
    receipt:'找到三项',expected:['书籍','on','',''],attempts:[3,7,8]
  },
  sheet:{
    nodes:[node(1,'cell','B2','5'),node(2,'cell','B3','4')],
    steps:[{op:'cell',label:'B3',old:'4',value:'8'}], expected:['5','8'],attempts:[2]
  },
  slides:{
    nodes:[node(4,'tab','第 2 页','off')],steps:[{op:'select',label:'第 2 页'}],expected:['on'],attempts:[4]
  },
  generic:{
    nodes:[node(1,'vertical','主列表','0.5')],steps:[{op:'scroll',label:'@vertical',value:'down'}],
    expected:['0.75'],attempts:[1]
  }
}
