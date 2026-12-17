import AppKit
import ApplicationServices

func attr(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

func string(_ element: AXUIElement, _ name: String) -> String {
    attr(element, name) as? String ?? ""
}

func windows(_ app: AXUIElement) -> [AXUIElement] {
    attr(app, "AXWindows") as? [AXUIElement] ?? []
}

func walk(_ root: AXUIElement) -> [AXUIElement]? {
    var nodes = [root]
    var i = 0
    while i < nodes.count {
        if nodes.count > 256 { return nil }
        if let children = attr(nodes[i], "AXChildren") as? [AXUIElement] {
            nodes.append(contentsOf: children)
        }
        i += 1
    }
    return nodes
}

func pressable(_ element: AXUIElement) -> Bool {
    var actions: CFArray?
    return AXUIElementCopyActionNames(element, &actions) == .success &&
        (actions as? [String])?.contains("AXPress") == true &&
        attr(element, "AXEnabled") as? Bool == true
}

// Never export Calculator contents, window titles, history or the raw AX tree.
func calculator() {
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.calculator")
    guard apps.count == 1, let target = apps.first,
          target.bundleURL?.path == "/System/Applications/Calculator.app" else {
        print("FAIL calculator_instances", apps.count)
        return
    }
    let app = AXUIElementCreateApplication(target.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 1)
    let list = windows(app)
    guard list.count == 1, let window = list.first, let nodes = walk(window) else {
        print("FAIL calculator_windows", list.count)
        return
    }
    print("windows=1 nodes=\(nodes.count)")
    let buttons = nodes.filter { string($0, "AXRole") == "AXButton" }
    let symbols = [["7", "七", "seven"], ["+", "加", "加号", "plus", "add"],
                   ["2", "二", "two"], ["=", "等于", "等号", "equals", "equal"]]
    var unique = true
    for names in symbols {
        let matches = buttons.filter { button in
            ["AXDescription","AXTitle","AXIdentifier","AXValue"].contains {
                names.contains(string(button, $0).lowercased())
            }
        }
        let enabled = matches.filter(pressable).count
        print("button", names[0], "matches", matches.count, "enabledPress", enabled)
        unique = unique && matches.count == 1 && enabled == 1
        if names[0] == "+", let plus = matches.first {
            print("plusSelectedBool", attr(plus, "AXSelected") is Bool,
                  "plusValueBool", attr(plus, "AXValue") is Bool)
        }
    }
    for node in nodes {
        let role = string(node, "AXRole")
        guard ["AXStaticText", "AXTextField", "AXTextArea", "AXGroup", "AXScrollArea"].contains(role) else { continue }
        let id = string(node, "AXIdentifier").lowercased()
        let label = string(node, "AXDescription").lowercased()
        let hints = ["display","result","expression","input","output","显示","结果","表达式","输入","算式"]
            .filter { id.contains($0) || label.contains($0) }
        let value = string(node, "AXValue")
        print(role, "fieldHints", hints, "hasValue", !value.isEmpty, "zero", value == "0",
              "hasLabel", !label.isEmpty, "hasID", !id.isEmpty)
    }
    let again = windows(app)
    guard !target.isTerminated, again.count == 1, CFEqual(window, again[0]) else {
        print("FAIL unstable_window")
        return
    }
    print("stableWindow=true uniqueButtons=\(unique)")
    print("PASS inspection_only")
}

// A separate local process owns the entire test UI and exits on its own.
final class Fixture: NSObject {
    let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 300, height: 112),
                          styleMask: [.titled], backing: .buffered, defer: false)
    let output = NSTextField(labelWithString: "0")
    var count = 0
    @objc func increment() {
        count += 1
        output.stringValue = String(count)
    }
    func run() {
        window.title = "Pi Skydive P0"
        let button = NSButton(title: "P0 +1", target: self, action: #selector(increment))
        button.frame = NSRect(x: 20, y: 20, width: 120, height: 36)
        button.setAccessibilityIdentifier("p0.button")
        output.frame = NSRect(x: 30, y: 70, width: 120, height: 24)
        output.setAccessibilityIdentifier("p0.output")
        window.contentView?.addSubview(button)
        window.contentView?.addSubview(output)
        window.orderFrontRegardless()
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { NSApp.terminate(nil) }
        NSApp.run()
    }
}

func fixture() throws {
    let child = Process()
    child.executableURL = Bundle.main.executableURL
    child.arguments = ["child"]
    try child.run()
    defer { if child.isRunning { child.terminate() } }
    let app = AXUIElementCreateApplication(child.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 1)
    let deadline = ProcessInfo.processInfo.systemUptime + 5
    var controls = [AXUIElement]()
    while child.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
        let list = windows(app)
        if list.count == 1, let nodes = walk(list[0]), nodes.count >= 3 {
            controls = nodes
            break
        }
        Thread.sleep(forTimeInterval: 0.025)
    }
    let buttons = controls.filter { string($0, "AXIdentifier") == "p0.button" }
    let outputs = controls.filter { string($0, "AXIdentifier") == "p0.output" }
    guard buttons.count == 1, outputs.count == 1,
          let button = buttons.first, let output = outputs.first,
          string(button, "AXRole") == "AXButton", pressable(button),
          string(output, "AXRole") == "AXStaticText", string(output, "AXValue") == "0" else {
        print("FAIL fixture_binding", controls.count, buttons.count, outputs.count)
        return
    }
    for n in 1...10 {
        let list = windows(app)
        guard child.isRunning, list.count == 1, CFEqual(controls[0], list[0]),
              string(output, "AXValue") == String(n - 1) else {
            print("FAIL fixture_changed")
            return
        }
        let start = DispatchTime.now().uptimeNanoseconds
        let status = AXUIElementPerformAction(button, "AXPress" as CFString)
        guard status == .success else { print("FAIL press", status.rawValue); return }
        while string(output, "AXValue") != String(n) {
            if DispatchTime.now().uptimeNanoseconds - start > 1_000_000_000 {
                print("FAIL timeout", n)
                return
            }
            Thread.sleep(forTimeInterval: 0.001)
        }
        print("sample", n, "ms", Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6)
    }
    print("PASS fixture")
}

let mode = CommandLine.arguments.dropFirst().first ?? "status"
if mode == "child" {
    _ = NSApplication.shared
    let ui = Fixture()
    ui.run()
} else if mode == "request" {
    let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    print("PASS request trustedBefore", AXIsProcessTrustedWithOptions(options))
} else if !AXIsProcessTrusted() {
    print("FAIL AX_not_trusted")
} else {
    switch mode {
    case "calculator": calculator()
    case "fixture": try fixture()
    case "status": print("PASS trusted")
    default: print("FAIL unknown_mode")
    }
}
