import Foundation

struct Arithmetic {
    let expression: String
    let result: String
    let refs: [String]
    let states: [String]

    init(_ expression: String) throws {
        guard expression.range(of: #"^[1-9][0-9]{0,5}[+×][1-9][0-9]{0,5}$"#, options: .regularExpression) != nil,
              expression.allSatisfy({ "0123456789+×".contains($0) }) else { throw Refusal.invalidPlan }
        let parts = expression.split { $0 == "+" || $0 == "×" }
        guard parts.count == 2, let a = Int(parts[0]), let b = Int(parts[1]) else { throw Refusal.invalidPlan }
        self.expression = expression
        result = String(expression.contains("+") ? a + b : a * b)
        guard result.count <= 10 else { throw Refusal.invalidPlan }
        refs = expression.map { $0 == "+" ? "add" : $0 == "×" ? "mul" : "b" + String($0) } + ["eq"]
        states = ["0"] + (1...expression.count).map { String(expression.prefix($0)) } + [result]
    }

    func matches(_ raw: String, at index: Int) -> Bool {
        let text = raw.filter { !$0.isWhitespace }.replacingOccurrences(of: "*", with: "×")
        return states.indices.contains(index) && text == states[index]
    }
}
