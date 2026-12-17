"""Explicit opt-in real-model cases for check-daily.py. V3 returns synthetic window text and any requested list matches to the selected model."""
import json, subprocess, time
from pathlib import Path

model='deepseek/deepseek-v4-flash'
root=Path(__file__).resolve().parent.parent
cases={
    'canvas':dict(request='把包标识是 local.pi.skydive.canvas 的那个应用调到最前面吧',ops=['open'],app='SkydiveCanvas',bundle='local.pi.skydive.canvas',path=str(root/'dist/acceptance/SkydiveCanvas.app')),
    'music':dict(request='打开网易云音乐',ops=['open'],app='网易云音乐',bundle='com.netease.163music',aliases=['NeteaseMusic','NetEaseMusic','neteasemusic'],path='/Applications/NeteaseMusic.app'),
    'indirect':dict(request='帮我把 Mac 自带的那个用来做加减乘除的小程序调到前台，只打开程序就好',ops=['open'],app='计算器',bundle='com.apple.calculator',path='/System/Applications/Calculator.app'),
    'wechat':dict(request='打开我的微信',ops=['open'],app='微信',bundle='com.tencent.xinWeChat',path='/Applications/WeChat.app'),
    'calculator':dict(request='麻烦把我 Mac 上那个计算器调到前面来吧',ops=['open'],app='计算器',bundle='com.apple.calculator',path='/System/Applications/Calculator.app'),
    'catalog':dict(request='帮我查一下这台 Mac 上有哪些名字带 Calculator 的应用，只列出来就好',ops=['apps'],app='Calculator',bundle='com.apple.calculator'),
    'windows':dict(request='请帮我列一下 SkydiveForm 现在有哪些窗口',ops=['windows'],app='SkydiveForm',bundle='local.pi.skydive.form'),
    'observe':dict(request='直接读取一下 SkydiveForm 窗口里的控件，在本机显示就好。',ops=['observe'],app='SkydiveForm',bundle='local.pi.skydive.form'),
    'watch':dict(request='帮我等到 SkydiveForm 窗口出现「动态表单验证」这行文字，出现了就停。',ops=['watch'],app='SkydiveForm',bundle='local.pi.skydive.form'),
    'form':dict(request='帮我处理一下 SkydiveForm 的表单吧。先把空白的「分类」填成「蓝组」，等「代号」输入框出现，给这个空框填上「K-11」。最后点一下「预览」按钮，看到「预览完成」才算好。',ops=['act','task','apply'],app='SkydiveForm',bundle='local.pi.skydive.form')
}

def read(base,name):
    path=base/(name+'.json')
    for _ in range(50):
        if path.is_file():return json.loads(path.read_text())
        time.sleep(.05)
    raise RuntimeError('missing '+name)

def status(case):
    helper=root/'native/.build/system/SkydiveApps'
    subprocess.run(['codesign','--verify','--strict',helper],check=True)
    req=json.dumps(dict(query=case['bundle'],operation='find'))+'\n'
    row,=json.loads(subprocess.check_output([helper],input=req,text=True,timeout=15))
    if row['bundle']!=case['bundle'] or row['path']!=case['path']:raise RuntimeError('wrong app')
    return dict(running=bool(row.get('pid')),front=row['front'],hidden=row['hidden'])

def report(base,case,state,**extra):
    call=read(base,'call')
    result=read(base,'result')
    if not call['ok'] or result.get('state')!=state or result.get('unknown',0) or result['leaked']:
        raise RuntimeError(str([call,result]))
    prompts=read(base,'prompts')
    if prompts:raise RuntimeError('unexpected UI '+str(prompts))
    return dict(model=model,request=case['request'],call=call,result=result,prompts=prompts,**extra,passed=True)

def check_app(base,case,keys,wait):
    before=status(case)
    keys(case['request']+'\r')
    wait('已核验应用在前台',50)
    after=status(case)
    if not after['running'] or not after['front'] or after['hidden']:raise RuntimeError('not active')
    return report(base,case,'app_active',before=before,after=after)
