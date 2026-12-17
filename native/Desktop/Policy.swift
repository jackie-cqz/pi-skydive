import Foundation

struct Profile: Codable {
    let id, name, bundle, family: String
    func allows(_ op: String) -> Bool {
        if ["inspect","expect","watch","verify","select","scroll","fill"].contains(op) { return true }
        switch op {
        case "replace": return ["document","slides","office","browser","generic"].contains(family)
        case "append": return ["document","office","browser","generic"].contains(family)
        case "cell": return ["sheet","office","generic"].contains(family)
        case "toggle","press": return ["generic","browser"].contains(family)
        default: return false
        }
    }
}

func normalized(_ s: String) -> String {
    s.precomposedStringWithCompatibilityMapping.split(whereSeparator: { $0.isWhitespace })
        .joined(separator:" ").lowercased()
}

func risky(_ s: String) -> Bool {
    let value = normalized(s)
    return s.unicodeScalars.contains { $0.properties.generalCategory == .format || ($0.value != 10 && CharacterSet.controlCharacters.contains($0)) }
        || value.range(of: #"密码|口令|验证码|支付|转账|提交|发送|删除|授权|安装|运行脚本|终端|password|passcode|secret|token|credit card|payment|checkout|purchase|delete|send|submit|sign in|login|publish|authorize|install|download|execute|terminal|api[_ -]?key|\botp\b|sk-[\w-]{12,}|-----begin .*private key"#, options:.regularExpression) != nil
}

struct DesktopStep: Codable {
    let op: String
    let label, value, old, receipt: String?
    var readOnly: Bool { ["inspect","expect","watch","verify"].contains(op) }
    var description: String {
        ([op] + [label,old,value,receipt].compactMap { $0?.debugDescription }).joined(separator:"  ")
    }
}

struct DesktopPlan: Codable {
    let app: String
    let steps: [DesktopStep]

    var verificationLabels: Set<String> {
        Set(steps.filter { $0.op == "verify" }.compactMap { $0.label.map(normalized) })
    }

    func validate(_ profiles: [Profile]) throws -> Profile {
        guard let profile = profiles.first(where:{$0.id == app}), (1...12).contains(steps.count)
        else { throw Refusal.invalidPlan }
        var labels = Set<String>()
        for (i,s) in steps.enumerated() {
            guard profile.allows(s.op) else { throw Refusal.invalidPlan }
            for x in [s.label,s.value,s.old,s.receipt].compactMap({$0}) {
                guard x.utf8.count <= 4096, !risky(x) else { throw Refusal.invalidPlan }
            }
            for name in [s.label,s.receipt].compactMap({$0}) {
                guard !normalized(name).isEmpty, name.utf8.count<=160, !name.contains(where:{$0.isNewline})
                else { throw Refusal.invalidPlan }
            }
            guard (s.op == "inspect") == (s.label == nil),
                  (s.op != "inspect" || steps.count == 1),
                  (s.op == "press") == (s.receipt != nil),
                  (s.op != "press" || (i == steps.count-1 && normalized(s.receipt ?? "") != normalized(s.label ?? ""))),
                  ["verify","fill","append","replace","toggle","scroll","cell"].contains(s.op) == (s.value != nil),
                  ["replace","cell"].contains(s.op) == (s.old != nil), s.value != "",
                  (s.op != "replace" || s.old != ""),
                  (s.op != "toggle" || ["on","off"].contains(s.value ?? "")),
                  (s.op != "scroll" || ["left","right","up","down"].contains(s.value ?? ""))
            else { throw Refusal.invalidPlan }
            if s.op == "cell" {
                guard s.label?.range(of:#"^[A-Z]{1,3}[1-9][0-9]{0,5}$"#,options:.regularExpression) != nil,
                      let first = normalized(s.value ?? "").first, !"=+-@".contains(first)
                else { throw Refusal.invalidPlan }
            }
            if let label = s.label, normalized(label).hasPrefix("@"),
               !["@document","@search","@vertical","@horizontal"].contains(label) { throw Refusal.invalidPlan }
            if profile.family == "files", s.op == "fill", s.label != "@search" { throw Refusal.invalidPlan }
            if s.op == "press", !["搜索","筛选","预览","展开","收起","刷新","下一页","上一页",
                                 "search","filter","preview","expand","collapse","refresh","next","previous"]
                .contains(s.label?.lowercased() ?? "") { throw Refusal.invalidPlan }
            if !s.readOnly && !labels.insert(normalized(s.label ?? "")).inserted { throw Refusal.ambiguous }
        }
        return profile
    }
}

// IDs are local to one bound process and window. AX objects never cross the socket.
struct ControlState: Codable, Equatable {
    let id: Int
    let role, label: String
    var value: String?
    let writable, enabled: Bool
}

struct Frame: Codable {
    let nodes: [ControlState]
    let complete: Bool
    let blocked: Bool

    func validate() throws {
        guard complete, nodes.count <= 1200, Set(nodes.map(\.id)).count == nodes.count else { throw Refusal.ambiguous }
        guard !blocked else { throw Refusal.changed }
    }

    func receipt(_ label: String) throws -> Bool {
        let found = nodes.filter { $0.role == "text" && normalized($0.label) == normalized(label) }
        guard found.count <= 1 else { throw Refusal.ambiguous }
        return found.count == 1
    }

    func target(_ step: DesktopStep) throws -> ControlState {
        let roles: [String]
        switch step.op {
        case "verify": roles = ["field","document","search","row","tab","cell","check","option"]
        case "fill": roles = ["field","search","document"]
        case "replace","append": roles = ["document","field"]
        case "toggle": roles = ["check"]
        case "select": roles = ["row","tab","option"]
        case "press": roles = ["button"]
        case "scroll": roles = ["vertical","horizontal"]
        case "cell": roles = ["cell"]
        default: throw Refusal.invalidPlan
        }
        let key = normalized(step.label ?? "")
        let matches = nodes.filter { roles.contains($0.role) &&
            (key.hasPrefix("@") ? "@"+$0.role == key : normalized($0.label) == key) }
        guard let n = matches.first else { throw Refusal.lostBinding }
        guard matches.count == 1 else { throw Refusal.ambiguous }
        guard (step.readOnly || (n.enabled && n.writable)), !risky(n.label), !risky(n.value ?? "") else { throw Refusal.changed }
        return n
    }
}

struct Binding {
    let step: DesktopStep
    let before: ControlState?
    let after: String?
    init(_ step: DesktopStep, _ frame: Frame) throws {
        self.step = step
        if step.op == "verify" {
            let n = try frame.target(step)
            guard n.value == step.value else { throw Refusal.changed }
            before = n
            after = n.value
            return
        }
        if step.readOnly {
            if step.op == "expect", try !frame.receipt(step.label ?? "") { throw Refusal.changed }
            before = nil; after = nil
            return
        }
        let n = try frame.target(step)
        before = n
        if step.op == "press" {
            guard try !frame.receipt(step.receipt ?? "") else { throw Refusal.changed }
            after = nil
            return
        }
        guard let v = n.value, v.utf8.count<=65536 else { throw Refusal.uncertain }
        let requested = step.value ?? ""
        switch step.op {
        case "fill":
            guard v.isEmpty else { throw Refusal.changed }
            after = requested
        case "replace":
            let old = step.old ?? ""
            guard let range = v.range(of:old,options:.literal),
                  v.range(of:old,options:[.literal,.backwards]) == range else { throw Refusal.ambiguous }
            after = v.replacingCharacters(in:range,with:requested)
        case "append": after = v + requested
        case "toggle","select":
            guard ["on","off"].contains(v) else { throw Refusal.uncertain }
            after = step.op == "toggle" ? requested : "on"
        case "scroll":
            guard let p = Double(v), (0...1).contains(p),
                (["up","down"].contains(requested)) == (n.role == "vertical")
            else { throw Refusal.invalidPlan }
            let dest = max(0,min(1,p + (["up","left"].contains(requested) ? -0.25 : 0.25)))
            guard dest != p else { throw Refusal.changed }
            after = String(dest)
        case "cell":
            guard v == step.old else { throw Refusal.changed }
            after = requested
        default: throw Refusal.invalidPlan
        }
        guard after != v else { throw Refusal.changed }
    }

    func matches(_ frame: Frame, completed: Bool) throws -> Bool {
        if step.op == "inspect" { return true }
        if step.readOnly && step.op != "verify" { return !completed ? true : try frame.receipt(step.label ?? "") }
        if step.op == "press" && completed { return try frame.receipt(step.receipt ?? "") }
        let n = try frame.target(step)
        guard let before, n.id == before.id, n.role == before.role, n.label == before.label
        else { throw Refusal.lostBinding }
        if step.op == "press", try frame.receipt(step.receipt ?? "") { throw Refusal.changed }
        if step.op == "scroll", completed, let real = Double(n.value ?? ""), let goal = Double(after ?? "") {
            return abs(real-goal)<0.005
        }
        return n.value == (completed ? after : before.value)
    }
}

protocol DesktopIO: AnyObject {
    func capture() throws -> Frame
    func commit(_ binding: Binding) throws
}

final class DesktopSurface: Surface {
    let io: DesktopIO
    let bindings: [Binding]
    let refs: [String]
    let lease: Lease
    init(_ plan: DesktopPlan, io: DesktopIO, lease: Lease) throws {
        self.io = io
        self.lease = lease
        let frame = try io.capture()
        try frame.validate()
        bindings = try plan.steps.map { try Binding($0,frame) }
        let identities = bindings.compactMap { $0.before?.id }
        guard Set(identities).count == identities.count else { throw Refusal.ambiguous }
        refs = plan.steps.indices.map { "d" + String($0+1) }
    }
    func matches(_ count: Int) throws -> Bool {
        let frame = try io.capture()
        try frame.validate()
        for (i,binding) in bindings.enumerated() {
            if try !binding.matches(frame,completed:i<count) { return false }
        }
        return true
    }
    func perform(_ index: Int) throws {
        guard try matches(index) else { throw Refusal.changed }
        if let reason = lease.progress.reason { throw reason }
        if !bindings[index].step.readOnly { try io.commit(bindings[index]) }
    }
}
