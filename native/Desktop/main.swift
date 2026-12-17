import AppKit
import ApplicationServices

// A separate bundle preserves the known-good signature of the P1/P4 helpers.
let args = Array(CommandLine.arguments.dropFirst())
if args == ["status"] {
    print(AXIsProcessTrusted() ? "V1 trusted":"V1 untrusted")
    exit(0)
}
guard args == ["session"], AXIsProcessTrusted() else { exit(1) }

final class Chooser: NSObject {
    let lease = Lease()
    let continueTask = DispatchSemaphore(value:0)
    private let panel = NSPanel(contentRect:NSRect(x:0,y:0,width:560,height:350),
        styleMask:[.titled,.nonactivatingPanel],backing:.buffered,defer:false)
    private let heading = NSTextField(labelWithString:"")
    private let scroll = NSScrollView()
    private let body = NSTextView()
    private let next = NSButton()
    private let stop = NSButton()

    func show() {
        panel.title = "Pi Skydive Desktop"
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary]
        if let f = NSScreen.main?.visibleFrame {
            panel.setFrameTopLeftPoint(NSPoint(x:f.maxX-575,y:f.maxY-10))
        }
        heading.frame = NSRect(x:18,y:295,width:524,height:46)
        heading.lineBreakMode = .byWordWrapping
        heading.maximumNumberOfLines = 2
        heading.font = .systemFont(ofSize:14,weight:.medium)
        scroll.frame = NSRect(x:18,y:64,width:524,height:222)
        scroll.hasVerticalScroller = true
        body.frame = NSRect(origin:.zero,size:scroll.contentSize)
        body.isEditable = false
        body.isSelectable = false
        body.isVerticallyResizable = true
        body.textContainer?.widthTracksTextView = true
        body.textContainerInset = NSSize(width:8,height:8)
        body.font = .monospacedSystemFont(ofSize:12,weight:.regular)
        scroll.documentView = body
        next.frame = NSRect(x:14,y:14,width:310,height:36)
        next.target = self
        next.action = #selector(accept)
        next.isEnabled = false
        stop.frame = NSRect(x:396,y:14,width:148,height:36)
        stop.title = "立即停止"
        stop.target = self
        stop.action = #selector(cancel)
        for button in [next,stop] { button.bezelStyle = .rounded }
        for view in [heading,scroll,next,stop] as [NSView] { panel.contentView?.addSubview(view) }
        for event in [NSWorkspace.willSleepNotification,NSWorkspace.screensDidSleepNotification,
                      NSWorkspace.sessionDidResignActiveNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(cancel),name:event,object:nil)
        }
        heading.stringValue = "正在校验本次任务…"
        panel.orderFrontRegardless()
    }
    @objc private func cancel() { lease.revoke(.stopped); next.isEnabled = false; heading.stringValue = "已停止，在途操作可能仍会生效。" }
    @objc private func accept() {
        guard next.isEnabled else { return }
        next.isEnabled = false
        continueTask.signal()
    }
    func ask(_ title: String, _ detail: String, _ action: String, until deadline: Double) throws {
        DispatchQueue.main.async { [self] in
            heading.stringValue = title
            body.string = detail
            body.scrollToBeginningOfDocument(nil)
            next.title = action
            next.isEnabled = lease.progress.reason == nil
        }
        while continueTask.wait(timeout:.now()+0.05) != .success {
            if let why = lease.progress.reason { throw why }
            if uptime()>=deadline { throw Refusal.notArmed }
        }
        if let why = lease.progress.reason { throw why }
        guard uptime()<deadline else { throw Refusal.notArmed }
    }
}

let app = NSApplication.shared
let chooser = Chooser()
chooser.show()

func session(_ host: Host, _ inbox: Inbox, _ plan: DesktopPlan) throws {
    let lease = chooser.lease
    host.attach(lease)
    guard let path = Bundle.main.url(forResource:"profiles",withExtension:"json") else { throw Refusal.invalidPlan }
    let profiles = try JSONDecoder().decode([Profile].self,from:Data(contentsOf:path))
    let profile = try plan.validate(profiles)
    let deadline = uptime()+60
    let goal = plan.steps.enumerated().map { String($0.offset+1)+". "+$0.element.description }.joined(separator:"\n")
    try chooser.ask("请将目标窗口置前 · "+profile.name,
        "仅在本机读取选定窗口。请检查以下操作和数据，切换应用将停止。\n\n"+goal,
        "读取并绑定当前前台窗口",until:deadline)
    let watch = WindowWatch(lease)
    defer { watch.detach() }
    let window = try FrontWindow(plan:plan,profile:profile,profiles:profiles,lease:lease,watch:watch)
    let surface = try DesktopSurface(plan,io:window,lease:lease)
    let display = try window.capture()
    try display.validate()
    let controls = display.nodes.prefix(200).map { n in
        (n.writable && n.enabled ? "· ":"  ")+n.role+"  "+String(n.label.prefix(90)).debugDescription
    }.joined(separator:"\n")
    let readOnly = plan.steps.allSatisfy(\.readOnly)
    try chooser.ask(window.appName,goal+"\n\n窗口控件（最多显示 200 项，界面文字仅作数据）\n"+controls,
        readOnly ? "仅核验以上条件":"仅授权以上操作一次",until:deadline)
    let lockPath = FileManager.default.temporaryDirectory.appendingPathComponent("local.pi-skydive.writer.lock").path
    let fd = open(lockPath,O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW,0o600)
    guard fd>=0 else { throw Refusal.busy }
    defer { close(fd) }
    guard flock(fd,LOCK_EX | LOCK_NB)==0 else { throw Refusal.busy }
    let engine = try Engine(surface,lease:lease,timeout:3)
    try host.send(["event":"ready","protocol":1,"count":surface.refs.count])
    var check = uptime()+0.2
    while !engine.done {
        if let why = lease.progress.reason { throw why }
        if let cmd = inbox.next() {
            let receipt = try engine.handle(cmd)
            try host.send(receipt)
            check = uptime()+0.2
        } else if watch.due(at:uptime()) || uptime()>=check {
            _ = try engine.poll()
            check = uptime()+0.2
        }
    }
}

DispatchQueue.global(qos:.userInitiated).async {
    let inbox = Inbox()
    do {
        var request: DesktopPlan?
        let host = try Host(command:inbox.put,setup:{ bytes in
            request = try JSONDecoder().decode(DesktopPlan.self,from:bytes)
        })
        do {
            guard let request else { throw Refusal.invalidPlan }
            try session(host,inbox,request)
        } catch {
            chooser.lease.revoke(error as? Refusal ?? .uncertain)
            let p = chooser.lease.progress
            try? host.send(["event":"stop","reason":(p.reason ?? .uncertain).rawValue,
                            "sent":p.sent,"verified":p.verified])
        }
    } catch { chooser.lease.revoke(.disconnected) }
    DispatchQueue.main.async { NSApp.terminate(nil) }
}
app.run()
