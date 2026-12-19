import AppKit

// This process knows nothing about Pi or its completion status. Record
// transitions by reading our own AppKit fields and button handler.
final class Probe: NSObject, NSApplicationDelegate {
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        if scenario=="reopen" && !window.isVisible {
            window.makeKeyAndOrderFront(nil)
            record("reopened")
            return false
        }
        return true
    }
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:480,height:315),
                        styleMask:[.titled],backing:.buffered,defer:false)
    let scenario=CommandLine.arguments[2]
    let marker=CommandLine.arguments[1]
    var first=NSTextField()
    var second:NSTextField?
    var preview:NSButton?
    var receipt=NSTextField()
    var clicks=0
    let challenge="TEST-"+String(Int.random(in:100000...999999))
    var revealed=false
    var previous=["",""]
    var poll:Timer?
    var origin=ProcessInfo.processInfo.systemUptime

    func record(_ event:String) {
        let state:[String:Any]=["event":event,"ms":Int((ProcessInfo.processInfo.systemUptime-origin)*1000),
            "first":first.stringValue,"second":second?.stringValue ?? "", "revealed":revealed,
            "clicks":clicks,"receipt":receipt.stringValue]
        var entry=state
        if ["flow","source"].contains(scenario) {entry["challenge"]=challenge}
        let data=try! JSONSerialization.data(withJSONObject:entry)
        FileHandle.standardOutput.write(data+Data([10]))
    }
    @discardableResult func label(_ title:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat=14)->NSTextField {
        let field=NSTextField(labelWithString:title)
        field.font=NSFont.systemFont(ofSize:size,weight:.medium)
        field.frame=NSRect(x:x,y:y,width:430-x,height:28)
        window.contentView!.addSubview(field)
        return field
    }
    func field(_ name:String,_ id:String,_ y:CGFloat) -> NSTextField {
        label(name,30,y)
        let f=NSTextField(frame:NSRect(x:120,y:y,width:320,height:29))
        f.font=NSFont.systemFont(ofSize:16)
        f.setAccessibilityLabel(name)
        f.setAccessibilityIdentifier(id)
        f.identifier=NSUserInterfaceItemIdentifier(id)
        window.contentView!.addSubview(f)
        return f
    }
    func show() {
        window.title="SkydiveForm "+marker
        label("动态表单验证",30,249,23)
        label(scenario=="flow" ? "离线模拟收件箱 · 仅本机，无网络" : "本地测试 · 预览不会提交数据",30,218,13).textColor = .secondaryLabelColor
        if scenario=="flow" {
            let counter=label("0",340,249,13)
            var tick=0
            Timer.scheduledTimer(withTimeInterval:0.15,repeats:true) { _ in
                tick+=1
                counter.stringValue=String(tick)
            }
        }
        first=field("分类","sky-group",177)
        if scenario=="source" { label("资料编号 "+challenge,30,109,16) }
        receipt=label("",30,19,15)
        receipt.textColor = .systemGreen
        window.center()
        window.initialFirstResponder=nil
        window.orderFrontRegardless()
        record("ready")
        poll=Timer.scheduledTimer(withTimeInterval:0.02,repeats:true) { [self] _ in sample() }
    }
    func sample() {
        let values=[first.stringValue,second?.stringValue ?? ""]
        if previous != values {
            let groupChanged=values[0] != previous[0]
            previous=values
            record(groupChanged ? "group" : "code")
            if groupChanged && !revealed && !values[0].isEmpty {
                let delay=scenario=="cancel" ? 1.75 : 0.85
                DispatchQueue.main.asyncAfter(deadline:.now()+delay) { [self] in reveal() }
            }
        }
    }
    func reveal() {
        guard !revealed else {return}
        revealed=true
        second=field("代号","sky-code",127)
        if scenario=="duplicate" { _=field("代号","sky-duplicate",83) }
        if scenario=="changed" { first.stringValue="外部变更"; sample() }
        if scenario=="flow" { label("本轮代号 "+challenge,30,87,16) }
        let b=NSButton(title:scenario=="flow" ? "发送" : "预览",target:self,action:#selector(showPreview))
        b.frame=NSRect(x:337,y:44,width:111,height:36)
        b.bezelStyle = .rounded
        b.setAccessibilityIdentifier("sky-preview")
        b.identifier=NSUserInterfaceItemIdentifier("sky-preview")
        window.contentView!.addSubview(b)
        preview=b
        record("reveal")
    }
    @objc func showPreview() {
        sample()
        clicks+=1
        if !first.stringValue.isEmpty && !(second?.stringValue ?? "").isEmpty {
            receipt.stringValue=scenario=="flow" ? (second?.stringValue==challenge ? "本地模拟已发送" : "代号错误") : "预览完成"
        }
        record("click")
    }
}
guard CommandLine.arguments.count==3 else {exit(2)}
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let sample=Probe()
if ["visual","suggest","lookup"].contains(sample.scenario) {
    let w=sample.window
    w.title="SkydiveForm "+sample.marker
    let form=VisualForm(frame:w.contentView!.bounds)
    form.lookup=sample.scenario=="lookup"
    form.suggestOnFocus=sample.scenario=="suggest"
    w.contentView=form
    w.center()
    w.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps:true)
    form.start()
}else if sample.scenario=="reopen" {
    app.delegate=sample
    sample.show()
    sample.window.orderOut(nil)
    sample.record("invisible")
}else{sample.show()}
DispatchQueue.main.asyncAfter(deadline:.now()+(["flow","source","destination","visual","reopen"].contains(sample.scenario) ? 170 : 65)) { NSApp.terminate(nil) }
app.run()
