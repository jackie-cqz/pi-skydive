import AppKit
import ApplicationServices

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? "status"
if mode == "fixture", args.count == 2 { runFixture(args[1]); exit(0) }
if mode == "request" {
    let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    print(AXIsProcessTrustedWithOptions(options) ? "V1 trusted" : "V1 requested")
    exit(0)
}
if mode == "status" {
    print(AXIsProcessTrusted() ? "V1 trusted" : "V1 untrusted")
    exit(0)
}
guard AXIsProcessTrusted(), args.count == 2, ["run","test"].contains(mode) else { exit(1) }

let app = NSApplication.shared
let control = Control()
let spec = args[1]
let arithmetic = try? Arithmetic(spec)
if mode == "test" {
    guard (["normal","other","tamper","replace","duplicateField","close","stall","noReceipt",
            "sameTitle","popup","unexpectedField","reopen","focusEvent","permissionEvent","disconnectEvent"]
           + StopProbe.phases).contains(spec)
    else { exit(2) }
} else if spec != "form" && arithmetic == nil { exit(2) }
control.show(arithmetic)

func session(_ host: Host, _ inbox: Inbox) throws {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("local.pi-skydive.writer.lock").path
    let lock = open(path, O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0o600)
    guard lock >= 0 else { throw Refusal.busy }
    defer { close(lock) }
    guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw Refusal.busy }
    let lease = control.lease
    host.attach(lease)
    let watch = WindowWatch(lease)
    defer { watch.detach() }
    let probe = mode == "test" && StopProbe.phases.contains(spec) ? StopProbe(spec,lease:lease,host:host) : nil
    let surface: Surface
    if let arithmetic {
        let deadline = uptime() + 60
        while control.approved.wait(timeout: .now() + .milliseconds(50)) != .success {
            if let reason = lease.progress.reason { throw reason }
            if uptime() >= deadline { throw Refusal.notArmed }
        }
        surface = try Calculator(plan: arithmetic, watch: watch)
    } else {
        surface = try FormTarget(lease: lease, test: mode == "test" ? spec : nil, watch: watch, probe: probe)
    }
    let engine = try Engine(surface, lease: lease)
    if let probe { engine.testGate = probe.gate }
    func publishAudit() throws {
        if let form = surface as? FormTarget {
            let counts = form.counts
            try host.send(["event":"audit","writes":counts.writes,"other":counts.other])
        }
    }
    defer { if !engine.done { try? publishAudit() } }
    _ = try surface.layoutChanged()
    try host.send(["event":"ready","protocol":1,"count":surface.refs.count])
    var check = uptime()
    while !engine.done {
        if let reason = lease.progress.reason { throw reason }
        if watch.due(at: uptime()) || uptime() >= check {
            if try engine.poll() { try host.send(["event":"refresh"]) }
            check = uptime() + 0.15
        }
        if let command = inbox.next() {
            let receipt: [String: Any]
            do { receipt = try engine.handle(command) }
            catch {
                if engine.admitted > engine.verified,
                   let reason = error as? Refusal, reason == .timeout || reason == .uncertain {
                    // One observation after revocation, never an automatic retry.
                    let matched = try? surface.matches(engine.admitted)
                    try? host.send(["event":"late","match":matched == true])
                }
                throw error
            }
            if engine.done { try publishAudit() }
            try host.send(receipt)
            if command == "V1 1 0 snapshot" { probe?.gate("beforeLine") }
            let count = engine.verified, total = surface.refs.count
            DispatchQueue.main.async { control.progress(count, total: total) }
        }
    }
    lease.revoke(.notArmed)
}

DispatchQueue.global(qos: .userInitiated).async {
    let inbox = Inbox()
    do {
        let host = try Host(command: inbox.put)
        do { try session(host, inbox) }
        catch {
            let reason = control.lease.progress.reason ?? (error as? Refusal) ?? .uncertain
            control.lease.revoke(reason)
            let p = control.lease.progress
            try? host.send(["event":"stop","reason":reason.rawValue,"sent":p.sent,"verified":p.verified])
        }
    } catch { control.lease.revoke(.disconnected) }
    DispatchQueue.main.async { NSApp.terminate(nil) }
}
app.run()
