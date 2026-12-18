import AppKit

// Independent receiver. Only the local test runner can read stdout. No files,
// network, pasteboard, global events, or knowledge of the plan/driver.
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let args = CommandLine.arguments
guard (3...4).contains(args.count), let count=Int(args[2]), (1...6).contains(count) else {exit(2)}
let scenario=args.count==4 ? args[3] : ""
let preferences=scenario=="prefs"
let mixed=["fold","ready","satisfied","ambiguous","prefs"].contains(scenario)
let secondary=NSWindow(contentRect:NSRect(x:0,y:0,width:390,height:160),styleMask:[.titled],backing:.buffered,defer:false)
let group=NSView(frame:NSRect(x:25,y:120,width:355,height:80))
let pickup=NSButton(radioButtonWithTitle:"自提",target:nil,action:nil)
let courier=NSButton(radioButtonWithTitle:"快递",target:nil,action:nil)
let display=NSButton(checkboxWithTitle:"显示配送",target:nil,action:nil)
let interruptAt=args.count==4 ? Int(args[3]) : nil
let win=NSWindow(contentRect:NSRect(x:0,y:0,width:420,height:400),styleMask:[.titled],backing:.buffered,defer:false)
win.title=(args.count==4 ? "SkydiveDraft " : "SkydiveBench ")+args[1]
win.collectionBehavior = [.moveToActiveSpace]
var fields=[NSTextField]()
var previous=[String]()
var counter=0, clicks=0
var challenge=""
var rows=[NSTextField]()
let names=["分类","负责人","项目","地点","颜色","备注"]
@MainActor func now()->Double {ProcessInfo.processInfo.systemUptime*1000}
@MainActor func emit(_ event:String,_ index:Int = -1,_ time:Double?=nil) {
    let output:[String:Any]=["event":event,"at":time ?? now(),"index":index,"count":clicks,
        "opened":display.state == .on,"pickup":pickup.state == .on,"secondary":secondary.windowNumber,
        "available":win.isVisible && win.isOnActiveSpace && !win.isMiniaturized, "id":win.windowNumber,"values":fields.map{$0.stringValue},"challenge":challenge]
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:output)+Data([10]))
}
@MainActor @discardableResult func label(_ name:String,_ y:Int,_ id:String,_ x:Int=25)->NSTextField {
    let n=NSTextField(labelWithString:name)
    n.frame=NSRect(x:x,y:y,width:380-x,height:25)
    n.setAccessibilityIdentifier(id)
    win.contentView!.addSubview(n)
    return n
}
let clock=label("0",355,"sky-clock",320)
let subject=label(preferences ? "本地偏好设置" : "订单编号 1001",355,"sky-order")
let receipt=label("",17,"sky-receipt")
@MainActor func add(_ i:Int) {
    let y=308-i*45
    rows.append(label(names[i],y,"sky-label-"+String(i)))
    let f=NSTextField(frame:NSRect(x:120,y:y,width:260,height:28))
    f.setAccessibilityLabel(names[i])
    f.setAccessibilityIdentifier("sky-"+String(i+1))
    fields.append(f)
    previous.append("")
    win.contentView!.addSubview(f)
}
if !preferences {for i in 0..<count {add(i)}}
var mode=""
var extra=[NSTextField]()
@MainActor func sample(){
    for i in fields.indices where fields[i].stringValue != previous[i] {
        previous[i]=fields[i].stringValue
        emit("effect",i)
        if interruptAt==i {
            win.orderOut(nil)
            emit("hidden",i)
            DispatchQueue.main.asyncAfter(deadline:.now()+1.35) {
                win.orderFrontRegardless()
                emit("returned",i)
            }
        }
        if i==0 && ["dynamic","duplicate"].contains(mode) && challenge.isEmpty {
            challenge="CODE-"+String(Int.random(in:100000...999999))
            extra.append(label("本轮代号 "+challenge,71,"sky-source"))
            if mode=="duplicate" {extra.append(label("本轮代号 "+challenge,42,"sky-source"))}
            emit("reveal")
        }
    }
}
@MainActor class Receiver:NSObject {
    static func tick(){sample()}
    static func command(_ s:String){
            if s=="ping" {emit("pong");return}
            if s=="status" {sample();emit("status");return}
            if s=="switch" {subject.stringValue="订单编号 1002";emit("switched");return}
            if s=="quit" {app.terminate(nil);return}
            if !["reset","dynamic","duplicate"].contains(s) {return}
            for n in extra {n.removeFromSuperview()}
            extra.removeAll()
            if !win.isOnActiveSpace || !win.isVisible {win.orderFrontRegardless()}
            mode=s;challenge="";clicks=0;receipt.stringValue=""
            subject.stringValue="订单编号 1001"
            for i in fields.indices {fields[i].stringValue="";previous[i]=""}
            emit("reset")
    }
    @objc func toggle(){
        sample()
        group.isHidden = !preferences && display.state != .on
        emit("toggle")
    }
    @objc func choose(_ sender:NSButton){
        pickup.state=sender === pickup ? .on : .off
        courier.state=sender === courier ? .on : .off
        emit("choose")
    }
    @objc func submitted(){
        sample()
        clicks += 1
        receipt.stringValue="本地模拟已提交"
        emit("submit")
    }
}
let receiver=Receiver()
let submit=NSButton(title:"提交",target:receiver,action:#selector(Receiver.submitted))
submit.frame=NSRect(x:280,y:10,width:100,height:36)
if mixed {
    if preferences {
        display.title="提示"
        courier.title="浅色"
        pickup.title="深色"
        submit.isEnabled=false
        win.contentView!.addSubview(submit)
    }
    display.frame=NSRect(x:25,y:212,width:180,height:28)
    display.target=receiver
    display.action = #selector(Receiver.toggle)
    display.state = preferences || scenario=="ready" || scenario=="satisfied" ? .on : .off
    win.contentView!.addSubview(display)
    group.setAccessibilityElement(true)
    group.setAccessibilityRole(.radioGroup)
    group.setAccessibilityLabel(preferences ? "主题" : "配送方式")
    group.isHidden = !preferences && display.state != .on
    win.contentView!.addSubview(group)
    var buttons=preferences ? [pickup,courier] : [courier,pickup]
    if scenario=="ambiguous" {buttons.append(NSButton(radioButtonWithTitle:"自提",target:nil,action:nil))}
    for (j,button) in buttons.enumerated(){
        button.frame=NSRect(x:j*110,y:30,width:100,height:28)
        button.target=receiver
        button.action = #selector(Receiver.choose(_:))
        group.addSubview(button)
    }
    pickup.state = scenario=="satisfied" ? .on : .off
    courier.state = scenario=="satisfied" ? .off : .on
    if scenario=="satisfied" {fields[0].stringValue="蓝组";previous[0]="蓝组"}
} else if scenario=="pair" {
    let source=NSTextField(frame:NSRect(x:40,y:75,width:250,height:28))
    source.setAccessibilityLabel("内容")
    source.stringValue="蓝组"
    secondary.title="Source "+args[1]
    secondary.contentView!.addSubview(source)
    secondary.center()
    secondary.setFrameOrigin(NSPoint(x:35,y:100))
    secondary.orderFrontRegardless()
} else {
    win.contentView!.addSubview(submit)
}
win.initialFirstResponder=nil
win.center()
win.orderFrontRegardless()
Timer.scheduledTimer(withTimeInterval:0.01,repeats:true){_ in
    MainActor.assumeIsolated {
    Receiver.tick()
    counter+=1
    if counter%23==0 {clock.stringValue=String(counter)}
    }
}
DispatchQueue.global().async{
    while let s=readLine(){
        DispatchQueue.main.async{
            Receiver.command(s)
        }
    }
    DispatchQueue.main.async{app.terminate(nil)}
}
emit("ready")
app.run()
