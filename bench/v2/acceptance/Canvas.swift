import AppKit
import ScreenCaptureKit
import Vision

// Draw the targets directly. No accessibility label or event counter contains
// their coordinates. Recognition is performed on pixels from the actual window.
final class Board: NSView {
    override var isFlipped: Bool { true }
    let field=NSTextField(frame:NSRect(x:80,y:240,width:300,height:35))
    let area=NSTextView(frame:NSRect(x:75,y:223,width:325,height:78))
    var cover:NSPanel?
    var decoration=false, marker=false
    var hits=0, drops=0, movements=0, wheel=0
    var held=false, dragged=false
    var first: NSPoint { NSPoint(x:bounds.width*0.28,y:154) }
    var last: NSPoint { NSPoint(x:bounds.width*0.74,y:154) }
    override func draw(_ dirtyRect:NSRect){
        NSColor.white.setFill()
        bounds.fill()
        if decoration {
            NSColor.systemGreen.setFill()
            NSRect(x:465,y:40,width:28,height:28).fill()
        }
        let style:[NSAttributedString.Key:Any]=[.font:NSFont.boldSystemFont(ofSize:32),.foregroundColor:NSColor.black]
        ("ORANGE 27" as NSString).draw(at:NSPoint(x:82,y:32),withAttributes:style)
        for (p,c) in [(first,NSColor(srgbRed:0.93,green:0.45,blue:0.12,alpha:1)),(last,NSColor(srgbRed:0.12,green:0.42,blue:0.93,alpha:1))]{
            (marker && p == first ? NSColor.purple : c).setFill()
            NSBezierPath(ovalIn:NSRect(x:p.x-36,y:p.y-36,width:72,height:72)).fill()
        }
    }
    func near(_ e:NSEvent,_ point:NSPoint)->Bool{
        let p=convert(e.locationInWindow,from:nil)
        return hypot(p.x-point.x,p.y-point.y)<36
    }
    override func mouseMoved(with e:NSEvent){if near(e,first){movements+=1}}
    override func mouseDown(with e:NSEvent){held=near(e,first);dragged=false}
    override func mouseDragged(with e:NSEvent){dragged=true}
    override func mouseUp(with e:NSEvent){
        if held && dragged && near(e,last){drops+=1}
        if held && !dragged && near(e,first){hits+=1}
        held=false
    }
    override func scrollWheel(with e:NSEvent){if near(e,first) && e.scrollingDeltaY != 0 {wheel+=1}}
}

func analyze(_ image:CGImage,ocr:Bool)throws->[String:Any] {
    let w=image.width,h=image.height
    guard w>0,h>0,w<=4096,h<=4096 else{throw CocoaError(.coderInvalidValue)}
    var rgba=[UInt8](repeating:0,count:w*h*4)
    try rgba.withUnsafeMutableBytes{bytes in
        guard let ctx=CGContext(data:bytes.baseAddress,width:w,height:h,bitsPerComponent:8,bytesPerRow:w*4,
            space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)
        else{throw CocoaError(.coderInvalidValue)}
        ctx.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
    }
    var masks=[Set<Int>(),Set<Int>()]
    for y in stride(from:0,to:h,by:3){
        for x in stride(from:0,to:w,by:3){
            let i=4*(y*w+x)
            let r=rgba[i],g=rgba[i+1],b=rgba[i+2]
            guard g>65 && g<155 && ((r>190 && b<80) || (b>190 && r<80)) else{continue}
            let n=r>b ? 0:1
            masks[n].insert(y*w+x)
        }
    }
    var boxes=[[String:Int]]()
    for i in 0...1 {
        // Reject duplicate color targets. Tiny disconnected title bar details
        // and JPEG artifacts are not candidate regions.
        var components=[[Int]]()
        while let start=masks[i].popFirst(){
            var todo=[start],component=[Int]()
            while let at=todo.popLast(){
                component.append(at)
                for next in [at-3,at+3,at-3*w,at+3*w] where masks[i].remove(next) != nil {todo.append(next)}
            }
            if component.count>150{components.append(component)}
        }
        guard components.count==1 else{throw NSError(domain:"marker",code:i*100+components.count)}
        let xs=components[0].map{$0%w},ys=components[0].map{$0/w}
        let x=xs.min()!,y=ys.min()!,dx=xs.max()!-x,dy=ys.max()!-y
        guard abs(dx-dy)<8 && xs.count*9>dx*dy/2 else{throw NSError(domain:"shape",code:i)}
        boxes.append(["x":x,"y":y,"width":dx,"height":dy])
    }
    var result:[String:Any]=["boxes":boxes,"width":w,"height":h]
    if ocr {
        let query=VNRecognizeTextRequest()
        query.recognitionLevel = .accurate
        query.usesLanguageCorrection=false
        try VNImageRequestHandler(cgImage:image).perform([query])
        let words=(query.results ?? []).compactMap{$0.topCandidates(1).first?.string}.joined(separator:" ")
        result["recognized"]=words.contains("ORANGE 27")
        let thumb=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])!
        result["preview"]="data:image/png;base64,"+thumb.base64EncodedString()
    }
    return result
}

func reply(_ data:[String:Any]){
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject:data)+Data([10]))
}

@MainActor func ownFrame(_ w:NSWindow) async throws -> CGImage {
    let candidates=try await SCShareableContent.currentProcess.windows.filter{
        Int($0.windowID)==w.windowNumber && $0.owningApplication?.processID==getpid() && $0.isOnScreen
    }
    guard candidates.count==1,w.isKeyWindow else{throw CocoaError(.coderInvalidValue)}
    let filter=SCContentFilter(desktopIndependentWindow:candidates[0])
    let config=SCStreamConfiguration()
    config.width=Int(w.frame.width*w.backingScaleFactor)
    config.height=Int(w.frame.height*w.backingScaleFactor)
    config.ignoreShadowsSingleWindow=true
    config.showsCursor=false
    config.includeChildWindows=false
    return try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
}

let app=NSApplication.shared
app.setActivationPolicy(.regular)
let window=NSWindow(contentRect:NSRect(x:0,y:0,width:520,height:320),styleMask:[.titled,.miniaturizable],backing:.buffered,defer:false)
let board=Board(frame:window.contentView!.bounds)
window.title="Skydive Canvas QA"
board.field.focusRingType = .none
board.field.setAccessibilityLabel("Sky field")
board.addSubview(board.field)
window.contentView=board
window.acceptsMouseMovedEvents=true
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps:true)
let controlled=CommandLine.arguments.dropFirst().first=="trial"
DispatchQueue.main.asyncAfter(deadline:.now()+(controlled ? 85:12)){NSApp.terminate(nil)}
if controlled {
    DispatchQueue.global().async {
        while let line=readLine(){
            Task { @MainActor in
                let f=window.frame
                let clear=[board.first,board.last,NSPoint(x:190,y:255)].allSatisfy{point in
                    let at=window.convertPoint(toScreen:board.convert(point,to:nil))
                    return NSWindow.windowNumber(at:at,belowWindowWithWindowNumber:0)==window.windowNumber
                }
                let editor:NSText?=board.area.superview == nil ? board.field.currentEditor():board.area
                let pointer=NSEvent.mouseLocation
                let pt=window.convertPoint(fromScreen:pointer)
                let p=board.convert(pt,from:nil)
                var state:[String:Any]=["obscured":!clear,"id":window.windowNumber,"bounds":["x":f.minX,"y":f.minY,"width":f.width,"height":f.height],
                    "scale":window.backingScaleFactor,"screen":window.screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber ?? 0,
                    "front":window.isKeyWindow && NSApp.isActive,"visible":window.occlusionState.contains(.visible),
                    "mini":window.isMiniaturized,"hidden":NSApp.isHidden,"hits":board.hits,"drops":board.drops,"moves":board.movements,
                    "pointer":hypot(p.x-board.first.x,p.y-board.first.y)<36,"wheel":board.wheel,
                    "focused":editor != nil && window.firstResponder === editor,
                    "multiline":editor?.string=="Sky27\nBlue42","selected":editor?.selectedRange.length ?? -1,
                    "digits":editor?.string=="52727","typed":editor?.string=="Sky27","length":editor?.string.count ?? -1,
                    "lowercase":editor?.string=="sky27","caret":editor?.selectedRange.location ?? -1]
                do{
                    switch line {
                    case "decoration":
                        board.decoration.toggle()
                        board.needsDisplay=true
                    case "marker":
                        board.marker.toggle()
                        board.needsDisplay=true
                    case "capture":
                        state["stage"]="capture"
                        let image=try await ownFrame(window)
                        state["stage"]="recognition"
                        state["pixels"]=try analyze(image,ocr:true)
                    case "document":
                        board.field.removeFromSuperview()
                        board.area.isRichText=false
                        board.area.setAccessibilityLabel("Sky document")
                        board.addSubview(board.area)
                        window.makeFirstResponder(board.area)
                    case "move":
                        window.setFrameOrigin(NSPoint(x:f.minX+38,y:f.minY+12))
                    case "cover":
                        let center=window.convertPoint(toScreen:board.convert(board.first,to:nil))
                        let rect=NSRect(x:center.x-25,y:center.y-25,width:50,height:50)
                        let mask=NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
                        mask.isReleasedWhenClosed=false
                        mask.backgroundColor = .gray
                        window.addChildWindow(mask,ordered:.above)
                        board.cover=mask
                    case "uncover":
                        if let mask=board.cover { window.removeChildWindow(mask);mask.orderOut(nil);board.cover=nil }
                    case "resize":window.setContentSize(NSSize(width:640,height:340))
                    case "focus":window.makeFirstResponder(board.field)
                    case "minimize":window.miniaturize(nil)
                    case "restore":window.deminiaturize(nil);window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)
                    case "hide":NSApp.hide(nil)
                    case "quit":NSApp.terminate(nil)
                    case "status":break
                    default:
                        guard line.hasPrefix("image "),let data=Data(base64Encoded:String(line.dropFirst(6))),
                          let image=NSBitmapImageRep(data:data)?.cgImage else{throw CocoaError(.coderInvalidValue)}
                        state["pixels"]=try analyze(image,ocr:false)
                    }
                }catch{state["failed"]=true;state["code"]=(error as NSError).code;state["domain"]=(error as NSError).domain}
                reply(state)
            }
        }
        DispatchQueue.main.async{NSApp.terminate(nil)}
    }
}
app.run()
