import AppKit
import Vision

// The signed helper supplied one window image over a private pipe. This
// viewer has no screen-recording or accessibility privileges of its own.
guard CommandLine.arguments.dropFirst()==["preview"] else { exit(2) }
let data=FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty,data.count<=12*1024*1024,
      let image=NSBitmapImageRep(data:data)?.cgImage,
      image.width<=8192,image.height<=8192 else { exit(3) }
let query=VNRecognizeTextRequest()
query.recognitionLevel = .accurate
query.recognitionLanguages=["zh-Hans","en-US"]
query.usesLanguageCorrection=false
do{try VNImageRequestHandler(cgImage:image).perform([query])}catch{exit(4)}
let matches=(query.results ?? []).prefix(100)
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let panel=NSAlert()
panel.messageText="Pi Skydive · 本机文字识别"
panel.informativeText="本次识别到 "+String(matches.count)+" 个区域。仅供核对，20 秒后关闭。"
let w=CGFloat(image.width),h=CGFloat(image.height)
let scale=min(540/w,300/h,1)
let view=NSView(frame:NSRect(x:0,y:0,width:540,height:h*scale+135))
let thumbnail=NSImageView(frame:NSRect(x:0,y:130,width:w*scale,height:h*scale))
thumbnail.image=NSImage(cgImage:image,size:thumbnail.frame.size)
thumbnail.wantsLayer=true
view.addSubview(thumbnail)
for match in matches {
    let b=match.boundingBox
    let box=CALayer()
    box.frame=NSRect(x:b.minX*w*scale,y:b.minY*h*scale,width:b.width*w*scale,height:b.height*h*scale)
    box.borderWidth=1
    box.borderColor=NSColor.systemOrange.cgColor
    thumbnail.layer?.addSublayer(box)
}
let scroll=NSScrollView(frame:NSRect(x:0,y:0,width:540,height:118))
scroll.hasVerticalScroller=true
let words=NSTextView(frame:scroll.contentView.bounds)
words.isEditable=false
words.isSelectable=false
words.isVerticallyResizable=true
words.textContainer?.widthTracksTextView=true
words.string=matches.compactMap{$0.topCandidates(1).first?.string}.joined(separator:"\n")
scroll.documentView=words
view.addSubview(scroll)
panel.accessoryView=view
panel.addButton(withTitle:"关闭")
app.activate(ignoringOtherApps:true)
DispatchQueue.main.asyncAfter(deadline:.now()+20){NSApp.stopModal()}
panel.runModal()
FileHandle.standardOutput.write(Data(String(matches.count).utf8))
