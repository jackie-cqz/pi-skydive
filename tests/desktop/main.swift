import Foundation

// Test executable only. Its target is an in-memory frame, with no AX implementation linked.
struct Scenario: Codable {
    var frame: Frame
    let fault: String?
    let receipt: String?
}

final class Sample: DesktopIO {
    var nodes: [ControlState]
    let scenario: Scenario
    let lease: Lease
    var attempts = [Int]()
    var reads = 0
    init(_ scenario: Scenario,_ lease: Lease) {
        self.scenario = scenario
        self.nodes = scenario.frame.nodes
        self.lease = lease
    }
    func capture() throws -> Frame {
        reads += 1
        if scenario.fault == "delayed" && reads == 8 { addReceipt() }
        if scenario.fault == "priorEdit" && reads == 3 { nodes[0].value = "external" }
        if scenario.fault == "lost" && reads == 3 { throw Refusal.lostBinding }
        return Frame(nodes:nodes,complete:scenario.frame.complete,blocked:scenario.frame.blocked)
    }
    func addReceipt() {
        if let receipt = scenario.receipt {
            nodes.append(ControlState(id:900,role:"text",label:receipt,value:nil,writable:false,enabled:true))
        }
    }
    func commit(_ binding: Binding) throws {
        guard let id = binding.before?.id, let i = nodes.firstIndex(where:{$0.id==id}) else { throw Refusal.lostBinding }
        attempts.append(id)
        switch scenario.fault {
        case "ignore": return
        case "cancel": lease.revoke(.stopped)
        case "replace":
            let n = nodes[i]
            nodes[i] = ControlState(id:600,role:n.role,label:n.label,value:n.value,writable:true,enabled:true)
        case "tamper": nodes[nodes.count-1].value = "external"
        case "wrongValue": nodes[i].value = "wrong"; return
        case "disconnect": lease.revoke(.disconnected)
        default: break
        }
        if binding.step.op == "press" { addReceipt() }
        else if binding.step.op == "toggle" { nodes[i].value = nodes[i].value == "on" ? "off":"on" }
        else { nodes[i].value = binding.after }
    }
}
let lease = Lease()
var sample: Sample?
var result = "verified"
do {
    let decoder = JSONDecoder()
    let profiles = try decoder.decode([Profile].self,from:Data(contentsOf:URL(fileURLWithPath:"core/desktop-profiles.json")))
    let file = FileHandle.standardInput
    let plan = try decoder.decode(DesktopPlan.self,from:Host.readSetup(file))
    let profile = try plan.validate(profiles)
    let interactive = CommandLine.arguments.dropFirst() == ["--pipe"]
    let raw = interactive ? try Host.readSetup(file) : file.readDataToEndOfFile()
    var scenario = try decoder.decode(Scenario.self,from:raw)
    if let envelope = try JSONSerialization.jsonObject(with:raw) as? [String:Any],
       var tree = envelope["tree"] as? [[String:Any]] {
        let mapper = Mapper<Int>(read:{ index,key in
            guard tree.indices.contains(index) else { throw Refusal.uncertain }
            return tree[index][key]
        },writable:{ index,key in tree[index]["set"] as? String == key },
          pressable:{ index in tree[index]["press"] as? Bool == true })
        mapper.verificationLabels = plan.verificationLabels
        let browser = profile.family == "browser"
        scenario.frame = try mapper.capture(0,browser:browser,check:{})
        for target in scenario.frame.nodes where target.writable && target.enabled {
            if scenario.fault == "lateEdit" { tree[3]["AXValue"] = "external" }
            if scenario.fault == "lateSecret" { tree[3]["AXSubrole"] = "AXSecureTextField" }
            if scenario.fault == "lateNavigation" { tree[1]["AXURL"] = "https://example.invalid/other" }
            _ = try mapper.recheck(target)
        }
        if scenario.fault == "navigate" {
            tree[1]["AXURL"] = "https://example.invalid/new"
            scenario.frame = try mapper.capture(0,browser:browser,check:{})
        }
    }
    let target = Sample(scenario,lease)
    sample = target
    let surface = try DesktopSurface(plan,io:target,lease:lease)
    let engine = try Engine(surface,lease:lease,timeout:0.12)
    if interactive {
        while !engine.done, let line = readLine() {
            var bytes = try JSONSerialization.data(withJSONObject:engine.handle(line))
            bytes.append(10)
            try FileHandle.standardOutput.write(contentsOf:bytes)
        }
        guard engine.done else { throw Refusal.disconnected }
    } else {
        _ = try engine.handle("V1 1 0 snapshot")
        for (i,ref) in surface.refs.enumerated() {
            let line = "V1 1 \(i+1) \(ref)"
            _ = try engine.handle(line)
            if scenario.fault == "duplicate" { _ = try engine.handle(line) }
        }
        _ = try engine.handle("V1 1 \(surface.refs.count) finish")
    }
    precondition(engine.done)
} catch { result = (error as? Refusal)?.rawValue ?? "decode" }
let answer: [String:Any] = ["status":result, "verified":lease.progress.verified, "attempts":sample?.attempts ?? [],
                             "values":sample?.nodes.map { $0.value ?? "" } ?? []]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:answer,options:.sortedKeys))
