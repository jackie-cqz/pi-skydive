import Foundation
import Darwin

// Private, single-use Unix socket. P1 accepts only heartbeat and stop.
final class Host {
    private let socketFile: FileHandle
    private let lock = NSLock()
    private var heartbeat = uptime()
    private var current: Lease?
    private var failure: Refusal?
    private let watchdog = DispatchSource.makeTimerSource(queue: .global())

    init(command: ((String) -> Bool)? = nil, setup: ((Data) throws -> Void)? = nil) throws {
        guard let path = readLine(), let secret = readLine(), secret.utf8.count == 64,
              path.hasPrefix("/tmp/pi-dive-"), path.hasSuffix("/host.sock") else { throw Refusal.disconnected }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = Array(path.utf8) + [UInt8(0)]
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { throw Refusal.disconnected }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw Refusal.disconnected }
        socketFile = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        var uid: uid_t = 0, gid: gid_t = 0
        guard connected == 0, getpeereid(fd, &uid, &gid) == 0, uid == getuid() else { throw Refusal.disconnected }
        signal(SIGPIPE, SIG_IGN)
        var timeout = timeval(tv_sec: 2, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        try socketFile.write(contentsOf: Data((secret + "\n").utf8))
        var ack: UInt8 = 0
        guard Darwin.read(fd, &ack, 1) == 1, ack == 71 else { throw Refusal.disconnected }
        if let setup { try setup(Self.readSetup(socketFile)) }
        DispatchQueue.global().async { [self] in
            var byte: UInt8 = 0
            var frame = [UInt8]()
            while Darwin.read(fd, &byte, 1) == 1 {
                if let command, !frame.isEmpty || byte == 86 {
                    if byte == 10 {
                        guard let line = String(bytes: frame, encoding: .ascii), command(line)
                        else { stop(.invalidPlan); return }
                        frame.removeAll(keepingCapacity: true)
                    } else {
                        guard frame.count < 64 else { stop(.invalidPlan); return }
                        frame.append(byte)
                    }
                    continue
                }
                guard byte == 72 else { stop(.stopped); return }
                lock.withLock { heartbeat = uptime() }
            }
            stop(.disconnected)
        }
        watchdog.schedule(deadline: .now(), repeating: .milliseconds(100))
        watchdog.setEventHandler { [weak self] in
            guard let self else { return }
            if self.lock.withLock({ uptime() - self.heartbeat > 1.5 }) { self.stop(.hostTimeout) }
        }
        watchdog.resume()
    }

    // Optional P5 bootstrap, after the one-use handshake and before heartbeats.
    // The local plan is never part of argv, an environment variable, or the session file.
    static func readSetup(_ file: FileHandle) throws -> Data {
        func read(_ n: Int) throws -> Data {
            var data = Data()
            while data.count < n {
                guard let part = try file.read(upToCount:n-data.count), !part.isEmpty else { throw Refusal.disconnected }
                data.append(part)
            }
            return data
        }
        let size = try read(4).reduce(0) { ($0 << 8) | Int($1) }
        guard (1...16384).contains(size) else { throw Refusal.invalidPlan }
        return try read(size)
    }

    func attach(_ lease: Lease) {
        lock.withLock {
            current = lease
            if let failure { lease.revoke(failure) }
        }
    }

    func stop(_ reason: Refusal) {
        lock.withLock {
            if failure == nil { failure = reason }
            current?.revoke(reason)
        }
    }

    func send(_ report: [String: Any]) throws {
        var data = try JSONSerialization.data(withJSONObject: report, options: .sortedKeys)
        data.append(10)
        try socketFile.write(contentsOf: data)
    }
}
