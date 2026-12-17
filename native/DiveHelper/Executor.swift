import Foundation

enum Refusal: String, Error {
    case busy, expired, stopped, disconnected, sleep, untrusted, lostBinding, ambiguous
    case changed, outOfOrder, timeout, uncertain, invalidPlan, notArmed, hostTimeout
}

enum Step: Int, CaseIterable {
    case code = 1, quantity
    var value: String { self == .code ? "APRIL" : "3" }
    var id: String { self == .code ? "code" : "quantity" }
}

struct Snapshot: Equatable {
    let code: String
    let quantity: String
    let receipt: String

    static func expected(_ n: Int) -> Self {
        Self(code: n >= 1 ? Step.code.value : "", quantity: n >= 2 ? Step.quantity.value : "",
             receipt: ["ready", "first", "complete"][n])
    }
}

protocol Target {
    func read() throws -> Snapshot
    func apply(_ step: Step) throws
}

func uptime() -> Double { ProcessInfo.processInfo.systemUptime }

// Only the serial executor can admit a write. The stop button never waits on AX.
final class Lease {
    private let lock = NSLock()
    private let clock: () -> Double
    private var owner: UUID?
    private var closed = false
    private var deadline = 0.0
    private var revoked: Refusal?
    private var admitted = 0
    private var verified = 0

    init(clock: @escaping () -> Double = uptime) { self.clock = clock }

    func acquire(seconds: Double = 30) throws -> UUID {
        try lock.withLock {
            if let revoked { throw revoked }
            guard !closed, owner == nil else { throw Refusal.busy }
            let id = UUID()
            owner = id
            deadline = clock() + min(seconds, 30)
            return id
        }
    }

    func revoke(_ reason: Refusal) {
        lock.withLock { if !closed && revoked == nil { revoked = reason } }
    }

    private func require(_ id: UUID) throws {
        if let revoked { throw revoked }
        guard !closed, owner == id else { throw Refusal.notArmed }
        if clock() >= deadline { revoked = .expired; throw Refusal.expired }
    }

    func check(_ id: UUID) throws { try lock.withLock { try require(id) } }

    func finish(_ id: UUID, expected: Int = 2) throws {
        try lock.withLock {
            try require(id)
            guard verified == expected else { throw Refusal.outOfOrder }
            closed = true
        }
    }

    // This is the linearization point. Once admitted, a call may still take effect after stop.
    func admit(_ step: Step, _ id: UUID) throws {
        try admit(step.rawValue, id)
    }

    func admit(_ sequence: Int, _ id: UUID) throws {
        try lock.withLock {
            try require(id)
            guard admitted == verified, sequence == admitted + 1 else { throw Refusal.outOfOrder }
            admitted += 1
        }
    }

    func confirm(_ step: Step, _ id: UUID) throws {
        try confirm(step.rawValue, id)
    }

    func confirm(_ sequence: Int, _ id: UUID) throws {
        try lock.withLock {
            try require(id)
            guard admitted == sequence, admitted == verified + 1 else { throw Refusal.outOfOrder }
            verified = admitted
        }
    }

    var progress: (sent: Int, verified: Int, reason: Refusal?) {
        lock.withLock { (admitted, verified, revoked) }
    }
}

struct Outcome {
    let sent: Int
    let verified: Int
    let reason: Refusal?
    var lateMatch: Bool? = nil
    var state: String {
        if sent > verified { return "unverified" }
        if reason == .stopped { return "cancelled" }
        if reason == nil && verified == 2 { return "verified" }
        return "paused"
    }
}

struct Executor {
    let lease: Lease
    let target: Target
    var timeout = 0.65
    var progress: (Int) -> Void = { _ in }

    func run(plan: [Step] = Step.allCases, seconds: Double = 30) -> Outcome {
        do {
            guard plan.reduce(into: [Step](), { if $0.last != $1 { $0.append($1) } }) == Step.allCases
            else { throw Refusal.invalidPlan }
            let id = try lease.acquire(seconds: seconds)
            do {
                try execute(plan, id: id)
                try lease.finish(id)
                return Outcome(sent: 2, verified: 2, reason: nil)
            } catch {
                lease.revoke(error as? Refusal ?? .uncertain)
                throw error
            }
        } catch {
            let p = lease.progress
            var result = Outcome(sent: p.sent, verified: p.verified,
                                 reason: p.reason ?? (error as? Refusal) ?? .uncertain)
            // The lease is already revoked. A late observation must never restart the plan.
            if p.sent > p.verified, p.reason == .timeout || p.reason == .uncertain,
               let observed = try? target.read() {
                result.lateMatch = observed == .expected(p.sent)
            }
            return result
        }
    }

    private func execute(_ plan: [Step], id: UUID) throws {
        var last = 0
        for step in plan {
            try lease.check(id)
            if step.rawValue == last { continue } // replay of the same immutable step
            guard try target.read() == .expected(last) else { throw Refusal.changed }
            try lease.admit(step, id)
            let deadline = uptime() + timeout
            try target.apply(step)
            while true {
                try lease.check(id)
                guard uptime() < deadline else { throw Refusal.timeout }
                let observed = try target.read()
                guard uptime() < deadline else { throw Refusal.timeout }
                if observed == .expected(step.rawValue) { break }
                guard observed == .expected(last) else { throw Refusal.changed }
                Thread.sleep(forTimeInterval: 0.01)
            }
            try lease.confirm(step, id)
            last = step.rawValue
            progress(last)
        }
    }
}
