import AppKit

private final class Audit {
    let lock = NSLock()
    var chosen: UInt8?
    var requests = 0
    var other = 0
    func receive(_ byte: UInt8, lease: Lease) {
        lock.withLock {
            if byte == 65 || byte == 66 { chosen = byte }
            if byte == 85 { lease.revoke(.changed) }
            if byte == 97 || byte == 98 {
                requests += 1
                if byte - 32 != chosen { other += 1 }
                if byte - 32 != chosen || requests > lease.progress.sent { lease.revoke(.changed) }
            }
        }
    }
}

final class FormTarget: Surface {
    let refs = ["code", "quantity"]
    let child: Process
    private let target: AXTarget
    private let audit = Audit()
    var counts: (writes: Int, other: Int) {
        audit.lock.withLock { (audit.requests, audit.other) }
    }

    init(lease: Lease, test: String?, watch: WindowWatch, probe: StopProbe?) throws {
        let process = Process()
        child = process
        process.executableURL = Bundle.main.executableURL
        let blocking = test == "inFlight" || test == "fullQueue"
        process.arguments = ["fixture", blocking ? "stopDuring" : (test ?? "interactive")]
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let inbox = Inbox()
        DispatchQueue.global().async { [audit] in
            while true {
                let bytes = pipe.fileHandleForReading.availableData
                if bytes.isEmpty { return }
                for byte in bytes {
                    audit.receive(byte, lease: lease)
                    if byte == 33, blocking, let probe { probe.gate(probe.phase) }
                    if byte == 97 {
                        if test == "focusEvent" { watch.receive("AXFocusedWindowChanged") }
                        if test == "permissionEvent" { lease.revoke(.untrusted) }
                        if test == "disconnectEvent" { lease.revoke(.disconnected) }
                    }
                    if byte == 65 || byte == 66 { _ = inbox.put(byte == 65 ? "A" : "B") }
                }
            }
        }
        do {
            let deadline = uptime() + 60
            while true {
                if let reason = lease.progress.reason { throw reason }
                guard process.isRunning && uptime() < deadline else { throw Refusal.notArmed }
                if let name = inbox.next() {
                    target = try AXTarget(child: process, name: name, requireFocus: test == nil)
                    watch.bind(pid: process.processIdentifier, window: try target.boundWindow(), requireFocus: test == nil)
                    break
                }
            }
        } catch {
            if process.isRunning { process.terminate() }
            throw error
        }
    }
    deinit { if child.isRunning { child.terminate() } }
    func matches(_ count: Int) throws -> Bool {
        let read = try target.read()
        guard read == .expected(count) else { return false }
        let limit = uptime() + 0.05
        while audit.lock.withLock({ audit.requests < count }) {
            guard uptime() < limit else { throw Refusal.uncertain }
            Thread.sleep(forTimeInterval: 0.001)
        }
        return true
    }
    func perform(_ index: Int) throws { try target.apply(index == 0 ? .code : .quantity) }
    func layoutChanged() throws -> Bool { try target.positionChanged() }
}
