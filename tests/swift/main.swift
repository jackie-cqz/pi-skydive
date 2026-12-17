import Foundation

final class Mock: Surface {
    let refs: [String]
    var writes: [Int] = []
    var count = 0
    var moved = false
    var fail: Refusal?
    var ignore = false
    var block: (() -> Void)?
    var beforeRead: (() -> Void)?
    init(_ refs: [String] = ["code", "quantity"]) { self.refs = refs }
    func matches(_ n: Int) throws -> Bool {
        beforeRead?()
        if let fail { throw fail }
        return count == n
    }
    func layoutChanged() throws -> Bool {
        defer { moved = false }
        return moved
    }
    func perform(_ index: Int) throws {
        writes.append(index)
        block?()
        if !ignore { count += 1 }
    }
}

func reject(_ reason: Refusal, _ f: () throws -> Void) {
    do { try f(); fatalError("expected \(reason)") }
    catch { precondition(error as? Refusal == reason) }
}

func fixture() throws -> (Mock, Engine) {
    let surface = Mock()
    let engine = try Engine(surface, lease: Lease(), timeout: 0.03)
    _ = try engine.handle("V1 1 0 snapshot")
    return (surface, engine)
}

func suite() throws {
    for notification in ["AXWindowCreated", "AXSheetCreated", "AXFocusedWindowChanged",
                         "AXApplicationDeactivated", "AXUIElementDestroyed", "AXWindowMiniaturized"] {
        for _ in 0..<10 {
            let (s,e) = try fixture()
            let watch = WindowWatch(e.lease)
            _ = try e.handle("V1 1 1 code")
            watch.receive("AXValueChanged")
            watch.receive("AXLayoutChanged")
            precondition(watch.due(at: uptime() + 1) && !watch.due(at: uptime() + 2))
            watch.receive(notification)
            let reason: Refusal = ["AXWindowCreated", "AXSheetCreated"].contains(notification) ? .changed : .lostBinding
            reject(reason) { _ = try e.handle("V1 1 2 quantity") }
            precondition(s.writes == [0])
        }
    }
    print("PASS 60 observer event injections and coalesced reads")
    for line in ["V1 1 0 finish","V1 1 2 quantity","V1 0 1 code","V1 1 1 run","V1 1 1 code extra","V2 1 1 code"] {
        let (s, e) = try fixture()
        reject(.invalidPlan) { _ = try e.handle(line) }
        reject(.invalidPlan) { _ = try e.handle("V1 1 1 code") }
        precondition(s.writes.isEmpty)
    }
    do {
        let (s, e) = try fixture()
        _ = try e.handle("V1 1 1 code")
        _ = try e.handle("V1 1 1 code")
        precondition(s.writes == [0])
        s.moved = true
        let refresh = try e.poll()
        precondition(refresh)
        _ = try e.handle("V1 2 1 snapshot")
        _ = try e.handle("V1 2 2 quantity")
        _ = try e.handle("V1 2 2 finish")
        precondition(e.done && s.writes == [0,1])
    }
    do {
        let (s, e) = try fixture()
        s.moved = true
        _ = try e.poll()
        reject(.outOfOrder) { _ = try e.handle("V1 1 1 code") }
        precondition(s.writes.isEmpty)
    }
    do {
        let (s, e) = try fixture()
        s.ignore = true
        reject(.timeout) { _ = try e.handle("V1 1 1 code") }
        precondition(e.admitted == 1 && e.verified == 0 && s.writes == [0])
    }
    for reason: Refusal in [.lostBinding, .changed, .untrusted, .ambiguous, .disconnected, .sleep, .hostTimeout] {
        for _ in 0..<10 {
            let (s,e) = try fixture()
            _ = try e.handle("V1 1 1 code")
            if [.sleep, .hostTimeout, .disconnected].contains(reason) { e.lease.revoke(reason) }
            else { s.fail = reason }
            reject(reason) { _ = try e.handle("V1 1 2 quantity") }
            precondition(s.writes == [0])
        }
    }
    for _ in 0..<20 {
        let (s,e) = try fixture()
        s.block = {
            let resume = DispatchSemaphore(value: 0)
            DispatchQueue.global().async { e.lease.revoke(.stopped); resume.signal() }
            precondition(resume.wait(timeout: .now() + 1) == .success)
        }
        reject(.stopped) { _ = try e.handle("V1 1 1 code") }
        precondition(e.verified == 0 && s.writes == [0])
    }
    for bad in ["0+1", "1-2", "1 +1", "7+2\n", "999999×999999", "1+2+3"] {
        reject(.invalidPlan) { _ = try Arithmetic(bad) }
    }
    let math = try Arithmetic("11×23")
    precondition(math.refs == ["b1","b1","mul","b2","b3","eq"] && math.result == "253")
    precondition(math.matches("11 ×", at: 3) && !math.matches("11", at: 3))
    print("PASS Swift admission, duplicate, late, refresh, timeout, 70 faults, 20 stops, arithmetic")
}

// Exercise the real Host reader, Lease and Engine. Only the AX surface is synthetic.
func stopTrial(_ name: String) throws {
    let queue = Inbox()
    let host = try Host(command: queue.put)
    let lease = Lease()
    host.attach(lease)
    let surface = Mock(["b7","add","b2","eq"])
    let engine = try Engine(surface, lease: lease)
    let gate: () -> Void = {
        let start = DispatchTime.now().uptimeNanoseconds
        print("gate")
        fflush(stdout)
        while lease.progress.reason == nil {
            precondition(DispatchTime.now().uptimeNanoseconds - start < 3_000_000_000)
            Thread.sleep(forTimeInterval: 0.0001)
        }
        let atStop = lease.progress
        precondition(atStop.reason == .stopped)
        print("revoked", DispatchTime.now().uptimeNanoseconds - start, atStop.sent)
        fflush(stdout)
    }
    try host.send(["event":"ready","protocol":1,"count":4])
    while true {
        guard let line = queue.next() else {
            precondition(lease.progress.reason == nil)
            continue
        }
        if line == "V1 1 0 snapshot" {
            try host.send(engine.handle(line))
            if name == "beforeLine" { gate(); break }
            continue
        }
        precondition(line == "V1 1 1 b7")
        switch name {
        case "checked": surface.beforeRead = gate
        case "inFlight", "fullQueue": surface.block = gate
        case "readback": surface.block = { [weak surface] in surface?.beforeRead = gate }
        default: fatalError("unexpected stop phase")
        }
        reject(.stopped) { _ = try engine.handle(line) }
        break
    }
    surface.beforeRead = nil
    surface.block = nil
    reject(engine.admitted == engine.verified ? .stopped : .outOfOrder) {
        _ = try engine.handle("V1 1 2 add")
    }
    print("final", lease.progress.sent, surface.writes.count, lease.progress.verified)
}

// Use the very same stop probes and socket frames as the AX fixture.
func formProbe(_ phase: String) throws {
    let inbox = Inbox()
    let host = try Host(command: inbox.put)
    let lease = Lease()
    host.attach(lease)
    let sample = Mock()
    let engine = try Engine(sample, lease: lease)
    let probe = StopProbe(phase, lease: lease, host: host)
    engine.testGate = probe.gate
    if ["fullQueue","inFlight"].contains(phase) { sample.block = { probe.gate(phase) } }
    try host.send(["event":"ready","protocol":1,"count":2])
    do {
        while lease.progress.reason == nil {
            guard let line = inbox.next() else { continue }
            try host.send(engine.handle(line))
            if line == "V1 1 0 snapshot" { probe.gate("beforeLine") }
        }
    } catch Refusal.stopped {}
    precondition(lease.progress.reason == .stopped)
    try host.send(["event":"audit","writes":sample.writes.count,"other":0])
    try host.send(["event":"stop","sent":engine.admitted,"verified":engine.verified,"reason":"stopped"])
}

if CommandLine.arguments.count == 1 { try suite() }
else if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "probe" {
    try formProbe(CommandLine.arguments[2])
}
else if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "stop" {
    try stopTrial(CommandLine.arguments[2])
}
else {
    let queue = Inbox()
    let host = try Host(command: queue.put)
    let mock = Mock()
    let lease = Lease()
    host.attach(lease)
    let engine = try Engine(mock, lease: lease)
    try host.send(["event":"ready","protocol":1,"count":2])
    while !engine.done {
        if let line = queue.next() { try host.send(engine.handle(line)) }
        else if lease.progress.reason != nil { exit(0) }
    }
    precondition(mock.writes == [0,1])
}
