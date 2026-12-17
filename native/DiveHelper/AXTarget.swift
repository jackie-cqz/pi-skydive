import AppKit
import ApplicationServices

private func attr(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

private func text(_ element: AXUIElement, _ key: String) -> String? {
    attr(element, key) as? String
}

private func unique(_ elements: [AXUIElement]) throws -> AXUIElement {
    guard elements.count == 1, let element = elements.first else {
        throw elements.isEmpty ? Refusal.lostBinding : Refusal.ambiguous
    }
    return element
}

private struct Binding {
    let window: AXUIElement
    let code: AXUIElement
    let quantity: AXUIElement
    let receipt: AXUIElement

    func matches(_ other: Binding) -> Bool {
        CFEqual(window, other.window) && CFEqual(code, other.code) &&
        CFEqual(quantity, other.quantity) && CFEqual(receipt, other.receipt)
    }

    func snapshot() throws -> Snapshot {
        guard let a = text(code, "AXValue"), let b = text(quantity, "AXValue"),
              let r = text(receipt, "AXValue") else { throw Refusal.uncertain }
        return Snapshot(code: a, quantity: b, receipt: r)
    }
}

// Constructed only for a live child started from this exact app executable.
final class AXTarget: Target {
    private let child: Process
    private let app: AXUIElement
    private let name: String
    private let requireFocus: Bool
    private var original: Binding?
    private var position: CGPoint?

    func boundWindow() throws -> AXUIElement {
        guard let original else { throw Refusal.lostBinding }
        return original.window
    }

    func positionChanged() throws -> Bool {
        var current = CGPoint.zero
        guard let original, let value = attr(original.window, "AXPosition"),
              CFGetTypeID(value) == AXValueGetTypeID(),
              AXValueGetValue(value as! AXValue, .cgPoint, &current)
        else { throw Refusal.lostBinding }
        defer { position = current }
        return position.map { $0 != current } ?? false
    }

    init(child: Process, name: String, requireFocus: Bool) throws {
        guard child.executableURL == Bundle.main.executableURL, child.isRunning,
              ["A", "B"].contains(name) else { throw Refusal.lostBinding }
        self.child = child
        self.app = AXUIElementCreateApplication(child.processIdentifier)
        self.name = name
        self.requireFocus = requireFocus
        AXUIElementSetMessagingTimeout(app, 0.75)
        original = try resolve()
    }

    private func resolve() throws -> Binding {
        guard AXIsProcessTrusted() else { throw Refusal.untrusted }
        guard child.isRunning, let windows = attr(app, "AXWindows") as? [AXUIElement]
        else { throw Refusal.lostBinding }
        let window = try unique(windows.filter { text($0, "AXTitle") == "Pi Dive · 样本 " + name })
        if requireFocus {
            guard (attr(app, "AXFrontmost") as? Bool) == true,
                  let focus = attr(app, "AXFocusedWindow"), CFEqual(focus, window)
            else { throw Refusal.lostBinding }
        }
        guard (attr(window, "AXMinimized") as? Bool) == false else { throw Refusal.lostBinding }
        guard (attr(window, "AXSheets") as? [AXUIElement] ?? []).isEmpty,
              attr(window, "AXModal") as? Bool != true else { throw Refusal.changed }
        var nodes = [window]
        var i = 0
        while i < nodes.count {
            guard nodes.count <= 60 else { throw Refusal.ambiguous }
            if let children = attr(nodes[i], "AXChildren") as? [AXUIElement] {
                nodes.append(contentsOf: children)
            }
            i += 1
        }
        for node in nodes {
            let role = text(node,"AXRole") ?? ""
            let subrole = text(node,"AXSubrole") ?? ""
            if ["AXSheet","AXDialog","AXDrawer","AXPopover","AXTextArea","AXMenu"].contains(role) ||
               ["AXSecureTextField","AXDialog","AXSystemDialog"].contains(subrole) ||
               (role == "AXTextField" && !["code","quantity"].contains(text(node,"AXIdentifier") ?? "")) {
                throw Refusal.changed
            }
        }
        func control(_ id: String, role: String) throws -> AXUIElement {
            let node = try unique(nodes.filter { text($0, "AXIdentifier") == id })
            guard text(node, "AXRole") == role else { throw Refusal.lostBinding }
            if role == "AXTextField" {
                var settable: DarwinBoolean = false
                guard attr(node, "AXEnabled") as? Bool == true,
                      AXUIElementIsAttributeSettable(node, "AXValue" as CFString, &settable) == .success,
                      settable.boolValue else { throw Refusal.lostBinding }
                AXUIElementSetMessagingTimeout(node, 0.75)
            }
            return node
        }
        let now = try Binding(window: window, code: control("code", role: "AXTextField"),
                              quantity: control("quantity", role: "AXTextField"),
                              receipt: control("receipt", role: "AXStaticText"))
        if let original, !original.matches(now) { throw Refusal.lostBinding }
        return now
    }

    func read() throws -> Snapshot { try resolve().snapshot() }

    func apply(_ step: Step) throws {
        guard let bound = original, child.isRunning else { throw Refusal.lostBinding }
        let field = step == .code ? bound.code : bound.quantity
        let status = AXUIElementSetAttributeValue(field, "AXValue" as CFString, step.value as CFString)
        if status == .cannotComplete { throw Refusal.timeout }
        guard status == .success else { throw Refusal.uncertain }
    }
}
