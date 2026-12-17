import AppKit
import ApplicationServices

private func readAX(_ e: AXUIElement, _ key: String) throws -> CFTypeRef? {
    var value: CFTypeRef?
    switch AXUIElementCopyAttributeValue(e,key as CFString,&value) {
    case .success: return value
    case .attributeUnsupported, .noValue: return nil
    default: throw Refusal.uncertain
    }
}

private func writable(_ e: AXUIElement, _ key: String) -> Bool {
    var flag: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(e,key as CFString,&flag) == .success && flag.boolValue
}

private func canPress(_ e: AXUIElement) -> Bool {
    var names: CFArray?
    return AXUIElementCopyActionNames(e,&names) == .success && (names as? [String])?.contains("AXPress") == true
}

private func elementAX(_ e: AXUIElement, _ key: String) throws -> AXUIElement? {
    guard let item = try readAX(e,key), CFGetTypeID(item)==AXUIElementGetTypeID() else { return nil }
    return (item as! AXUIElement)
}

// The user chooses a specific window by bringing it to the foreground before binding.
final class FrontWindow: DesktopIO {
    private let process: NSRunningApplication
    private let app, window: AXUIElement
    private let profile: Profile
    private let mapper = Mapper<AXUIElement>(read:{ element,key in
        if key == "AXTitleUIElement" { return try elementAX(element,key) }
        let raw = try readAX(element,key)
        if key == "AXColumnIndexRange" || key == "AXRowIndexRange" {
            guard let raw, CFGetTypeID(raw)==AXValueGetTypeID() else { return nil }
            var range = CFRange()
            guard AXValueGetValue(raw as! AXValue,.cfRange,&range), range.length==1 else { throw Refusal.ambiguous }
            return range.location
        }
        return raw
    },writable:writable,pressable:canPress)
    private var document: String?
    private let lease: Lease
    let appName: String

    init(plan: DesktopPlan, profile: Profile, profiles: [Profile], lease: Lease, watch: WindowWatch) throws {
        guard AXIsProcessTrusted(), let target = NSWorkspace.shared.frontmostApplication,
              target.activationPolicy == .regular, let bundle = target.bundleIdentifier,
              let name = target.localizedName, !risky(name), !risky(bundle)
        else { throw Refusal.lostBinding }
        let denied = ["com.apple.terminal","com.apple.systempreferences","com.apple.securityagent",
                      "com.apple.keychainaccess","com.apple.passwords","com.apple.scripteditor2",
                      "com.apple.automator","com.apple.shortcuts","com.apple.calculator","com.googlecode.iterm2"]
        guard !denied.contains(bundle.lowercased()) else { throw Refusal.invalidPlan }
        if profile.id == "generic" {
            guard !profiles.contains(where:{$0.bundle == bundle}) else { throw Refusal.invalidPlan }
        } else if profile.bundle != bundle { throw Refusal.lostBinding }
        self.lease = lease
        self.profile = profile
        appName = name+" ("+bundle+")"
        process = target
        app = AXUIElementCreateApplication(target.processIdentifier)
        AXUIElementSetMessagingTimeout(app,0.5)
        guard let focused = try elementAX(app,"AXFocusedWindow") else { throw Refusal.lostBinding }
        window = focused
        document = try readAX(window,"AXDocument") as? String
        mapper.verificationLabels = plan.verificationLabels
        try verifyWindow()
        watch.bind(pid:target.processIdentifier,window:window,requireFocus:true)
    }

    private func verifyWindow() throws {
        if let reason = lease.progress.reason { throw reason }
        guard AXIsProcessTrusted() else { throw Refusal.untrusted }
        guard !process.isTerminated, NSWorkspace.shared.frontmostApplication?.processIdentifier == process.processIdentifier,
              try readAX(app,"AXFrontmost") as? Bool == true,
              let focused = try elementAX(app,"AXFocusedWindow"), CFEqual(focused,window),
              try readAX(window,"AXMinimized") as? Bool != true,
              try readAX(window,"AXModal") as? Bool != true,
              try (readAX(window,"AXSheets") as? [AXUIElement] ?? []).isEmpty,
              try readAX(window,"AXDocument") as? String == document
        else { throw Refusal.lostBinding }
    }

    func capture() throws -> Frame {
        try verifyWindow()
        let frame = try mapper.capture(window,browser:profile.family=="browser") {
            if let reason = lease.progress.reason { throw reason }
        }
        try verifyWindow()
        return frame
    }

    func commit(_ binding: Binding) throws {
        guard let before = binding.before else { throw Refusal.lostBinding }
        let item = try mapper.recheck(before)
        if let parent = try elementAX(item,"AXWindow"), !CFEqual(parent,window) { throw Refusal.lostBinding }
        try verifyWindow()
        if let reason = lease.progress.reason { throw reason }
        let result: AXError
        switch binding.step.op {
        case "select": result = AXUIElementSetAttributeValue(item,"AXSelected" as CFString,kCFBooleanTrue)
        case "press","toggle": result = AXUIElementPerformAction(item,"AXPress" as CFString)
        case "scroll":
            guard let p = Double(binding.after ?? "") else { throw Refusal.invalidPlan }
            result = AXUIElementSetAttributeValue(item,"AXValue" as CFString,NSNumber(value:p))
        case "fill","append","replace","cell":
            guard let value = binding.after else { throw Refusal.invalidPlan }
            result = AXUIElementSetAttributeValue(item,"AXValue" as CFString,value as CFString)
        default: throw Refusal.invalidPlan
        }
        guard result == .success else { throw Refusal.uncertain }
    }
}
