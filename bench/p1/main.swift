import Foundation

final class Fake: Target {
    var value = Snapshot.expected(0)
    var calls: [Step] = []
    var reads = 0
    var beforeRead: ((Int) throws -> Void)?
    var afterApply: (() throws -> Void)?
    func read() throws -> Snapshot {
        reads += 1
        try beforeRead?(reads)
        return value
    }
    func apply(_ step: Step) throws {
        calls.append(step)
        value = .expected(step.rawValue)
        try afterApply?()
    }
}

func refuses(_ expected: Refusal, _ operation: () throws -> Void) {
    do { try operation(); fatalError("expected \(expected)") }
    catch { precondition(error as? Refusal == expected) }
}

var total = 0
func test(_ name: String, _ body: (Lease, Fake) throws -> Void) rethrows {
    try body(Lease(), Fake())
    total += 1
    print("PASS", name)
}

test("normal and duplicate sequence") { lease, target in
    let x = Executor(lease: lease, target: target)
    let r = x.run(plan: [.code, .code, .quantity, .quantity])
    precondition(r.state == "verified" && target.calls == Step.allCases && target.reads == 4)
    precondition(x.run().reason == .busy && target.calls.count == 2)
}
test("invalid plan rejected before writing") { lease, target in
    for plan: [Step] in [[], [.quantity], [.code], [.code,.quantity,.code]] {
        precondition(Executor(lease: lease, target: target).run(plan: plan).reason == .invalidPlan)
    }
    precondition(target.calls.isEmpty)
}
try test("exclusive writer, unknown owner, wrong sequence") { lease, _ in
    let id = try lease.acquire()
    refuses(.busy) { _ = try lease.acquire() }
    refuses(.notArmed) { try lease.admit(.code, UUID()) }
    refuses(.outOfOrder) { try lease.admit(.quantity, id) }
    try lease.admit(.code, id)
    refuses(.outOfOrder) { try lease.admit(.code, id) }
    refuses(.outOfOrder) { try lease.admit(.quantity, id) }
    refuses(.outOfOrder) { try lease.finish(id) }
}
test("expiry during preflight") { _, target in
    var t = 0.0
    let lease = Lease(clock: { t })
    target.beforeRead = { _ in t = 30 }
    let r = Executor(lease: lease, target: target).run(seconds: 90)
    precondition(r.reason == .expired && target.calls.isEmpty)
}
test("prior contents remain untouched") { lease, target in
    target.value = .expected(1)
    precondition(Executor(lease: lease, target: target).run().reason == .changed && target.calls.isEmpty)
}
test("changed between steps") { lease, target in
    target.beforeRead = { if $0 == 3 { target.value = .expected(0) } }
    let r = Executor(lease: lease, target: target).run()
    precondition(r.reason == .changed && r.verified == 1 && target.calls == [.code])
}
test("uncertain result freezes writes") { lease, target in
    target.afterApply = { throw Refusal.uncertain }
    let x = Executor(lease: lease, target: target)
    let result = x.run()
    precondition(result.state == "unverified" && result.verified == 0 && result.lateMatch == true)
    precondition(x.run().reason == .uncertain && target.calls == [.code])
}
test("second result cannot be inferred") { lease, target in
    target.beforeRead = { if $0 == 4 { throw Refusal.lostBinding } }
    let r = Executor(lease: lease, target: target).run()
    precondition(r.state == "unverified" && r.sent == 2 && r.verified == 1)
}
for reason: Refusal in [.stopped, .sleep, .disconnected, .untrusted, .hostTimeout] {
    test("revoke at admission: \(reason)") { lease, target in
        target.beforeRead = { _ in lease.revoke(reason) }
        let r = Executor(lease: lease, target: target).run()
        precondition(r.reason == reason && r.sent == 0 && target.calls.isEmpty)
    }
}
test("independent cancellation during blocked call") { lease, target in
    let began = DispatchSemaphore(value: 0), resume = DispatchSemaphore(value: 0)
    target.afterApply = {
        began.signal()
        precondition(resume.wait(timeout: .now() + 1) == .success)
    }
    DispatchQueue.global().async {
        began.wait()
        lease.revoke(.stopped)
        resume.signal()
    }
    let r = Executor(lease: lease, target: target).run()
    precondition(r.reason == .stopped && r.state == "unverified" && target.calls == [.code])
}
print("PASS \(total) offline cases")
