import AppKit
import ScreenCaptureKit
import Vision

// Optional local diagnostic only. It never captures a display, creates a file,
// requests TCC permission or returns recognized text to the host.
struct VisionRequest: Decodable {
    let pid: Int32
    let windowID: UInt32
    let bundleID: String
    let ocr: Bool
}
struct VisionResult: Encodable {
    let pid: Int32
    let windowID: UInt32
    let width,height: Int
    let scale: CGFloat
    let capturedAt: Double
    let markers: [CGRect]
}
enum VisionFailure: Error {case changed,denied,invalid}
@main @MainActor
struct WindowVision {
    static func selected(_ r: VisionRequest) async throws -> SCWindow {
        let content=try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true)
        let matches=content.windows.filter {
            $0.windowID==r.windowID && $0.owningApplication?.processID==r.pid &&
            $0.owningApplication?.bundleIdentifier==r.bundleID && $0.isOnScreen && $0.windowLayer==0
        }
        guard matches.count==1,let w=matches.first,!w.frame.isEmpty else {throw VisionFailure.changed}
        return w
    }

    static func capture(_ r: VisionRequest) async throws -> VisionResult {
        guard r.pid>0,r.windowID>0,CGPreflightScreenCaptureAccess(),
              let process=NSRunningApplication(processIdentifier:r.pid),
              let name=process.localizedName,process.bundleIdentifier==r.bundleID else {throw VisionFailure.denied}
        let app=NSApplication.shared
        app.setActivationPolicy(.accessory)
        let prompt=NSAlert()
        prompt.messageText="仅在本机观察一次选定窗口？"
        prompt.informativeText=name+" · PID "+String(r.pid)+" · 窗口 "+String(r.windowID) +
            (r.ocr ? "\n读取单窗图像，在设备上识别文字并返回区域。":"\n只显示单窗图像，不执行文字识别。")
        prompt.addButton(withTitle:"取消")
        prompt.addButton(withTitle:"本次允许")
        guard prompt.runModal() == .alertSecondButtonReturn else {throw VisionFailure.denied}
        let window=try await selected(r)
        let filter=SCContentFilter(desktopIndependentWindow:window)
        let config=SCStreamConfiguration()
        let scale=CGFloat(filter.pointPixelScale)
        guard scale>0,scale<=4,window.frame.width*scale<10000,window.frame.height*scale<10000 else {throw VisionFailure.invalid}
        config.width=Int((window.frame.width*scale).rounded())
        config.height=Int((window.frame.height*scale).rounded())
        config.ignoreShadowsSingleWindow=true
        config.showsCursor=false
        config.includeChildWindows=false
        guard !process.isTerminated else {throw VisionFailure.changed}
        let image=try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
        let stamp=ProcessInfo.processInfo.systemUptime
        let after=try await selected(r)
        guard !process.isTerminated,after.frame==window.frame,image.width==config.width,image.height==config.height,
              SCContentFilter(desktopIndependentWindow:after).pointPixelScale==filter.pointPixelScale
        else {throw VisionFailure.changed}
        var boxes=[CGRect]()
        if r.ocr {
            let query=VNRecognizeTextRequest()
            query.recognitionLevel = .accurate
            query.usesLanguageCorrection=false
            try VNImageRequestHandler(cgImage:image).perform([query])
            for observation in (query.results ?? []).prefix(100) {
                let rect=observation.boundingBox
                boxes.append(CGRect(x:rect.minX*CGFloat(image.width),y:(1-rect.maxY)*CGFloat(image.height),
                    width:rect.width*CGFloat(image.width),height:rect.height*CGFloat(image.height)))
            }
        }
        let preview=NSAlert()
        preview.messageText="本机预览 · 识别区域 "+String(boxes.count)
        preview.informativeText="图像只在本窗口显示。关闭后不会发送图像或识别文字。"
        let ratio=min(560/CGFloat(image.width),320/CGFloat(image.height),1)
        let view=NSImageView(frame:NSRect(x:0,y:0,width:CGFloat(image.width)*ratio,height:CGFloat(image.height)*ratio))
        view.image=NSImage(cgImage:image,size:view.frame.size)
        view.wantsLayer=true
        for rect in boxes {
            let layer=CALayer()
            layer.frame=CGRect(x:rect.minX*ratio,y:(CGFloat(image.height)-rect.maxY)*ratio,
                               width:rect.width*ratio,height:rect.height*ratio)
            layer.borderColor=NSColor.systemOrange.cgColor
            layer.borderWidth=1
            view.layer?.addSublayer(layer)
        }
        preview.accessoryView=view
        preview.runModal()
        return VisionResult(pid:r.pid,windowID:r.windowID,width:image.width,height:image.height,
                            scale:scale,capturedAt:stamp,markers:boxes)
    }
    static func main() async {
        guard CommandLine.arguments.dropFirst()==["local-preview"],let line=readLine(),line.utf8.count<=1024,
              let request=try? JSONDecoder().decode(VisionRequest.self,from:Data(line.utf8)) else {exit(2)}
        do {
            let result=try await capture(request)
            FileHandle.standardOutput.write(try JSONEncoder().encode(result))
        } catch {exit(3)}
    }
}
