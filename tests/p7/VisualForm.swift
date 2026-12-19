import AppKit

// Deliberately no NSTextField, AX text node, or model-visible helper data.
private let style:[NSAttributedString.Key:Any]=[.font:NSFont.systemFont(ofSize:25,weight:.medium),.foregroundColor:NSColor.black]
private func label(_ text:String,_ x:CGFloat,_ y:CGFloat){
    (text as NSString).draw(at:NSPoint(x:x,y:y),withAttributes:style)
}

private final class Choices:NSView {
    let items=["PINE","PINEAPPLE"].shuffled()
    weak var form:VisualForm?
    override var isFlipped:Bool {true}
    override func draw(_ rect:NSRect){
        NSColor.white.setFill()
        bounds.fill()
        for (i,text) in items.enumerated(){label(text,20,CGFloat(64*i+16))}
    }
    override func mouseDown(with event:NSEvent){
        let index=Int(convert(event.locationInWindow,from:nil).y/64)
        if items.indices.contains(index){form?.choose(items[index])}
    }
}
final class VisualForm:NSView {
    var lookup=false,suggestOnFocus=false
    var focused=false,blink=false
    var value="",selected=""
    var clicks=0
    var panel:NSPanel?
    override var acceptsFirstResponder:Bool {true}
    override var isFlipped:Bool {true}
    func record(_ event:String){
        let data:[String:Any]=["event":event,"value":value,"selected":selected,"clicks":clicks]
        FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:data)+Data([10]))
    }
    func start(){
        setAccessibilityElement(false)
        Timer.scheduledTimer(withTimeInterval:0.43,repeats:true){ [weak self] _ in
            guard let self,self.focused else {return}
            self.blink.toggle()
            self.needsDisplay=true
        }
        record("ready")
    }
    let field=NSRect(x:60,y:68,width:396,height:62)
    override func draw(_ rect:NSRect){
        NSColor.white.setFill()
        bounds.fill()
        if lookup && !selected.isEmpty {
            label(selected,100,48)
            if blink {
                NSColor.systemBlue.setFill()
                NSRect(x:108,y:241,width:2,height:30).fill()
            }
            return
        }
        label("Catalog",60,15)
        NSColor.darkGray.setStroke()
        NSBezierPath(rect:field).stroke()
        if value.isEmpty {label("Filter",90,84)}else{label(value,80,84)}
        if focused && blink {
            NSColor.systemBlue.setFill()
            let width=(value as NSString).size(withAttributes:style).width
            NSRect(x:77+ceil(width),y:84,width:2,height:30).fill()
        }
        if !selected.isEmpty {label("Selected "+selected,60,220)}
    }
    override func mouseDown(with event:NSEvent){
        focused=field.contains(convert(event.locationInWindow,from:nil))
        window?.makeFirstResponder(self)
        blink=true
        needsDisplay=true
        record(focused ? "focus":"miss")
        if focused && suggestOnFocus && panel==nil {showResults()}
    }
    override func keyDown(with event:NSEvent){
        guard focused,let text=event.characters,!text.isEmpty else {return}
        value+=text
        needsDisplay=true
        record("key")
        if value.count==(lookup ? 4 : 5) && panel==nil {showResults()}
    }
    func showResults(){
        guard let window else{return}
        let origin=window.convertPoint(toScreen:convert(NSPoint(x:60,y:267),to:nil))
        let popup=NSPanel(contentRect:NSRect(origin:origin,size:NSSize(width:300,height:128)),
            styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
        popup.level = .floating
        let rows=Choices(frame:NSRect(x:0,y:0,width:300,height:128))
        rows.form=self
        popup.contentView=rows
        popup.orderFrontRegardless()
        panel=popup
        record("popup")
    }
    func choose(_ name:String){
        selected=name
        clicks+=1
        focused=lookup
        panel?.orderOut(nil)
        needsDisplay=true
        record("chosen")
    }
}
