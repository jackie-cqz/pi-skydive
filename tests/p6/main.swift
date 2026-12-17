import AppKit
guard CommandLine.arguments.count == 2 else { exit(2) }
let marker=CommandLine.arguments[1]
guard marker.range(of:"^P6-[0-9a-f]{12}$",options:.regularExpression) != nil else { exit(2) }
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let window=NSWindow(contentRect:NSRect(x:0,y:0,width:380,height:130),
    styleMask:[.titled],backing:.buffered,defer:false)
window.title="SkydiveProbe "+marker
let label=NSTextField(labelWithString:marker)
label.font = .monospacedSystemFont(ofSize:21,weight:.medium)
label.frame=NSRect(x:36,y:68,width:318,height:36)
window.contentView?.addSubview(label)
let caption=NSTextField(labelWithString:"Pi Skydive · 自建只读检查窗口 · 自动关闭")
caption.frame=NSRect(x:36,y:28,width:315,height:24)
window.contentView?.addSubview(caption)
window.center()
window.orderFrontRegardless()
DispatchQueue.main.asyncAfter(deadline:.now()+55) { NSApp.terminate(nil) }
app.run()
