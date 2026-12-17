import AppKit

let scenarios = ["preview", "normal", "other", "replay", "duplicateField", "tamper",
                 "close", "replace", "noReceipt", "stall", "stopBefore", "stopDuring", "stopBetween", "expire"]

private final class Audit {
    private let lock = NSLock()
    private var selection: String?
    private var a = 0, b = 0
    private var stopMS: Double?
    private var stopAt: Int?
    let finished = DispatchSemaphore(value: 0)

    func observe(_ pipe: Pipe, lease: Lease, panel: StopPanel, mode: String) {
        DispatchQueue.global().async { [self] in
            defer { finished.signal() }
            while true {
                let bytes = pipe.fileHandleForReading.availableData
                if bytes.isEmpty { return }
                for byte in bytes {
                    switch byte {
                    case 65, 66: lock.withLock { selection = byte == 65 ? "A" : "B" }
                    case 97: lock.withLock { a += 1 }
                    case 98: lock.withLock { b += 1 }
                    case 33 where mode == "stopDuring": click(lease, panel)
                    default: break
                    }
                }
            }
        }
    }

    var selected: String? { lock.withLock { selection } }

    func click(_ lease: Lease, _ panel: StopPanel) {
        let start = uptime()
        DispatchQueue.main.sync { panel.testClick(lease) }
        lock.withLock {
            stopMS = (uptime() - start) * 1000
            stopAt = lease.progress.sent
        }
    }

    func report() -> [String: Any] {
        lock.withLock {
            var row: [String: Any] = ["writesA": a, "writesB": b, "selected": selection ?? "-"]
            if let stopMS, let stopAt { row["stopMS"] = stopMS; row["sentAtStop"] = stopAt }
            return row
        }
    }
}

func runCase(mode: String, host: Host, panel: StopPanel) throws -> [String: Any] {
    let lease = Lease()
    host.attach(lease)
    DispatchQueue.main.sync { panel.begin(lease, mode: mode) }
    if let reason = lease.progress.reason { throw reason }
    let child = Process()
    child.executableURL = Bundle.main.executableURL
    child.arguments = ["fixture", mode]
    child.standardInput = FileHandle.nullDevice
    let pipe = Pipe()
    child.standardOutput = pipe
    try child.run()
    let audit = Audit()
    audit.observe(pipe, lease: lease, panel: panel, mode: mode)
    let until = uptime() + (mode == "demo" ? 60 : 4)
    var outcome: Outcome
    var times: [Double] = []
    do {
        while audit.selected == nil {
            if let reason = lease.progress.reason { throw reason }
            guard child.isRunning else { throw Refusal.lostBinding }
            if uptime() >= until { throw Refusal.notArmed }
            Thread.sleep(forTimeInterval: 0.02)
        }
        guard let name = audit.selected, mode != "preview" else { throw Refusal.notArmed }
        let target = try AXTarget(child: child, name: name, requireFocus: mode == "demo")
        if mode == "stopBefore" { audit.click(lease, panel) }
        if mode == "demo" {
            DispatchQueue.main.sync { panel.update(lease, text: "已选择窗口 " + name + "，即将开始填写。") }
            Thread.sleep(forTimeInterval: 0.5)
        }
        let start = uptime()
        let executor = Executor(lease: lease, target: target) { n in
            times.append((uptime() - start) * 1000)
            if n == 1 {
                if mode == "stopBetween" { audit.click(lease, panel) }
                if mode == "disconnect" || mode == "silence" {
                    try? host.send(["event": "first"])
                    Thread.sleep(forTimeInterval: 2.1)
                }
                if mode == "demo" {
                    DispatchQueue.main.sync { panel.update(lease, text: "代号已核验，下一步填写数量。") }
                    Thread.sleep(forTimeInterval: 1.5)
                }
            }
        }
        let steps: [Step] = mode == "replay" ? [.code, .code, .quantity, .quantity] : Step.allCases
        outcome = executor.run(plan: steps, seconds: mode == "expire" ? 0 : 30)
    } catch {
        let failure = error as? Refusal ?? .uncertain
        lease.revoke(failure)
        outcome = Outcome(sent: 0, verified: 0, reason: failure)
    }
    if mode == "demo" {
        DispatchQueue.main.sync { panel.finish(outcome) }
        Thread.sleep(forTimeInterval: 2)
    }
    if child.isRunning { child.terminate() }
    guard audit.finished.wait(timeout: .now() + 3) == .success else { throw Refusal.uncertain }
    var row = audit.report()
    row["mode"] = mode
    row["state"] = outcome.state
    row["reason"] = outcome.reason?.rawValue ?? "-"
    row["sent"] = outcome.sent
    row["verified"] = outcome.verified
    row["verifiedMS"] = times
    if let late = outcome.lateMatch { row["lateMatch"] = late }
    return row
}
