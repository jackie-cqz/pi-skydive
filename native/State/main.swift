// Read-only numeric AX evidence for controls whose AXValue isn't a string.
// No input events, screenshots, prompting, application activation or file I/O.
import ApplicationServices
import Foundation

struct Control: Decodable {
    let role: String
    let identifier: String
    let label: String
}
struct Query: Decodable {
    let pid: Int32
    let windowId: UInt32
    let title: String
    let controls: [Control]
}
struct Evidence: Encodable {
    let value: String?
    let enabled: Bool?
    let selected: Bool?
    let expanded: Bool?
}

func attr(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &result) == .success else {return nil}
    return result
}
func string(_ element: AXUIElement, _ name: String) -> String {
    attr(element,name) as? String ?? ""
}
func rootMatches(_ window: AXUIElement, _ bounds: CGRect) -> Bool {
    guard let pos=attr(window,"AXPosition"),let size=attr(window,"AXSize"),
          CFGetTypeID(pos)==AXValueGetTypeID(),CFGetTypeID(size)==AXValueGetTypeID() else {return false}
    var point=CGPoint.zero,extent=CGSize.zero
    guard AXValueGetValue(pos as! AXValue,.cgPoint,&point),
          AXValueGetValue(size as! AXValue,.cgSize,&extent) else {return false}
    return abs(point.x-bounds.minX)<2 && abs(point.y-bounds.minY)<2 &&
        abs(extent.width-bounds.width)<2 && abs(extent.height-bounds.height)<2
}
func evidence(_ q: Query) -> [Evidence?] {
    guard q.pid>0,q.windowId>0,!q.title.isEmpty,q.controls.count<=64,
          let rows=CGWindowListCopyWindowInfo(.optionIncludingWindow,q.windowId) as? [[String:Any]],
          rows.count==1,(rows[0][kCGWindowOwnerPID as String] as? NSNumber)?.int32Value==q.pid,
          let raw=rows[0][kCGWindowBounds as String] as? NSDictionary,
          let box=CGRect(dictionaryRepresentation:raw) else {return []}
    let app=AXUIElementCreateApplication(q.pid)
    AXUIElementSetMessagingTimeout(app,0.35)
    let windows=(attr(app,"AXWindows") as? [AXUIElement] ?? []).filter{
        string($0,"AXTitle")==q.title && rootMatches($0,box)
    }
    guard windows.count==1 else {return []}
    let roles:Set<String>=["AXCheckBox","AXRadioButton","AXDisclosureTriangle","AXRow","AXListItem"]
    var found=Array(repeating:[Evidence](),count:q.controls.count)
    var nodes=windows
    var i=0
    let deadline=ProcessInfo.processInfo.systemUptime+1.4
    while i<nodes.count {
        guard nodes.count<=1800,ProcessInfo.processInfo.systemUptime<deadline else {return []}
        let node=nodes[i]
        i+=1
        let role=string(node,"AXRole")
        if roles.contains(role) {
            let title=string(node,"AXTitle")
            let label=title.isEmpty ? string(node,"AXDescription") : title
            let identifier=string(node,"AXIdentifier")
            for (j,item) in q.controls.enumerated() where
                item.role==role && item.identifier==identifier && item.label==label && (!label.isEmpty || !identifier.isEmpty) {
                let number=(role=="AXRadioButton" || role=="AXCheckBox") ? attr(node,"AXValue") as? NSNumber : nil
                let value=number.flatMap { $0.doubleValue==1 ? "1" : $0.doubleValue==0 ? "0" : nil }
                found[j].append(Evidence(value:value,enabled:attr(node,"AXEnabled") as? Bool,
                    selected:attr(node,"AXSelected") as? Bool,expanded:attr(node,"AXExpanded") as? Bool))
            }
        }
        if role != "AXSecureTextField" {nodes.append(contentsOf:attr(node,"AXChildren") as? [AXUIElement] ?? [])}
    }
    guard string(windows[0],"AXTitle")==q.title && rootMatches(windows[0],box) else {return []}
    return found.map{$0.count==1 ? $0[0] : nil}
}
if CommandLine.arguments.dropFirst().first=="--status" {
    print(AXIsProcessTrusted() ? "trusted" : "untrusted")
    exit(0)
}
guard AXIsProcessTrusted(),let line=readLine(),line.utf8.count<65536,
      let q=try? JSONDecoder().decode(Query.self,from:Data(line.utf8)) else {exit(2)}
FileHandle.standardOutput.write(try JSONEncoder().encode(evidence(q)))
