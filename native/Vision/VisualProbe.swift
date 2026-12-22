import AppKit
import Vision
import CryptoKit

// No screen capture or input here. Images arrive on stdin from the signed
// window backend. Return only geometry, OCR and hashes to the private worker.
// The private worker may reuse Vision initialization for one lease.
// Frames are length-prefixed on stdin. No socket, files or global cache.
func readBytes(_ length:Int)->Data {
    var value=Data()
    while value.count<length {
        let part=FileHandle.standardInput.readData(ofLength:length-value.count)
        if part.isEmpty {exit(value.isEmpty ? 0 : 3)}
        value.append(part)
    }
    return value
}
func reply(_ result:Any) throws {
    var bytes=try JSONSerialization.data(withJSONObject:result,options:.sortedKeys)
    bytes.append(10)
    FileHandle.standardOutput.write(bytes)
}
let arguments=Array(CommandLine.arguments.dropFirst())
if arguments==["serve"] {
    while true {
        try autoreleasepool {
            let header=readBytes(8)
            let size=header.prefix(4).reduce(0){$0*256+Int($1)}
            let length=header.suffix(4).reduce(0){$0*256+Int($1)}
            guard (1...4096).contains(size),length<=64*1024*1024,
                  let args=try JSONSerialization.jsonObject(with:readBytes(size)) as? [String] else {exit(2)}
            try reply(execute(args,readBytes(length)))
        }
    }
} else {
    try reply(execute(arguments,nil))
}

func execute(_ args:[String],_ payload:Data?) throws -> Any {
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
        if id==main {return rows}
    }
    return [[String:Any]]()
}

if op=="hit" {
    NSApplication.shared.setActivationPolicy(.prohibited)
    guard args.count==5,let id=Int(args[1]),let pid=Int(args[2]),let x=Double(args[3]),let y=Double(args[4]),
          let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] else {exit(3)}
    // AppKit hit testing excludes click-through windows and the cursor.
    let screen=CGDisplayBounds(CGMainDisplayID())
    let point=NSPoint(x:x,y:screen.height-y)
    let top=NSWindow.windowNumber(at:point,belowWindowWithWindowNumber:0)
    let owned=list.contains { r in r["kCGWindowNumber"] as? Int==id && r["kCGWindowOwnerPID"] as? Int==pid }
    return (["hit":owned && top==id])
}

let data=payload ?? FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty,data.count<=64*1024*1024 else {exit(3)}
func decode(_ bytes: Data)->CGImage {
    guard let img=NSBitmapImageRep(data:bytes)?.cgImage,img.width<=4096,img.height<=4096,
          img.width*img.height<=4_000_000 else {exit(3)}
    return img
}
// Keep all coordinates in the original screenshot space, including Retina
// windows whose image size differs from their global bounds in points.
func recognize(_ source:CGImage, region:CGRect? = nil) throws -> [[String:Any]] {
    let bounds=CGRect(x:0,y:0,width:source.width,height:source.height)
    let area=(region?.integral ?? bounds).intersection(bounds)
    guard area.width>=8,area.height>=8 else {return []}
    let img:CGImage
    if region != nil {
        let width=Int(area.width)*3,height=Int(area.height)*3
        guard width*height<=4_000_000,let crop=source.cropping(to:area),
              let ctx=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,
                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else {return []}
        ctx.interpolationQuality = .high
        ctx.draw(crop,in:CGRect(x:0,y:0,width:width,height:height))
        guard let enlarged=ctx.makeImage() else {return []}
        img=enlarged
    }else{img=source}
    let q=VNRecognizeTextRequest()
    q.recognitionLevel = .accurate
    q.recognitionLanguages=["zh-Hans","en-US"]
    q.usesLanguageCorrection=false
    try VNImageRequestHandler(cgImage:img).perform([q])
    var words=[[String:Any]]()
    for hit in (q.results ?? []).prefix(120) {
        guard let top=hit.topCandidates(1).first,top.confidence>=0.35 else {continue}
        let b=hit.boundingBox,w=area.width,h=area.height
        // Avoid inventing a short label by clipping part of a longer word.
        if region != nil && ((area.minX>0 && b.minX*w<2) || (area.maxX<bounds.maxX && (1-b.maxX)*w<2)
           || (area.minY>0 && (1-b.maxY)*h<2) || (area.maxY<bounds.maxY && b.minY*h<2)){continue}
        let box=[area.minX+b.minX*w,area.minY+(1-b.maxY)*h,b.width*w,b.height*h].map{Int($0.rounded())}
        words.append(["text":String(top.string.prefix(256)),"box":box])
    }
    return words
}
// Locate a high-contrast, right-facing transport glyph between the
// previous/next controls. A button label, colour or screen centre by
// itself is not evidence. Keep the bounding box only, never the pixels.
func transportGlyph(_ px:UnsafeMutablePointer<UInt8>,_ w:Int,_ h:Int)->(String,[Int])? {
    guard w>=240,h>=80 else {return nil}
    let top=max(0,h-100),left=w/4,right=w-left
    let stride=right-left
    var matches=[(String,[Int])]()
    for light in [true,false] {
        var stems=[[Int]]()
        var mask=[Bool](repeating:false,count:stride*(h-top))
        for y in top..<h {
            for x in left..<right {
                let j=(y*w+x)*4
                let r=Int(px[j]),g=Int(px[j+1]),b=Int(px[j+2])
                mask[(y-top)*stride+x-left]=light ? min(r,g,b)>184 : max(r,g,b)<70
            }
        }
        func neighbour(_ direction:Int,_ mid:Int,_ cy:Int,_ height:Int)->Bool {
            var count=0
            for offset in height*2...height*5 {
                let x=mid+direction*offset
                if x<0 || x>=stride {continue}
                for y in max(0,cy-height/2)...min(h-top-1,cy+height/2) {
                    let j=((top+y)*w+left+x)*4
                    let a=Int(px[j]),b=Int(px[j+1]),c=Int(px[j+2])
                    if light ? min(a,b,c)>184 : max(a,b,c)<70 {count+=1}
                }
            }
            return count>=height
        }
        for seed in mask.indices where mask[seed] {
            var pending=[seed],points=[Int]()
            mask[seed]=false
            var x0=stride,x1=0,y0=h,y1=0
            while let p=pending.popLast() {
                let x=p%stride,y=p/stride
                x0=min(x0,x);x1=max(x1,x);y0=min(y0,y);y1=max(y1,y)
                if points.count<1200 {points.append(p)}
                for q in [p-1,p+1,p-stride,p+stride] where mask.indices.contains(q) && mask[q] && abs(q%stride-x)<=1 {
                    mask[q]=false
                    pending.append(q)
                }
            }
            let width=x1-x0+1,height=y1-y0+1
            if (12...38).contains(height),width>=2,width*3<=height,points.count*5>=width*height*4 {
                stems.append([x0,y0,width,height])
            }
            guard (10...32).contains(width),(12...38).contains(height),
                  width*10>=height*6,width*10<=height*11,
                  (40...68).contains(points.count*100/(width*height)) else {continue}
            // A play triangle has a vertical left edge, a centred tip
            // and a decreasing, contiguous vertical span towards the tip.
            var columns=[[Int]](repeating:[],count:width)
            for p in points {columns[p%stride-x0].append(p/stride-y0)}
            let shape=columns.enumerated().allSatisfy { i,col in
                guard let a=col.min(),let b=col.max(),b-a+1==col.count else {return false}
                let expected=height*(width-i)/width
                return abs(a+b-height+1)<=3 && abs(col.count-expected)<=max(3,height/4)
            }
            guard shape else {continue}
            let mid=(x0+x1)/2,cy=(y0+y1)/2
            if neighbour(-1,mid,cy,height) && neighbour(1,mid,cy,height) {matches.append(("play",[left+x0,top+y0,width,height]))}
        }
        // Two isolated, equal vertical bars. Reject text clusters and
        // repeated equalizer bars. Motion is checked separately in JS.
        guard stems.count<=64 else {continue}
        for a in stems {
            let height=a[3]
            let peers=stems.filter { abs($0[0]-a[0])<height*2 && abs($0[1]-a[1])<height/2 }
            guard peers.count==2,let b=peers.first(where:{$0[0]>a[0]}) else {continue}
            let gap=b[0]-a[0]-a[2],width=b[0]+b[2]-a[0]
            let mid=a[0]+width/2,cy=a[1]+height/2
            if neighbour(-1,mid,cy,height),neighbour(1,mid,cy,height),
                abs(b[1]-a[1])<=1 && abs(b[2]-a[2])<=1 && abs(b[3]-height)<=1 &&
                gap>=2 && gap*2<=height && width*2>=height && width<=height {
                matches.append(("pause",[left+a[0],top+a[1],width,height]))
            }
        }
    }
    return matches.count==1 ? matches[0] : nil
}

// Small persistent status text (titles, elapsed and total time) often
// disappears during full-window recognition. Keep original image coordinates.
if op=="footer" || op=="transport" {
    let img=decode(data),top=max(0,img.height-100)
    var words=[[String:Any]]()
    for x in stride(from:0,to:img.width,by:288) where op=="footer" {
        // Spinning cover art or a progress animation can suppress an
        // adjacent title. Also read the inset text area without the art.
        // Preserve absolute boxes for overlap deduplication by the worker.
        words+=try recognize(img,region:CGRect(x:x+80,y:top+20,width:256,height:80))
        words+=try recognize(img,region:CGRect(x:x,y:top,width:352,height:100))
    }
    // Measure a thin, continuous coloured track above the bottom controls.
    // A small gap can occur at a divider. Keep only geometry, never pixels.
    let w=img.width,h=img.height
    let ctx=render(img,w,h)
    var bars=[[Int]]()
    withExtendedLifetime(ctx) {
        let px=ctx.data!.assumingMemoryBound(to:UInt8.self)
        for y in max(0,h-144)..<h {
            var end=0,gap=0
            for x in 0..<w {
                let j=(y*w+x)*4
                let a=Int(px[j]),b=Int(px[j+1]),c=Int(px[j+2])
                if max(a,b,c)-min(a,b,c)>55 {
                    end=x+1
                    gap=0
                } else {
                    gap+=1
                    if gap>3 {break}
                }
            }
            guard end>=3,end<w-2 else {continue}
            if let last=bars.last,last[0]+last[1]==y,abs(last[2]-end)<=2 {
                bars[bars.count-1][1]+=1
            } else {bars.append([y,1,end])}
        }
    }
    var result:[String:Any]=["words":words,"bars":bars.filter{(2...8).contains($0[1])}]
    if let (name,box)=withExtendedLifetime(ctx,{transportGlyph(ctx.data!.assumingMemoryBound(to:UInt8.self),w,h)}) {
        result[name]=box
    }
    return result
}
if op=="ocr" || op=="regions" {
    let img=decode(data)
    let bands=op=="regions" && args.dropFirst().first=="bands"
    var words=bands ? [] : try recognize(img)
    let incremental=op=="regions"
    let previous=Array(args.dropFirst(bands ? 2 : 1))
    var regions=[[String:Any]]()
    // Hash overlapping full-width strips. A line belongs to the strip
    // containing its midpoint. The guard area is part of the cache key.
    if bands {
        let height=320, margin=64
        for y in stride(from:0,to:img.height,by:height) {
            let top=max(0,y-margin),bottom=min(img.height,y+height+margin)
            let area=CGRect(x:0,y:top,width:img.width,height:bottom-top)
            guard let crop=img.cropping(to:area) else {return ["invalid":true]}
            let ctx=render(crop,crop.width,crop.height)
            let bytes=Data(bytes:ctx.data!,count:ctx.bytesPerRow*ctx.height)
            let key=Data(SHA256.hash(data:bytes)).base64EncodedString()
            if regions.count<previous.count && previous[regions.count]==key {
                regions.append(["key":key])
                continue
            }
            let rows=try recognize(crop).compactMap { word -> [String:Any]? in
                guard var box=word["box"] as? [Int] else {return nil}
                if (top>0 && box[1]<2) || (bottom<img.height && box[1]+box[3]>crop.height-2) {return nil}
                box[1]+=top
                guard (y..<y+height).contains(box[1]+box[3]/2) else {return nil}
                return ["box":box,"text":word["text"]!]
            }
            regions.append(["key":key,"words":rows])
        }
    }
    if incremental || args.dropFirst().first=="detail" {
        // Overlapping toolbar crops keep small, low-contrast placeholders
        // legible without scaling the entire screenshot or saving an image.
        for x in stride(from:0,to:min(1600,img.width),by:288) {
            let area=CGRect(x:x,y:0,width:352,height:96)
            // Hash the complete crop, including overlap and the inner retry.
            // The detail cache follows the full-width strips in the reply.
            var key=""
            if incremental, let crop=img.cropping(to:area.intersection(CGRect(x:0,y:0,width:img.width,height:img.height))) {
                let ctx=render(crop,crop.width,crop.height)
                let bytes=Data(bytes:ctx.data!,count:ctx.bytesPerRow*ctx.height)
                key=Data(SHA256.hash(data:bytes)).base64EncodedString()
                if regions.count<previous.count && previous[regions.count]==key {
                    regions.append(["key":key])
                    continue
                }
            }
            var tile=try recognize(img,region:area)
            if tile.count<=1 {
                // A single OCR run can be a window decoration, or an icon
                // fused to a placeholder. Resample inside the toolbar tile.
                let inner=CGRect(x:x+64,y:0,width:256,height:80)
                tile+=try recognize(img,region:inner)
            }
            if incremental {regions.append(["key":key,"words":tile])}
            else {words+=tile}
        }
    }
    if incremental {return (["words":words,"regions":regions] as [String:Any])}
    return words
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
    return (["value":value])
}
guard op=="blink",let encoded=try JSONSerialization.jsonObject(with:data) as? [String],
      (4...8).contains(encoded.count) else {exit(2)}
// Identical JPEGs share one decoded bitmap. Keep the original time slots
// for the change/return test, phase hashes and the alternate-frame index.
var slots=[String:Int](),timeline=[Int](),positions=[UInt8](),images=[CGImage]()
for (i,jpeg) in encoded.enumerated() {
    let slot=slots[jpeg] ?? images.count
    if slot==images.count {
        slots[jpeg]=slot
        images.append(decode(Data(base64Encoded:jpeg) ?? Data()))
        positions.append(0)
    }
    timeline.append(slot)
    positions[slot] |= 1<<i
}
guard images.count>1 else {return [String:Any]()}
let w=images[0].width,h=images[0].height
let frames=images.map{render($0,w,h)}
let distinct=frames.map{$0.data!.assumingMemoryBound(to:UInt8.self)}
let pixels=timeline.map{distinct[$0]}
// Detect a thin vertical stroke that appears AND disappears in a short burst.
// Group by temporal pattern to exclude one-way changes and animations.
var mask=[UInt8](repeating:0,count:w*h)
for i in 0..<(w*h) {
    let j=i*4
    let first=pixels[0]
    var bits:UInt8=0
    for t in 1..<distinct.count {
        let next=distinct[t]
        let delta=abs(Int(first[j])-Int(next[j]))+abs(Int(first[j+1])-Int(next[j+1]))+abs(Int(first[j+2])-Int(next[j+2]))
        if delta>118 {bits |= positions[t]}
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
// Reject edges of changing icons and animations before testing uniqueness.
// A second isolated stroke anywhere on the surface remains ambiguous.
func isolated(_ c:[Int])->Bool {
    var outside=0
    for y in max(0,c[1]-4)..<min(h,c[1]+c[3]+4) {
        for x in max(0,c[0]-10)..<min(w,c[0]+c[2]+10) {
            if (x<c[0]-1 || x>c[0]+c[2]) && mask[y*w+x] != 0 {
                outside+=1
                if outside>=6 {return false}
            }
        }
    }
    return true
}
let isolatedStrokes=thin.lazy.filter(isolated).prefix(2)
guard let c=isolatedStrokes.first,isolatedStrokes.count==1 else {return [String:Any]()}
// Hash the two real phases of the caret, without masking any image region.
// Both phases must match again before input is allowed.
let ix=c[1]*w+c[0]
guard let changed=(1..<pixels.count).first(where:{mask[ix] & (1<<$0) != 0}) else {return [String:Any]()}
// Report a local, low-contrast strip only. Include the caret itself in
// the off phase, so a narrow glyph under it cannot be mistaken for space.
// An empty search field can contain rotating, muted recommendations.
// Require a complete magnifier immediately before a live toolbar caret,
// an empty gap, and no foreground ink to the right. This is evidence
// for local search only, never for writing in a generic editor.
func searchStart(_ px:UnsafeMutablePointer<UInt8>,_ w:Int,_ h:Int,_ c:[Int], end:Int? = nil)->Bool {
    let x=c[0],y=c[1],em=c[3]
    guard (14...44).contains(em),y+em<=h/5,x>=2*em,x+9*em<w,y>=em else {return false}
    func tone(_ u:Int,_ v:Int)->Int {
        let j=(v*w+u)*4
        return (Int(px[j])+Int(px[j+1])+Int(px[j+2]))/3
    }
    let base=tone(x-4,y+em/2)
    func ink(_ u:Int,_ v:Int)->Int {abs(tone(u,v)-base)}
    var peak=0
    for v in y..<(y+em) {
        for u in (x-2*em)..<(x-em/3) {peak=max(peak,ink(u,v))}
        for u in (x-em/4)..<(x-1) where ink(u,v)>32 {return false}
    }
    guard peak>52 else {return false}
    let right=(end ?? x)+c[2]+1
    guard right<x+8*em else {return false}
    for v in y..<(y+em) {
        for u in right..<(x+9*em) where ink(u,v)>min(140,peak+24) {return false}
    }
    for cy in (y+em/3)...(y+em/2) {
        for cx in (x-em)...(x-em*3/4) {
            for r in (em*3/10)...(em*2/5) {
                let ring=(0..<16).allSatisfy { i in
                    let a=Double(i)*Double.pi/8
                    func sample(_ radius:Int)->Int {
                        let dx=Int((Double(radius)*cos(a)).rounded())
                        let dy=Int((Double(radius)*sin(a)).rounded())
                        return ink(cx+dx,cy+dy)
                    }
                    return sample(r/2)<30 && max(sample(r-1),sample(r),sample(r+1))>peak*2/5
                }
                if ring && ink(cx+r,cy+r)>peak/2 && ink(cx-r,cy+r)<peak/3 {return true}
            }
        }
    }
    return false
}

func uniformStrip()->[Int]? {
    // A full em before the caret can include the border of an empty field.
    let left=c[0]-c[3]*2/3,right=c[0]+8*c[3],top=c[1],bottom=c[1]+c[3]
    guard left>=0,right<=w else {return nil}
    let base=(top*w+left)*4
    var uniform=false
    for (i,p) in pixels.enumerated(){
        var clear=true
        for y in top..<bottom {
            for x in left..<right {
                let j=(y*w+x)*4
                for channel in 0..<3 where abs(Int(p[j+channel])-Int(pixels[0][base+channel]))>20 {
                    if x<c[0]-1 || x>c[0]+c[2] {return nil}
                    clear=false
                }
            }
        }
        if clear && (i==0 || i==changed) {uniform=true}
    }
    return uniform ? [left,top,right-left,bottom-top] : nil
}
return withExtendedLifetime(frames) { () -> [String:Any] in
    let phases=[patch(pixels[0],w,h,c),patch(pixels[changed],w,h,c)].sorted()
    guard phases[0] != phases[1],phases.contains(patch(pixels[pixels.count-1],w,h,c)) else {return [String:Any]()}
    // When discarding noisy edges, require a stable neighbourhood in
    // every distinct frame. A third local state cannot support input.
    if thin.count>1 && !distinct.allSatisfy({phases.contains(patch($0,w,h,c))}) {return [String:Any]()}
    var result:[String:Any]=["box":c,"phases":phases,"alternate":changed]
    if args.dropFirst().first=="detail" {
        // Compare both phases at the old insertion point. Mere blinking
        // cannot establish that the field changed.
        let prior=args.dropFirst(2).compactMap{Int($0)}
        if prior.count==4,prior[0]>=0,prior[0]<w,prior[1]>=0,prior[1]<h,(10...72).contains(prior[3]){
            result["oldPhases"]=[patch(pixels[0],w,h,prior),patch(pixels[changed],w,h,prior)]
        }
        let lineHeight=c[3],left=c[0]-lineHeight*6
        let line=CGRect(x:left,y:c[1]-lineHeight/2,width:lineHeight*10,height:lineHeight*2)
        // Vision can miss isolated glyphs depending on the caret phase.
        // Observe the same line in both actual frames, without synthesizing pixels.
        var words=[[String:Any]]()
        for i in [0,changed] {
            words+=(try? recognize(images[timeline[i]],region:line)) ?? []
            let small=CGRect(x:c[0]-lineHeight*4/5,y:c[1]-lineHeight*3/5,width:lineHeight*2,height:lineHeight*2+1)
            words+=(try? recognize(images[timeline[i]],region:small)) ?? []
        }
        // The field's original start and the new insertion point define
        // a separate crop. Keep padding on both sides to reject clipped runs.
        if prior.count==4,abs(prior[1]-c[1])<=3,abs(prior[3]-lineHeight)<=3,
           prior[0]>=0,prior[0]<c[0],c[0]-prior[0]<=lineHeight*24 {
            let query=CGRect(x:prior[0]-lineHeight/2,y:c[1]-lineHeight/3,
                width:c[0]-prior[0]+lineHeight,height:lineHeight*5/3)
            for i in [0,changed] {
                words+=(try? recognize(images[timeline[i]],region:query)) ?? []
            }
        }
        result["line"]=words
        if searchStart(pixels[0],w,h,c) && searchStart(pixels[changed],w,h,c) {
            result["searchStart"]=true
        } else if prior.isEmpty && c[1]+lineHeight<=h/5 {
            // A prefilled search is never empty. Only report a lens next
            // to a complete run reaching the live end caret in both phases.
            var starts=Set<Int>()
            for word in words {
                guard let b=word["box"] as? [Int],abs(b[0]+b[2]-c[0])<=4,
                    abs(b[1]+b[3]/2-c[1]-lineHeight/2)<=4 else {continue}
                for x in (b[0]-2)...(b[0]+2) where x<c[0] && c[0]-x<=64 {
                    let start=[x,c[1],c[2],lineHeight]
                    if [0,changed].allSatisfy({searchStart(pixels[$0],w,h,start,end:c[0])}) {
                        starts.insert(x)
                    }
                }
            }
            if let a=starts.min(),let b=starts.max(),b-a<=4 {result["lensStart"]=(a+b)/2}
        }
        if words.isEmpty,let strip=uniformStrip(){result["uniformBox"]=strip}
    }
    return result
}
}
