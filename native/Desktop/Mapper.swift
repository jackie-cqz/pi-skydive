import Foundation

// The same bounded traversal handles macOS elements and synthetic raw AX trees.
final class Mapper<Element: Hashable> {
    private var identities = [Element:Int]()
    private var latest = [Int:Element]()
    var verificationLabels = Set<String>()
    private var webRoot: Element?
    private var page: String?
    private let readAX: (Element,String) throws -> Any?
    private let writable: (Element,String) -> Bool
    private let canPress: (Element) -> Bool

    init(read: @escaping (Element,String) throws -> Any?,
         writable: @escaping (Element,String) -> Bool, pressable: @escaping (Element) -> Bool) {
        self.readAX = read
        self.writable = writable
        self.canPress = pressable
    }

    private func stringAX(_ item: Element,_ key: String) throws -> String {
        try readAX(item,key) as? String ?? ""
    }

    private func cellAddress(_ item: Element) throws -> String? {
        guard let row = try readAX(item,"AXRowIndexRange") as? Int,
              let col = try readAX(item,"AXColumnIndexRange") as? Int,
              (0..<999999).contains(row), (0..<18278).contains(col) else { return nil }
        var name = "", n = col+1
        while n>0 {
            let letter = Character(UnicodeScalar(65+(n-1)%26)!)
            name = String(letter)+name
            n = (n-1)/26
        }
        return name+String(row+1)
    }

    func capture(_ window: Element, browser: Bool, check: () throws -> Void) throws -> Frame {
        var queue = [(window,0,false,false)]
        var cursor = 0, webAreas = 0
        var nodes = [ControlState]()
        var current = [Int:Element]()
        var visited = Set<Element>()

        let deadline = uptime()+2
        while cursor < queue.count {
            try check()
            let (item,depth,inside,editableAncestor) = queue[cursor]
            cursor += 1
            guard uptime()<deadline, depth<=40, visited.insert(item).inserted else { throw Refusal.ambiguous }
            let ax = try stringAX(item,"AXRole")
            guard !ax.isEmpty else { throw Refusal.uncertain }
            let subtype = try stringAX(item,"AXSubrole")
            guard !["AXSheet","AXDialog","AXDrawer","AXMenu","AXPopover","AXSecureTextField"].contains(ax),
                  !["AXSecureTextField","AXDialog","AXSystemDialog"].contains(subtype),
                  try readAX(item,"AXProtectedContent") as? Bool != true
            else { throw Refusal.changed }
            if try readAX(item,"AXHidden") as? Bool == true { continue }
            if ax == "AXWebArea" {
                webAreas += 1
                guard browser, webAreas == 1 else { throw Refusal.ambiguous }
                let url = try readAX(item,"AXURL")
                guard let absolute = (url as? URL)?.absoluteString ?? (url as? String), !absolute.isEmpty else { throw Refusal.uncertain }
                if let root = webRoot {
                    guard root == item, page == absolute else { throw Refusal.lostBinding }
                }
                webRoot = item
                page = absolute
            }
            if let raw = try readAX(item,"AXChildren") {
                guard let children = raw as? [Element] else { throw Refusal.uncertain }
                let editable = editableAncestor || ["AXTextField","AXTextArea","AXCell","AXComboBox"].contains(ax)
                guard queue.count+children.count<=1200 else { throw Refusal.ambiguous }
                queue += children.map { ($0,depth+1,inside || ax=="AXWebArea",editable) }
            }
            if browser && !inside { continue }
            if let node = try control(item,ax,subtype,editableAncestor) {
                current[node.id] = item
                nodes.append(node)
            }
        }
        guard !browser || webAreas == 1 else { throw Refusal.lostBinding }
        latest = current
        return Frame(nodes:nodes,complete:true,blocked:false)
    }

    // Re-read the specific target at the dispatch boundary. A full scan may
    // have spent most of its time visiting other controls after this one.
    func recheck(_ before: ControlState) throws -> Element {
        guard let item = latest[before.id] else { throw Refusal.lostBinding }
        if let root = webRoot {
            let url = try readAX(root,"AXURL")
            guard ((url as? URL)?.absoluteString ?? (url as? String)) == page else { throw Refusal.lostBinding }
        }
        let ax = try stringAX(item,"AXRole")
        let subtype = try stringAX(item,"AXSubrole")
        guard subtype != "AXSecureTextField", try readAX(item,"AXProtectedContent") as? Bool != true,
              try readAX(item,"AXHidden") as? Bool != true,
              try control(item,ax,subtype,false) == before else { throw Refusal.changed }
        return item
    }

    private func control(_ item: Element, _ ax: String, _ subtype: String, _ editableAncestor: Bool) throws -> ControlState? {
        let role: String
        switch ax {
        case "AXTextField": role = subtype == "AXSearchField" ? "search" : "field"
        case "AXTextArea": role = "document"
        case "AXCheckBox","AXSwitch": role = "check"
        case "AXButton": role = "button"
        case "AXStaticText","AXHeading":
            if editableAncestor { return nil }
            role = "text"
        case "AXRow","AXListItem": role = "row"
        case "AXCell": role = "cell"
        case "AXRadioButton","AXTab": role = "tab"
        case "AXMenuItem","AXOption": role = "option"
        case "AXScrollBar":
            let direction = try stringAX(item,"AXOrientation")
            guard ["AXVerticalOrientation","AXHorizontalOrientation"].contains(direction) else { return nil }
            role = direction == "AXVerticalOrientation" ? "vertical" : "horizontal"
        default: return nil
        }
        var label = try stringAX(item,"AXTitle")
        if label.isEmpty, let title = try readAX(item,"AXTitleUIElement") as? Element,
           try stringAX(title,"AXRole") == "AXStaticText",
           try readAX(title,"AXProtectedContent") as? Bool != true {
            label = try stringAX(title,"AXValue")
        }
        if label.isEmpty { label = try stringAX(item,"AXDescription") }
        if label.isEmpty && role == "text" { label = try stringAX(item,"AXValue") }
        if label.isEmpty && role == "row" {
            // Finder often exposes the name as a static text child of the first cell.
            let cells = try readAX(item,"AXChildren") as? [Element] ?? []
            if let cell = cells.first, try stringAX(cell,"AXRole") == "AXCell" {
                let contents = try readAX(cell,"AXChildren") as? [Element] ?? []
                let names = try contents.filter { try stringAX($0,"AXRole") == "AXStaticText" }
                if names.count == 1 { label = try stringAX(names[0],"AXValue") }
            }
        }
        if role == "cell" {
            let identifier = try stringAX(item,"AXIdentifier")
            let address = try cellAddress(item)
            let names = [label,identifier,address ?? ""].filter {
                $0.range(of:#"^[A-Z]{1,3}[1-9][0-9]{0,5}$"#,options:.regularExpression) != nil
            }
            guard Set(names).count<=1 else { throw Refusal.ambiguous }
            if let name = names.first { label = name }
        }
        if risky(label) || label.utf8.count>4096 {
            if ["text","button"].contains(role) { return nil }
            throw Refusal.changed
        }
        let id = identities[item] ?? identities.count+1
        guard id<=4096 else { throw Refusal.ambiguous }
        identities[item] = id
        let enabled = try readAX(item,"AXEnabled") as? Bool == true
        let action: Bool
        var value: String?
        switch role {
        case "text": action = false
        case "button": action = canPress(item)
        case "check":
            action = canPress(item)
            if let v = try readAX(item,"AXValue") as? NSNumber, [0.0,1.0].contains(v.doubleValue) {
                value = v.boolValue ? "on":"off"
            }
        case "tab","row","option":
            action = writable(item,"AXSelected")
            if let v = try readAX(item,"AXSelected") as? Bool { value = v ? "on":"off" }
        case "vertical","horizontal":
            action = writable(item,"AXValue")
            if let v = try readAX(item,"AXValue") as? NSNumber { value = v.stringValue }
        default:
            action = writable(item,"AXValue")
            if (action && enabled) || role == "cell" || verificationLabels.contains(normalized(label)) ||
                verificationLabels.contains("@"+role) {
                value = try readAX(item,"AXValue") as? String
            }
        }
        return ControlState(id:id,role:role,label:label,value:value,writable:action,enabled:enabled)
    }
}
