import ApplicationServices
import Foundation

// Callbacks run on the main run loop. Never query AX or capture UI text there.
final class WindowWatch {
    private let lease: Lease
    private let lock = NSLock()
    private var inspectAfter: Double?
    private var observer: AXObserver?

    init(_ lease: Lease) { self.lease = lease }

    func bind(pid: pid_t, window: AXUIElement, requireFocus: Bool) {
        let application = AXUIElementCreateApplication(pid)
        var created: AXObserver?
        let status = AXObserverCreate(pid, { _, _, notification, context in
            guard let context else { return }
            let watch = Unmanaged<WindowWatch>.fromOpaque(context).takeUnretainedValue()
            watch.receive(notification as String)
        }, &created)
        guard status == .success, let created else { return }
        observer = created
        let context = Unmanaged.passUnretained(self).toOpaque()
        func listen(_ element: AXUIElement, _ names: [String]) {
            for name in names {
                // A missing or unsupported notification leaves the periodic read in place.
                _ = AXObserverAddNotification(created, element, name as CFString, context)
            }
        }
        if requireFocus {
            listen(application, ["AXApplicationDeactivated", "AXApplicationHidden", "AXFocusedWindowChanged"])
        }
        listen(application, ["AXWindowCreated", "AXSheetCreated", "AXDrawerCreated", "AXValueChanged", "AXMenuOpened"])
        listen(window, ["AXUIElementDestroyed", "AXWindowMiniaturized", "AXWindowMoved", "AXWindowResized",
                        "AXMoved", "AXResized", "AXLayoutChanged"])
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(created), .commonModes)
    }

    func receive(_ name: String) {
        switch name {
        case "AXValueChanged", "AXMoved", "AXResized", "AXWindowMoved", "AXWindowResized", "AXLayoutChanged":
            lock.withLock { if inspectAfter == nil { inspectAfter = uptime() + 0.05 } }
        case "AXWindowCreated", "AXSheetCreated", "AXDrawerCreated":
            lease.revoke(.changed)
        default:
            lease.revoke(.lostBinding)
        }
    }

    func due(at time: Double) -> Bool {
        lock.withLock {
            guard let deadline = inspectAfter, time >= deadline else { return false }
            inspectAfter = nil
            return true
        }
    }

    // Keep self alive until any already-running callback has returned.
    func detach() {
        DispatchQueue.main.async { [self] in
            if let observer {
                CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
                self.observer = nil
            }
        }
    }
}
