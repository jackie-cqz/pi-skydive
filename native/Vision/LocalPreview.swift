import AppKit
import Vision
import CryptoKit

// The signed helper supplied one window image over a private pipe. This
// viewer has no screen-recording or accessibility privileges of its own.
guard CommandLine.arguments.count==2,["preview","tiles"].contains(CommandLine.arguments[1]) else { exit(2) }
let data=FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty,data.count<=12*1024*1024,
      let image=NSBitmapImageRep(data:data)?.cgImage,
      image.width<=8192,image.height<=8192 else { exit(3) }
// Hash decoded pixels, not the image container. Memory only, top-left origin.
// The parent receives hashes only. No UI, OCR, storage or capture in this mode.
if CommandLine.arguments[1]=="tiles" {
    let w=image.width,h=image.height
    guard w*h<=20_000_000,let ctx=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,
        bytesPerRow:w*4,space:CGColorSpaceCreateDeviceRGB(),
        bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue),let base=ctx.data else {exit(5)}
    ctx.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
    var tiles=[String]()
    for y in stride(from:0,to:h,by:64){
        for x in stride(from:0,to:w,by:64){
            var hash=SHA256()
            for row in y..<min(y+64,h){
                hash.update(bufferPointer:UnsafeRawBufferPointer(start:base.advanced(by:(row*w+x)*4),
                    count:min(64,w-x)*4))
            }
            tiles.append(Data(hash.finalize()).base64EncodedString())
        }
    }
    let result:[String:Any]=["width":w,"height":h,"tiles":tiles]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:result))
    exit(0)
}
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
