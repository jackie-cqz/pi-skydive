import AppKit

// Independent receiver. Only the local test runner can read stdout. No files,
// network, pasteboard, global events, or knowledge of the plan/driver.
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let args = CommandLine.arguments
guard (3...4).contains(args.count), let count=Int(args[2]), (1...6).contains(count) else {exit(2)}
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
let subject=label("订单编号 1001",355,"sky-order")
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
for i in 0..<count {add(i)}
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
win.contentView!.addSubview(submit)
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
