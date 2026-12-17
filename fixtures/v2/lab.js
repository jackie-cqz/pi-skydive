'use strict'
const byID=id=>document.getElementById(id)
const first=byID('first'),slot=byID('dynamic'),statusLine=byID('status')
const submit=document.querySelector('button')
let busy=false,timer
async function exchange(path,data) {
  const response=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data)}:{cache:'no-store'})
  if(!response.ok)throw Error('unconfirmed')
  return response.json()
}
first.oninput=()=>{
  clearTimeout(timer)
  slot.replaceChildren();submit.disabled=true
  if(!first.value.trim())return
  timer=setTimeout(()=>{
    const label=document.createElement('label'),input=document.createElement('input')
    label.textContent='颜色';input.id='second';input.type='text';input.required=true;input.autocomplete='off'
    input.maxLength=24;label.append(input);slot.append(label);submit.disabled=busy
  },1100)
}
document.querySelector('form').onsubmit=async event=>{
  event.preventDefault()
  if(busy||!byID('second'))return
  busy=true;submit.disabled=true
  try {
    await exchange('/submit',{values:[first.value,byID('second').value]})
    statusLine.textContent='样本已接收'
  } catch {statusLine.textContent='结果待核验'}
}
exchange('/state').then(state=>{
  if(state.submissions){busy=true;submit.disabled=true;statusLine.textContent='样本已接收'}
  for(const row of state.items) {
    const label=document.createElement('label'),input=document.createElement('input')
    input.type='checkbox';input.checked=row.value==='1';label.append(input,row.label)
    const state=document.createElement('span')
    const show=()=>{state.textContent=row.label+(input.checked?'已勾选':'未勾选')}
    show()
    input.onchange=async()=>{
      input.disabled=true
      try {
        await exchange('/check',{label:row.label,value:input.checked?'1':'0'})
        show();input.disabled=false
      } catch {statusLine.textContent='结果待核验'}
    }
    byID('list').append(label,state)
  }
}).catch(()=>{statusLine.textContent='测试服务不可用'})
const canvas=document.querySelector('canvas'),pen=canvas.getContext('2d')
pen.fillStyle='#f4f5ef';pen.fillRect(0,0,560,150)
for(const [x,color] of [[88,'#295d51'],[280,'#df773d'],[472,'#62749c']]){
  pen.beginPath();pen.arc(x,75,32,0,2*Math.PI);pen.fillStyle=color;pen.fill()
}
canvas.onclick=async event=>{
  const box=canvas.getBoundingClientRect()
  const x=(event.clientX-box.left)*560/box.width,y=(event.clientY-box.top)*150/box.height
  try {
    const {hit}=await exchange('/canvas',{x,y})
    byID('marker').textContent=hit?'已选中橙色标记':'未命中'
  } catch {byID('marker').textContent='结果待核验'}
}
