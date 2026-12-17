import AppKit
import ApplicationServices

private func attribute(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, key as CFString, &result) == .success else { return nil }
    return result
}

private func string(_ node: AXUIElement, _ key: String) -> String {
    attribute(node, key) as? String ?? ""
}

private func exactlyOne(_ nodes: [AXUIElement]) throws -> AXUIElement {
    guard nodes.count == 1, let first = nodes.first else {
        throw nodes.isEmpty ? Refusal.lostBinding : Refusal.ambiguous
    }
    return first
}

private func tree(_ root: AXUIElement) throws -> [AXUIElement] {
    var result = [root]
    var cursor = 0
    while cursor < result.count {
        guard result.count < 128 else { throw Refusal.ambiguous }
        if let children = attribute(result[cursor], "AXChildren") as? [AXUIElement] {
            result.append(contentsOf: children)
        }
        cursor += 1
    }
    return result
}

// Only the system Calculator's input area can supply display evidence.
final class Calculator: Surface {
    let plan: Arithmetic
    var refs: [String] { plan.refs }
    private let process: NSRunningApplication
    private let app: AXUIElement
    private let window: AXUIElement
    private var display: AXUIElement?
    private var buttons = [String: AXUIElement]()

    init(plan: Arithmetic, watch: WindowWatch) throws {
        self.plan = plan
        let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.calculator")
        guard apps.count == 1, let target = apps.first,
              target.bundleURL?.path == "/System/Applications/Calculator.app" else { throw Refusal.lostBinding }
        process = target
        app = AXUIElementCreateApplication(target.processIdentifier)
        AXUIElementSetMessagingTimeout(app, 0.5)
        window = try exactlyOne(attribute(app, "AXWindows") as? [AXUIElement] ?? [])
        try resolve()
        watch.bind(pid: target.processIdentifier, window: window, requireFocus: true)
    }

    private func checkFocus() throws {
        guard AXIsProcessTrusted(), !process.isTerminated,
              attribute(app, "AXFrontmost") as? Bool == true,
              let focus = attribute(app, "AXFocusedWindow"), CFEqual(focus, window),
              let windows = attribute(app, "AXWindows") as? [AXUIElement], windows.count == 1,
              CFEqual(windows[0], window) else { throw Refusal.lostBinding }
    }

    private func resolve() throws {
        try checkFocus()
        let nodes = try tree(window)
        guard (attribute(window, "AXSheets") as? [AXUIElement] ?? []).isEmpty,
              attribute(window, "AXModal") as? Bool != true,
              !nodes.contains(where: {
                  ["AXSheet", "AXDialog", "AXTextField", "AXTextArea", "AXPopover", "AXDrawer", "AXMenu"]
                      .contains(string($0, "AXRole")) ||
                  ["AXSecureTextField", "AXDialog", "AXSystemDialog"].contains(string($0, "AXSubrole"))
              })
        else { throw Refusal.changed }
        let area = try exactlyOne(nodes.filter {
            string($0, "AXRole") == "AXScrollArea" && string($0, "AXIdentifier").lowercased().contains("input")
        })
        let now = try exactlyOne(tree(area).filter { string($0, "AXRole") == "AXStaticText" })
        if let display, !CFEqual(display, now) { throw Refusal.lostBinding }
        display = now
        let candidates = nodes.filter { string($0, "AXRole") == "AXButton" }
        for ref in Set(refs) {
            let names = ["add":["+", "加", "加号", "plus", "add"], "mul":["×","乘","乘以","multiply","times"],
                         "eq":["=", "等于","等号","equal","equals"]][ref] ?? [String(ref.dropFirst())]
            let button = try exactlyOne(candidates.filter { node in
                ["AXDescription","AXTitle","AXIdentifier","AXValue"].contains { names.contains(string(node, $0).lowercased()) }
            })
            if let old = buttons[ref], !CFEqual(button, old) { throw Refusal.lostBinding }
            buttons[ref] = button
        }
    }

    func matches(_ count: Int) throws -> Bool {
        try resolve()
        guard let display else { throw Refusal.uncertain }
        let value = string(display, "AXValue")
        guard !value.isEmpty else { throw Refusal.uncertain }
        return plan.matches(value, at: count)
    }

    func perform(_ index: Int) throws {
        guard let button = buttons[refs[index]], attribute(button, "AXEnabled") as? Bool == true
        else { throw Refusal.changed }
        try checkFocus()
        AXUIElementSetMessagingTimeout(button, 0.5)
        let result = AXUIElementPerformAction(button, "AXPress" as CFString)
        guard result == .success else { throw Refusal.uncertain }
    }
}
