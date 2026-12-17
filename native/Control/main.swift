import AppKit

// Intentionally no accessibility, screen recording, microphone or event taps.
// The only outbound messages are READY and STOP. EOF also stops the task.
final class StopPanel: NSObject {
    let panel = NSPanel(contentRect:NSRect(x:0,y:0,width:242,height:58),
        styleMask:[.nonactivatingPanel,.titled],backing:.buffered,defer:false)
    private var overlay: NSPanel?
    private var markerGeneration=0

    private func send(_ value: String) {
        try? FileHandle.standardOutput.write(contentsOf:Data((value+"\n").utf8))
    }
    func show() {
        panel.title="Pi Skydive · 本次任务"
        panel.level = .floating
        panel.hidesOnDeactivate=false
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
        panel.isReleasedWhenClosed=false
        let button=NSButton(title:"立即停止",target:self,action:#selector(stop))
        button.frame=NSRect(x:10,y:10,width:222,height:38)
        button.bezelStyle = .rounded
        panel.contentView?.addSubview(button)
        if let f=NSScreen.main?.visibleFrame { panel.setFrameTopLeftPoint(NSPoint(x:f.maxX-262,y:f.maxY-18)) }
        for event in [NSWorkspace.willSleepNotification,NSWorkspace.screensDidSleepNotification,
                      NSWorkspace.sessionDidResignActiveNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(stop),name:event,object:nil)
        }
        panel.orderFrontRegardless()
        send("READY")
        #if SKY_PANEL_TEST
        // Test build only. Exercise the actual NSButton target and action,
        // with no event injection and no access to other apps.
        DispatchQueue.main.asyncAfter(deadline:.now()+0.65) {
            guard button.window?.isVisible == true, button.isEnabled else { exit(3) }
            button.performClick(nil)
        }
        #endif
    }
    @objc func stop() {
        overlay?.orderOut(nil)
        send("STOP")
        NSApp.terminate(nil)
    }
    func clear() {
        markerGeneration+=1
        overlay?.orderOut(nil)
        overlay=nil
    }
    // Display-only guide in AppKit points, never a cursor move or click.
    func marker(_ r: NSRect) {
        clear()
        guard r.width>=4,r.height>=4,NSScreen.screens.contains(where:{$0.frame.contains(r)}) else {return}
        let floating=NSPanel(contentRect:r,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        floating.ignoresMouseEvents=true
        floating.level = .floating
        floating.isOpaque=false
        floating.backgroundColor = .clear
        floating.hasShadow=false
        floating.isReleasedWhenClosed=false
        floating.contentView?.wantsLayer=true
        let layer=floating.contentView?.layer
        layer?.borderWidth=3
        layer?.borderColor=NSColor.systemOrange.cgColor
        layer?.cornerRadius=5
        overlay=floating
        floating.orderFrontRegardless()
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let pulse=CABasicAnimation(keyPath:"opacity")
            pulse.fromValue=0.45
            pulse.toValue=1
            pulse.duration=0.18
            layer?.add(pulse,forKey:"pulse")
        }
        let generation=markerGeneration
        DispatchQueue.main.asyncAfter(deadline:.now()+0.45) { [self] in
            if markerGeneration==generation { clear() }
        }
    }
}
guard CommandLine.arguments.dropFirst()==["session"] else {exit(2)}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let panel=StopPanel()
panel.show()
DispatchQueue.global().async {
    while let command=readLine() {
        if command=="CLOSE" {DispatchQueue.main.async {NSApp.terminate(nil)};return}
        let parts=command.split(separator:" ")
        if parts.count==5,parts[0]=="MARK" {
            let numbers=parts.dropFirst().compactMap{Double($0)}
            if numbers.count==4 && numbers.allSatisfy({$0.isFinite}) {
                DispatchQueue.main.async {panel.marker(NSRect(x:numbers[0],y:numbers[1],width:numbers[2],height:numbers[3]))}
                continue
            }
        }
        if command=="CLEAR" {DispatchQueue.main.async {panel.clear()};continue}
        break
    }
    DispatchQueue.main.async {panel.stop()}
}
app.run()
