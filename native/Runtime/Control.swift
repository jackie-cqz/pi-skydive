import AppKit

final class Control: NSObject {
    let lease = Lease()
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 560, height: 128),
                                styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    private let message = NSTextField(labelWithString: "")
    private let grant = NSButton()
    private let stop = NSButton()
    let approved = DispatchSemaphore(value: 0)

    func show(_ plan: Arithmetic?) {
        panel.title = "Pi Skydive · 本次操作"
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        if let f = NSScreen.main?.visibleFrame {
            panel.setFrameTopLeftPoint(NSPoint(x: f.midX - 280, y: f.maxY - 18))
        }
        message.frame = NSRect(x: 18, y: 62, width: 524, height: 52)
        message.lineBreakMode = .byWordWrapping
        message.font = .systemFont(ofSize: 14, weight: .medium)
        message.stringValue = "请在下方选择一个空白测试表单，仅填写两项。"
        panel.contentView?.addSubview(message)
        if let plan {
            message.stringValue = "请先将空闲的系统计算器置于前台，确认没有未完成的算式。\n只输入 " + plan.expression + " =，不会清空原有内容。"
            grant.frame = NSRect(x: 16, y: 15, width: 280, height: 36)
            grant.title = "仅授权前台计算器本次运算"
            grant.bezelStyle = .rounded
            grant.target = self
            grant.action = #selector(approve)
            panel.contentView?.addSubview(grant)
        }
        stop.frame = NSRect(x: 402, y: 15, width: 140, height: 36)
        stop.title = "立即停止"
        stop.bezelStyle = .rounded
        stop.hasDestructiveAction = true
        stop.target = self
        stop.action = #selector(cancel)
        panel.contentView?.addSubview(stop)
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification,
                     NSWorkspace.sessionDidResignActiveNotification] {
            center.addObserver(self, selector: #selector(cancel), name: name, object: nil)
        }
        panel.orderFrontRegardless()
    }

    @objc private func approve() { grant.isEnabled = false; approved.signal() }
    @objc private func cancel() {
        lease.revoke(.stopped)
        message.stringValue = "已撤销写入权限。在途操作可能仍会生效。"
    }
    func progress(_ verified: Int, total: Int) {
        if lease.progress.reason == nil { message.stringValue = "已独立核验 \(verified) / \(total) 项。切换窗口将暂停。" }
    }
}
