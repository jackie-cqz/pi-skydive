import AppKit
import Vision
import CryptoKit

// No screen capture or input here. Images arrive on stdin from the signed
// window backend. Return only geometry, OCR and hashes to the private worker.
func emit(_ result: Any) -> Never {
    guard let data=try? JSONSerialization.data(withJSONObject:result,options:.sortedKeys) else {exit(3)}
    FileHandle.standardOutput.write(data)
    exit(0)
}

let args=Array(CommandLine.arguments.dropFirst())
guard let op=args.first else {exit(2)}
if op=="layers" {
    guard args.count==3,let pid=Int(args[1]),let main=Int(args[2]),
          let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else {exit(3)}
    var rows=[[String:Any]]()
    for r in list where r["kCGWindowOwnerPID"] as? Int==pid {
        guard let id=r["kCGWindowNumber"] as? Int,let layer=r["kCGWindowLayer"] as? Int,
              let b=r["kCGWindowBounds"] as? NSDictionary,let rect=CGRect(dictionaryRepresentation:b),
              !rect.isEmpty,(r["kCGWindowAlpha"] as? Double ?? 0)>0 else {continue}
        rows.append(["id":id,"layer":layer,"box":[rect.minX,rect.minY,rect.width,rect.height]])
        if id==main {emit(rows)}
    }
    emit([])
}

if op=="hit" {
    NSApplication.shared.setActivationPolicy(.prohibited)
    guard args.count==5,let id=Int(args[1]),let pid=Int(args[2]),let x=Double(args[3]),let y=Double(args[4]),
          let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else {exit(3)}
    // AppKit hit testing excludes click-through windows and the cursor.
    guard let screen=NSScreen.screens.first else {exit(3)}
    let point=NSPoint(x:x,y:screen.frame.maxY-y)
    let top=NSWindow.windowNumber(at:point,belowWindowWithWindowNumber:0)
    let owned=list.contains { r in r["kCGWindowNumber"] as? Int==id && r["kCGWindowOwnerPID"] as? Int==pid }
    emit(["hit":owned && top==id])
}

let data=FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty,data.count<=64*1024*1024 else {exit(3)}
func decode(_ bytes: Data)->CGImage {
    guard let img=NSBitmapImageRep(data:bytes)?.cgImage,img.width<=4096,img.height<=4096,
          img.width*img.height<=4_000_000 else {exit(3)}
    return img
}
if op=="ocr" {
    let img=decode(data)
    let q=VNRecognizeTextRequest()
    q.recognitionLevel = .accurate
    q.recognitionLanguages=["zh-Hans","en-US"]
    q.usesLanguageCorrection=false
    try VNImageRequestHandler(cgImage:img).perform([q])
    var words=[[String:Any]]()
    for hit in (q.results ?? []).prefix(120) {
        guard let top=hit.topCandidates(1).first,top.confidence>=0.35 else {continue}
        let b=hit.boundingBox,w=CGFloat(img.width),h=CGFloat(img.height)
        let box=[b.minX*w,(1-b.maxY)*h,b.width*w,b.height*h].map{Int($0.rounded())}
        words.append(["text":String(top.string.prefix(256)),"box":box])
    }
    emit(words)
}

func patch(_ pixels:UnsafeMutablePointer<UInt8>,_ w:Int,_ h:Int,_ c:[Int])->String {
    let left=max(0,c[0]-64),right=min(w,c[0]+128)
    let top=max(0,c[1]-20),bottom=min(h,c[1]+c[3]+20)
    var hash=SHA256()
    for y in top..<bottom {
        hash.update(bufferPointer:UnsafeRawBufferPointer(start:pixels+(y*w+left)*4,count:(right-left)*4))
    }
    return Data(hash.finalize()).base64EncodedString()
}
func render(_ img:CGImage,_ w:Int,_ h:Int)->CGContext {
    guard img.width==w,img.height==h,let ctx=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,
        bytesPerRow:w*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else {exit(3)}
    ctx.draw(img,in:CGRect(x:0,y:0,width:w,height:h))
    return ctx
}
if op=="patch" {
    let img=decode(data),c=args.dropFirst().compactMap{Int($0)}
    guard c.count==4,c[0]>=0,c[0]<img.width,c[1]>=0,c[1]<img.height,(10...72).contains(c[3]) else {exit(2)}
    let ctx=render(img,img.width,img.height)
    let value=withExtendedLifetime(ctx){patch(ctx.data!.assumingMemoryBound(to:UInt8.self),img.width,img.height,c)}
    emit(["value":value])
}
guard op=="blink",let encoded=try JSONSerialization.jsonObject(with:data) as? [String],
      (4...8).contains(encoded.count) else {exit(2)}
let images=encoded.map{decode(Data(base64Encoded:$0) ?? Data())}
let w=images[0].width,h=images[0].height
let frames=images.map{render($0,w,h)}
let pixels=frames.map{$0.data!.assumingMemoryBound(to:UInt8.self)}
// Detect a thin vertical stroke that appears AND disappears in a short burst.
// Group by temporal pattern to exclude one-way changes and animations.
var mask=[UInt8](repeating:0,count:w*h)
for i in 0..<(w*h) {
    let j=i*4
    let first=pixels[0]
    var bits:UInt8=0
    for t in 1..<pixels.count {
        let next=pixels[t]
        let delta=abs(Int(first[j])-Int(next[j]))+abs(Int(first[j+1])-Int(next[j+1]))+abs(Int(first[j+2])-Int(next[j+2]))
        if delta>118 {bits |= 1<<t}
    }
    // A differing sample must be followed by a return to the initial state.
    if bits != 0 {
        let firstChange=bits.trailingZeroBitCount
        if ((firstChange+1)..<pixels.count).contains(where:{ bits & (1<<$0)==0 }) {mask[i]=bits}
    }
}
var candidates=[[Int]]()
for x in 0..<w {
    var y=0
    while y<h {
        let code=mask[y*w+x],start=y
        y+=1
        if code==0 {continue}
        while y<h && mask[y*w+x]==code {y+=1}
        let length=y-start
        if length<10 || length>72 {continue}
        if let prev=candidates.last,x==prev[0]+prev[2],abs(prev[1]-start)<=3,abs(prev[3]-length)<=4 {
            candidates[candidates.count-1][2]+=1
        } else {candidates.append([x,start,1,length])}
    }
}
let thin=candidates.filter{$0[2]<=5 && $0[3]>=4*$0[2]}
guard thin.count==1 else {emit([:])}
let c=thin[0]
// Do not treat a vertical edge of a changing icon or word as an editor.
var outside=0
for y in max(0,c[1]-4)..<min(h,c[1]+c[3]+4) {
    for x in max(0,c[0]-10)..<min(w,c[0]+c[2]+10) {
        if (x<c[0]-1 || x>c[0]+c[2]) && mask[y*w+x] != 0 {outside+=1}
    }
}
guard outside<6 else {emit([:])}
// Hash the two real phases of the caret, without masking any image region.
// Both phases must match again before input is allowed.
let ix=c[1]*w+c[0]
guard let changed=(1..<pixels.count).first(where:{mask[ix] & (1<<$0) != 0}) else {emit([:])}
withExtendedLifetime(frames) {
    let phases=[patch(pixels[0],w,h,c),patch(pixels[changed],w,h,c)].sorted()
    guard phases.contains(patch(pixels[frames.count-1],w,h,c)) else {emit([:])}
    emit(["box":c,"phases":phases,"alternate":changed])
}
