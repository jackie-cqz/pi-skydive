import AppKit

final class StopPanel: NSObject {
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 520, height: 106),
                                styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    private let status = NSTextField(labelWithString: "")
    private let button = NSButton()
    private var lease: Lease?
    private var demo = false
    private var injectingStop = false
    private(set) var halted = false

    override init() {
        super.init()
        panel.title = "Pi Dive · 本机助手"
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        if let f = NSScreen.main?.visibleFrame {
            panel.setFrameTopLeftPoint(NSPoint(x: f.midX - 260, y: f.midY + 255))
        }
        let label = NSTextField(labelWithString: "仅限自建表单  ·  最多两次写入")
        label.font = .systemFont(ofSize: 16, weight: .semibold)
        label.frame = NSRect(x: 20, y: 61, width: 360, height: 25)
        status.frame = NSRect(x: 20, y: 20, width: 370, height: 32)
        status.lineBreakMode = .byWordWrapping
        button.frame = NSRect(x: 380, y: 30, width: 122, height: 44)
        button.bezelStyle = .rounded
        button.title = "立即停止"
        button.keyEquivalent = "\u{1b}"
        button.hasDestructiveAction = true
        button.target = self
        button.action = #selector(stop)
        for view in [label, status, button] { panel.contentView?.addSubview(view) }
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            center.addObserver(self, selector: #selector(suspendSession), name: name, object: nil)
        }
    }

    func begin(_ lease: Lease, mode: String) {
        guard !halted else { lease.revoke(.stopped); return }
        self.lease = lease
        demo = mode == "demo"
        status.stringValue = demo ? "预览中。在 A 或 B 中确认本次填写。" : "本地验证 · " + mode
        panel.orderFrontRegardless()
    }

    func update(_ lease: Lease, text: String) {
        if self.lease === lease && lease.progress.reason == nil { status.stringValue = text }
    }

    func finish(_ outcome: Outcome) {
        button.isEnabled = false
        switch outcome.state {
        case "verified": status.stringValue = "已完成，两个字段均已回读核验。"
        case "unverified": status.stringValue = "已停止。第 \(outcome.sent) 次写入结果不确定，不自动重试。"
        case "cancelled": status.stringValue = "已取消。已核验 \(outcome.verified) 项。"
        default: status.stringValue = "已暂停。已核验 \(outcome.verified) 项，请重新启动演示。"
        }
    }

    @objc private func stop() {
        if !injectingStop { halted = true }
        lease?.revoke(.stopped)
        status.stringValue = "已停止。正在核对已受理的动作。"
    }
    @objc private func suspendSession() {
        halted = true
        lease?.revoke(.sleep)
    }

    // Exercise the actual button action on the main thread, including while AX blocks.
    func testClick(_ lease: Lease) {
        guard self.lease === lease, !demo else { return }
        injectingStop = true
        defer { injectingStop = false }
        button.sendAction(button.action, to: button.target)
    }
}
