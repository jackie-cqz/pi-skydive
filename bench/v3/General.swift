import AppKit

// Two-pane selector and disposable editor. Only stdout reports state.
// The detail value is chosen by the receiving application, not the driver.
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let args=CommandLine.arguments
guard args.count==3 else { exit(2) }
let layout=args[2]
let edit=layout.hasPrefix("edit")
let media=layout.hasPrefix("media") || layout.hasPrefix("playing")
let second=layout.hasSuffix("2")
let win=NSWindow(contentRect:NSRect(x:0,y:0,width:720,height:400),styleMask:[.titled],backing:.buffered,defer:false)
win.title="SkydiveLab "+args[1]
let root=win.contentView!
let folder=second ? "归档" : "工作"
let item=second ? "会议计划" : "项目手册"
let key=edit ? "核验码" : "修改时间"
let value=edit ? String(Int.random(in:100000...999999)) :
    String(format:"%02d:%02d",Int.random(in:0..<24),Int.random(in:0..<60))
let opener=NSButton(checkboxWithTitle:folder,target:nil,action:nil)
let menu=layout.hasPrefix("menu")
let form=layout.hasPrefix("form")
let page=layout.hasPrefix("page")
@MainActor class Pages:NSView {
    let down=NSAccessibility.Action(rawValue:"AXScrollDown")
    override func accessibilityActionNames() -> [NSAccessibility.Action] {
        return page ? [down] : []
    }
    override func accessibilityPerformAction(_ action:NSAccessibility.Action){
        if page && action==down {
            MainActor.assumeIsolated {
                manual.isHidden=false
                history.append("scroll")
                emit("effect")
            }
        }
    }
}
let group=Pages(frame:NSRect(x:second ? 380 : 40,y:75,width:270,height:210))
let manual=NSButton(radioButtonWithTitle:item,target:nil,action:nil)
let other=NSButton(radioButtonWithTitle:"其他资料",target:nil,action:nil)
let detail=NSView(frame:NSRect(x:second ? 40 : 380,y:75,width:270,height:210))
let field=NSTextField(frame:NSRect(x:40,y:295,width:225,height:28))
let next=NSButton(title:"下一步",target:nil,action:nil)
var history=[String](),last="",advanced=false
let proof=NSTextField(labelWithString:value)
@MainActor func emit(_ event:String){
    let row:[String:Any]=["event":event,"id":win.windowNumber,"history":history,
        "at":ProcessInfo.processInfo.systemUptime*1000,"value":value,"selected":manual.state == .on,
        "available":win.isOnActiveSpace && win.isVisible,"text":field.stringValue,"advanced":advanced,"playing":player.playing,"query":player.query]
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:row)+Data([10]))
}
@MainActor func changed(){
    if field.stringValue != last {
        last=field.stringValue
        history.append("set")
        emit("effect")
    }
}
let menuButton=NSButton(title:"主题",target:nil,action:nil)
let choicePanel=NSPanel(contentRect:NSRect(x:0,y:0,width:240,height:100),styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
@MainActor class Receiver:NSObject {
    @objc func showChoices(){
        choicePanel.level = .floating
        choicePanel.setFrameOrigin(NSPoint(x:win.frame.minX+120,y:win.frame.minY+110))
        choicePanel.orderFrontRegardless()
        history.append("openMenu")
        emit("effect")
    }
    @objc func pick(){
        manual.state = .on
        menuButton.setAccessibilityValue("PINE")
        choicePanel.orderOut(nil)
        history.append("pickMenu")
        emit("effect")
    }
    static func tick(){changed()}
    static func report(_ command:String){changed();emit(command=="ping" ? "pong":command)}
    @objc func expand(){
        group.isHidden=opener.state != .on
        opener.setAccessibilityExpanded(opener.state == .on)
        history.append("reveal")
        emit("effect")
    }
    @objc func choose(_ n:NSButton){
        manual.state=n===manual ? .on : .off
        other.state=n===manual ? .off : .on
        detail.isHidden=form || n !== manual
        history.append(n===manual ? "selectRow":"wrong")
        emit("effect")
    }
    @objc func advance(){
        changed()
        field.removeFromSuperview()
        next.removeFromSuperview()
        detail.isHidden=false
        history.append("advance")
        advanced=true
        emit("effect")
    }
}
let receiver=Receiver()
detail.setAccessibilityElement(true)
detail.setAccessibilityRole(.group)
detail.setAccessibilityLabel(item)
detail.setAccessibilityIdentifier("record-a")
proof.setAccessibilityLabel(key)
proof.frame=NSRect(x:15,y:70,width:200,height:26)
detail.addSubview(proof)
detail.isHidden=true
// A local player with no accounts, audio or external effects. Draw text
// directly so a test cannot succeed by reading AX labels instead of pixels.
@MainActor class Player:NSView {
    let song=second ? "MOON" : "PINE"
    var focused=false,blink=false,query=""
    var playing=args[2].hasPrefix("playing")
    var transport:NSRect {NSRect(x:bounds.midX+(second ? 36 : -36)-14,y:bounds.maxY-39,width:28,height:28)}
    var progress:CGFloat=40
    let search=NSRect(x:second ? 260 : 50,y:18,width:330,height:50)
    let row=NSRect(x:second ? 300 : 70,y:150,width:235,height:55)
    let style:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:22,weight:.medium),.foregroundColor:NSColor.black]
    override var isFlipped:Bool {true}
    override var acceptsFirstResponder:Bool {true}
    func tick(){
        blink.toggle()
        if playing {progress+=5}
        needsDisplay=true
    }
    override func draw(_ rect:NSRect){
        NSColor.white.setFill()
        bounds.fill()
        let label={ (s:String,x:CGFloat,y:CGFloat) in
            (s as NSString).draw(at:NSPoint(x:x,y:y),withAttributes:self.style)
        }
        NSColor.darkGray.setStroke()
        NSBezierPath(rect:search).stroke()
        label(query.isEmpty ? "Search":query,search.minX+20,search.minY+10)
        if focused && blink {
            let w=(query as NSString).size(withAttributes:style).width
            NSColor.blue.setFill()
            NSRect(x:search.minX+17+ceil(w),y:search.minY+10,width:2,height:26).fill()
        }
        if query==song {
            label(song,row.minX+12,row.minY+8)
            label("STUDIO",row.maxX+16,row.minY+8)
        }
        if playing || args[2].hasPrefix("playing") {
            NSColor.systemRed.setFill()
            NSRect(x:0,y:bounds.maxY-45,width:progress,height:2).fill()
            label(song,40,bounds.maxY-35)
            let x=transport.midX,y=transport.midY
            NSColor.black.setFill()
            for dx:CGFloat in [-44,44] {NSRect(x:x+dx-4,y:y-5,width:8,height:10).fill()}
            if playing {
                for dx:CGFloat in [-5,2] {NSRect(x:x+dx,y:y-7,width:3,height:14).fill()}
            }else{
                let triangle=NSBezierPath()
                triangle.move(to:NSPoint(x:x-5,y:y-7))
                triangle.line(to:NSPoint(x:x+6,y:y))
                triangle.line(to:NSPoint(x:x-5,y:y+7))
                triangle.close()
                triangle.fill()
            }
        }
    }
    override func mouseDown(with event:NSEvent){
        let point=convert(event.locationInWindow,from:nil)
        focused=search.contains(point)
        if transport.contains(point) && (playing || args[2].hasPrefix("playing")) {
            playing.toggle()
            history.append(playing ? "resume":"pause")
        } else if focused {
            window?.makeFirstResponder(self)
            history.append("focus")
        } else if row.contains(point) && query==song {
            if event.clickCount==2 {playing=true;history.append("play")}
            else {history.append("click")}
        } else {history.append("miss")}
        needsDisplay=true
        emit("effect")
    }
    override func keyDown(with event:NSEvent){
        guard focused,let text=event.characters,!text.isEmpty else {return}
        query+=text
        history.append("input")
        needsDisplay=true
        emit("effect")
    }
}
let player=Player(frame:root.bounds)
if media {
    player.setAccessibilityElement(false)
    if player.playing {player.query=player.song}
    root.addSubview(player)
    Timer.scheduledTimer(withTimeInterval:0.38,repeats:true){_ in MainActor.assumeIsolated{player.tick()}}
} else if menu {
    menuButton.frame=NSRect(x:120,y:230,width:175,height:40)
    menuButton.setAccessibilityRole(.popUpButton)
    menuButton.setAccessibilityLabel("主题")
    menuButton.setAccessibilityValue("Default")
    menuButton.target=receiver
    menuButton.action = #selector(Receiver.showChoices)
    root.addSubview(menuButton)
    let itemButton=NSButton(title:"PINE",target:receiver,action:#selector(Receiver.pick))
    itemButton.frame=NSRect(x:12,y:20,width:216,height:60)
    itemButton.font=NSFont.systemFont(ofSize:24)
    choicePanel.contentView!.addSubview(itemButton)
} else if edit {
    if second {field.setFrameOrigin(NSPoint(x:380,y:235))}
    field.setAccessibilityLabel("分类")
    field.setAccessibilityIdentifier("category")
    root.addSubview(field)
    next.frame=NSRect(x:40,y:120,width:160,height:34)
    next.target=receiver
    next.action = #selector(Receiver.advance)
    root.addSubview(next)
} else {
    let closed=layout.hasPrefix("closed")
    let selected=layout.hasPrefix("selected")
    opener.frame=NSRect(x:second ? 380 : 40,y:300,width:210,height:28)
    opener.setAccessibilityRole(.disclosureTriangle)
    opener.setAccessibilityLabel(folder)
    opener.state=closed ? .off : .on
    opener.setAccessibilityExpanded(!closed)
    opener.target=receiver
    opener.action = #selector(Receiver.expand)
    if !form {root.addSubview(opener)}
    group.setAccessibilityElement(true)
    group.setAccessibilityRole(.radioGroup)
    group.setAccessibilityLabel(folder)
    group.isHidden=closed
    root.addSubview(group)
    let choices=second ? [manual,other] : [other,manual]
    for (i,n) in choices.enumerated(){
        n.frame=NSRect(x:10,y:50+i*65,width:225,height:30)
        n.target=receiver
        n.action = #selector(Receiver.choose(_:))
        n.setAccessibilityIdentifier(n===manual ? "record-a":"record-b")
        group.addSubview(n)
    }
    manual.isHidden=page
    if layout.hasPrefix("duplicate") {
        let n=NSButton(radioButtonWithTitle:item,target:receiver,action:#selector(Receiver.choose(_:)))
        n.frame=NSRect(x:10,y:168,width:225,height:30)
        group.addSubview(n)
    }
    manual.state=selected ? .on : .off
    other.state=selected ? .off : .on
    detail.isHidden = !selected
}
root.addSubview(detail)
win.initialFirstResponder=nil
win.center()
win.orderFrontRegardless()
if media || menu || page {win.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)}
Timer.scheduledTimer(withTimeInterval:0.02,repeats:true){_ in MainActor.assumeIsolated{Receiver.tick()}}
DispatchQueue.global().async {
    while let cmd=readLine(){
        if cmd=="quit" {break}
        DispatchQueue.main.async {Receiver.report(cmd)}
    }
    DispatchQueue.main.async {app.terminate(nil)}
}
DispatchQueue.main.asyncAfter(deadline:.now()+0.45){emit("ready")}
app.run()
