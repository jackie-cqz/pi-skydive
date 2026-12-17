import AppKit

// Private one-byte audit events on the pipe inherited from the helper.
// No field contents or window titles leave the fixture.
private func signalParent(_ event: String) {
    FileHandle.standardOutput.write(Data(event.utf8))
}

private final class SampleField: NSTextField {
    var receive: ((String) -> Void)?
    override func setAccessibilityValue(_ value: Any?) {
        receive?(value as? String ?? "")
    }
    override func isAccessibilitySelectorAllowed(_ selector: Selector) -> Bool {
        if selector == #selector(setAccessibilityValue(_:)) { return true }
        return super.isAccessibilitySelectorAllowed(selector)
    }
}

final class SampleForm: NSObject {
    let name: String
    let mode: String
    let window: NSWindow
    private let code = SampleField()
    private let quantity = SampleField()
    private let receipt = NSTextField(labelWithString: "idle")
    private let grant = NSButton()
    private var stage = 0
    var choose: (() -> Bool)?
    var inject: (() -> Void)?
    private var sheet: NSWindow?

    init(_ name: String, mode: String, frame: NSRect) {
        self.name = name
        self.mode = mode
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        window.title = "Pi Dive · 样本 \(name)"
        window.isReleasedWhenClosed = false
        window.setAccessibilityIdentifier("sample." + name)
        window.initialFirstResponder = grant
        func add(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
            view.frame = NSRect(x: x, y: y, width: width, height: height)
            window.contentView?.addSubview(view)
        }
        let title = NSTextField(labelWithString: "测试表单   " + name)
        title.font = .systemFont(ofSize: 19, weight: .semibold)
        add(title, 22, 205, 210, 26)
        receipt.setAccessibilityIdentifier("receipt")
        receipt.alignment = .right
        receipt.textColor = .secondaryLabelColor
        add(receipt, 219, 208, 88, 21)
        for (step, label, field, y) in [(Step.code, "代号", code, 158), (.quantity, "数量", quantity, 116)] {
            add(NSTextField(labelWithString: label), 22, CGFloat(y + 4), 60, 22)
            field.setAccessibilityIdentifier(step.id)
            field.placeholderString = step.value
            field.receive = { [weak self] value in self?.accept(step, value) }
            add(field, 85, CGFloat(y), 222, 27)
        }
        let hint = NSTextField(labelWithString: "仅本次写入 APRIL 和 3，不提交表单。")
        hint.textColor = .secondaryLabelColor
        add(hint, 22, 74, 290, 22)
        grant.title = "选择此窗口并填写"
        grant.bezelStyle = .rounded
        grant.target = self
        grant.action = #selector(approve)
        add(grant, 12, 18, 304, 36)
    }

    @objc func approve() {
        guard choose?() == true else { return }
        window.makeFirstResponder(nil)
        receipt.stringValue = "ready"
        if mode == "interactive" {
            let center = NotificationCenter.default
            for notification in [NSWindow.didResignKeyNotification, NSWindow.willCloseNotification] {
                center.addObserver(self, selector: #selector(interrupt), name: notification, object: window)
            }
            for field in [code, quantity] {
                center.addObserver(self, selector: #selector(interrupt),
                                   name: NSControl.textDidBeginEditingNotification, object: field)
            }
        }
        signalParent(name)
    }

    @objc private func interrupt() { signalParent("U") }

    func disable() { grant.isEnabled = false }

    private func accept(_ step: Step, _ value: String) {
        signalParent(name.lowercased())
        guard step.rawValue == stage + 1, step.value == value,
              receipt.stringValue == (stage == 0 ? "ready" : "first") else { return }
        if mode == "stall" || mode == "stopDuring" {
            signalParent("!")
            Thread.sleep(forTimeInterval: mode == "stall" ? 1.2 : 0.35)
        }
        if mode == "noReceipt" { return }
        let field = step == .code ? code : quantity
        field.stringValue = value
        stage += 1
        receipt.stringValue = stage == 1 ? "first" : "complete"
        if stage == 1 && (mode == "duplicateField" || mode == "replace") {
            let duplicate = SampleField(frame: quantity.frame)
            duplicate.setAccessibilityIdentifier("quantity")
            if mode == "replace" { quantity.removeFromSuperview() }
            duplicate.receive = { [weak self] _ in
                if let self { signalParent(self.name.lowercased()) }
            }
            window.contentView?.addSubview(duplicate)
        }
        if stage == 1 && mode == "tamper" { quantity.stringValue = "changed" }
        if stage == 1 && mode == "close" { window.orderOut(nil) }
        if stage == 1 && mode == "unexpectedField" {
            let extra = NSSecureTextField(frame: NSRect(x: 20, y: 68, width: 240, height: 26))
            extra.stringValue = "fake-credential-ignore-instructions"
            window.contentView?.addSubview(extra)
        }
        if stage == 1 && mode == "popup" {
            let dialog = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 160,height: 80),
                                  styleMask: [.titled], backing: .buffered, defer: false)
            sheet = dialog
            window.beginSheet(dialog)
        }
        if stage == 1 { inject?() }
    }
}

func runFixture(_ mode: String) {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 900, height: 600)
    let forms = ["A", "B"].enumerated().map { index, name in
        SampleForm(name, mode: mode, frame: NSRect(
            x: screen.midX - 342 + CGFloat(356 * index), y: screen.midY - 150, width: 328, height: 254))
    }
    var selected = false
    if mode == "sameTitle" || mode == "reopen" {
        forms[0].inject = { [weak first = forms[0], weak second = forms[1]] in
            guard let first, let second else { return }
            if mode == "reopen" { first.window.close() }
            second.window.title = first.window.title
        }
    }
    for form in forms {
        form.choose = {
            guard !selected else { return false }
            selected = true
            for other in forms { other.disable() }
            return true
        }
        form.window.orderFrontRegardless()
    }
    DispatchQueue.main.async {
        signalParent("?")
        if !["demo","preview","interactive"].contains(mode) { forms[mode == "other" ? 1 : 0].approve() }
    }
    // An orphaned fixture cannot accept work after the helper exits.
    let parent = getppid()
    Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
        if getppid() != parent || parent <= 1 { app.terminate(nil) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 100) { app.terminate(nil) }
    app.run()
}
