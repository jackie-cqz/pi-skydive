import AppKit
import ApplicationServices

let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? "status"
if mode == "fixture", args.count == 2 {
    runFixture(args[1])
    exit(0)
}
if mode == "request" {
    let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
    print(AXIsProcessTrustedWithOptions(options) ? "trusted" : "requested")
    exit(0)
}
guard AXIsProcessTrusted() else { print("untrusted"); exit(1) }
if mode == "status" { print("trusted"); exit(0) }
guard ["demo","verify","disconnect","silence"].contains(mode) else { exit(2) }

let app = NSApplication.shared
let panel = StopPanel()
DispatchQueue.global(qos: .userInitiated).async {
    do {
        let host = try Host()
        let cases = mode == "verify" ? scenarios : [mode]
        for scenario in cases {
            let row = try runCase(mode: scenario, host: host, panel: panel)
            // Local fallback for the intentional disconnection test.
            if mode == "disconnect" {
                let data = try JSONSerialization.data(withJSONObject: row, options: .sortedKeys)
                FileHandle.standardOutput.write(data)
            } else {
                try host.send(row)
            }
            if DispatchQueue.main.sync(execute: { panel.halted }) { break }
        }
    } catch { print("helper_failed") }
    DispatchQueue.main.async { NSApp.terminate(nil) }
}
app.run()
