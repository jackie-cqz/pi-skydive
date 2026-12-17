import Foundation

protocol Surface: AnyObject {
    var refs: [String] { get }
    func matches(_ count: Int) throws -> Bool
    func perform(_ index: Int) throws
    func layoutChanged() throws -> Bool
}

extension Surface {
    func layoutChanged() throws -> Bool { false }
}

// Single pending command. Blocking AX work runs on a different thread from socket input.
final class Inbox {
    private let lock = NSLock()
    private let wake = DispatchSemaphore(value: 0)
    private var line: String?

    func put(_ text: String) -> Bool {
        lock.withLock {
            guard line == nil else { return false }
            line = text
            wake.signal()
            return true
        }
    }

    func next() -> String? {
        guard wake.wait(timeout: .now() + .milliseconds(30)) == .success else { return nil }
        return lock.withLock {
            defer { line = nil }
            return line
        }
    }
}

final class Engine {
    let surface: Surface
    let lease: Lease
    let owner: UUID
    private(set) var epoch = 0
    private(set) var verified = 0
    var admitted: Int { lease.progress.sent }
    private(set) var done = false
    private var refreshing = false
    private var operations = 0
    private var previous: String?
    private let timeout: Double
    var testGate: ((String) -> Void)?

    init(_ surface: Surface, lease: Lease, timeout: Double = 1) throws {
        self.surface = surface
        self.lease = lease
        self.owner = try lease.acquire()
        self.timeout = timeout
        try inspect()
    }

    func inspect() throws {
        try lease.check(owner)
        guard try surface.matches(verified) else { throw Refusal.changed }
    }

    func poll() throws -> Bool {
        try inspect()
        if !refreshing && epoch > 0 && verified < surface.refs.count {
            if try surface.layoutChanged() {
                refreshing = true
                return true
            }
        }
        return false
    }

    func handle(_ line: String) throws -> [String: Any] {
        do { return try process(line) }
        catch {
            lease.revoke(error as? Refusal ?? .uncertain)
            throw error
        }
    }

    private func process(_ line: String) throws -> [String: Any] {
        guard !done, admitted == verified else { throw Refusal.outOfOrder }
        try inspect()
        let prefix = "V1 \(epoch) \(verified)"
        if line == "V1 \(epoch + 1) \(verified) snapshot" && epoch < 16 {
            epoch += 1
            refreshing = false
            previous = nil
        } else if epoch == 0 || refreshing {
            throw Refusal.outOfOrder
        } else if line == prefix + " finish" {
            guard verified == surface.refs.count else { throw Refusal.invalidPlan }
            try lease.finish(owner, expected: surface.refs.count)
            done = true
        } else if line == previous {
            // The same (session, epoch, sequence, ref) returns its existing evidence.
        } else {
            operations += 1
            guard operations <= 16 else { throw Refusal.invalidPlan }
            if line != prefix + " wait" {
                guard verified < surface.refs.count,
                      line == "V1 \(epoch) \(verified + 1) " + surface.refs[verified]
                else { throw Refusal.invalidPlan }
                guard try !surface.layoutChanged() else { throw Refusal.changed }
                testGate?("checked")
                try lease.admit(verified + 1, owner)
                let deadline = uptime() + timeout
                try surface.perform(verified)
                testGate?("readback")
                while true {
                    try lease.check(owner)
                    guard uptime() < deadline else { throw Refusal.timeout }
                    if try surface.matches(admitted) { break }
                    // The independent observation can lag the AX response.
                    if try !surface.matches(verified) {
                        if try surface.matches(admitted) { break }
                        throw Refusal.changed
                    }
                    Thread.sleep(forTimeInterval: 0.012)
                }
                try lease.check(owner)
                guard uptime() < deadline else { throw Refusal.timeout }
                try lease.confirm(admitted, owner)
                verified = admitted
                previous = line
            }
        }
        if !done { try lease.check(owner) }
        return ["event": "receipt", "verified": verified, "epoch": epoch, "goal": done]
    }
}
