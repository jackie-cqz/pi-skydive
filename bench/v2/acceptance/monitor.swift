import AppKit

// No global keystroke monitor. This app observes its own editor and checks
// pasteboard changeCount without ever requesting clipboard contents.
final class Monitor: NSObject {
    let window=NSWindow(contentRect:NSRect(x:36,y:82,width:356,height:155),styleMask:[.titled],backing:.buffered,defer:false)
    let field=NSTextField(frame:NSRect(x:24,y:44,width:305,height:33))
    var timer:Timer?
    var baseline:NSPoint = .zero
    var clipboard=0
    var count=0
    var failures=Set<String>()
    var initialized=false
    func start() {
        window.title="Skydive · 前台监测样本"
        let caption=NSTextField(labelWithString:"仅监测本窗口的测试文本与选区")
        caption.frame=NSRect(x:24,y:99,width:308,height:27)
        field.stringValue="Sky sample text ABC"
        window.contentView!.addSubview(caption)
        window.contentView!.addSubview(field)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        window.makeFirstResponder(field)
        field.currentEditor()?.selectedRange=NSRange(location:4,length:6)
        DispatchQueue.main.asyncAfter(deadline:.now()+0.45) { [self] in
            clipboard=NSPasteboard.general.changeCount
            baseline=NSEvent.mouseLocation
            initialized=true
            sample()
            timer=Timer.scheduledTimer(withTimeInterval:0.02,repeats:true) { [self] _ in sample() }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+35){NSApp.terminate(nil)}
    }
    func sample() {
        guard initialized else {return}
        count+=1
        let editor=field.currentEditor()
        if !NSApp.isActive || !window.isKeyWindow { failures.insert("front") }
        if editor==nil || window.firstResponder !== editor { failures.insert("focus") }
        if editor?.selectedRange != NSRange(location:4,length:6) { failures.insert("selection") }
        if field.stringValue != "Sky sample text ABC" { failures.insert("content") }
        if NSEvent.mouseLocation != baseline { failures.insert("pointer") }
        if NSPasteboard.general.changeCount != clipboard { failures.insert("clipboard") }
        if count==1 || count%5==0 {
            let summary:[String:Any]=["samples":count,"changes":failures.sorted()]
            FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:summary)+Data([10]))
        }
    }
}
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let monitor=Monitor()
monitor.start()
app.run()
