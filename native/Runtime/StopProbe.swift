import Foundation

// Only instantiated for the fixed two-field test fixture. No production input or calculator.
final class StopProbe {
    static let phases = ["beforeLine", "checked", "inFlight", "readback", "fullQueue"]
    let phase: String
    private let lease: Lease
    private let host: Host

    init(_ phase: String, lease: Lease, host: Host) {
        self.phase = phase
        self.lease = lease
        self.host = host
    }

    func gate(_ point: String) {
        guard point == phase, lease.progress.reason == nil else { return }
        let start = DispatchTime.now().uptimeNanoseconds
        let initial = lease.progress.sent
        do {
            try host.send(["event":"gate"])
            while lease.progress.reason == nil {
                if DispatchTime.now().uptimeNanoseconds - start > 1_000_000_000 {
                    lease.revoke(.timeout)
                    return
                }
                Thread.sleep(forTimeInterval: 0.0001)
            }
            let progress = lease.progress
            guard progress.reason == .stopped else { return }
            try host.send(["event":"revoked", "startCount":initial, "atRevoke":progress.sent,
                           "elapsedNs":DispatchTime.now().uptimeNanoseconds - start])
        } catch { lease.revoke(.disconnected) }
    }
}
