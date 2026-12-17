import AppKit
import AVFoundation
import Speech

// Separate opt-in application. No server recognition, no audio files, no AX.
final class VoicePanel: NSObject, NSWindowDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:480,height:235),
        styleMask:[.titled,.closable],backing:.buffered,defer:false)
    let message=NSTextField(wrappingLabelWithString:"仅在本机转写。点允许后才请求麦克风和语音识别权限。")
    let transcript=NSTextField()
    let permit=NSButton()
    let record=NSButton()
    let accept=NSButton()
    let cancel=NSButton()
    let audio=AVAudioEngine()
    let recognizer=SFSpeechRecognizer(locale:Locale(identifier:"zh-CN"))
    var recognition:SFSpeechRecognitionTask?
    var request:SFSpeechAudioBufferRecognitionRequest?
    var recording=false
    var generation=0
    var finished=false
    func show() {
        window.delegate=self
        window.title="Pi Skydive · 本地语音草稿"
        window.isReleasedWhenClosed=false
        window.center()
        message.frame=NSRect(x:18,y:172,width:444,height:50)
        transcript.frame=NSRect(x:18,y:109,width:444,height:58)
        transcript.isEditable=false
        transcript.placeholderString="核对转写后只会填入 Pi 输入框，仍需手动发送。"
        permit.frame=NSRect(x:12,y:56,width:219,height:36)
        record.frame=NSRect(x:235,y:56,width:233,height:36)
        accept.frame=NSRect(x:12,y:12,width:219,height:36)
        cancel.frame=NSRect(x:235,y:12,width:233,height:36)
        permit.title="允许本机语音识别"
        record.title="按住说话"
        accept.title="仅插入草稿"
        cancel.title="取消"
        permit.action=#selector(authorize)
        record.action=#selector(hold)
        record.sendAction(on:[.leftMouseDown,.leftMouseUp])
        accept.action=#selector(confirm)
        cancel.action=#selector(stop)
        record.isEnabled=false
        accept.isEnabled=false
        for b in [permit,record,accept,cancel] { b.target=self;b.bezelStyle = .rounded }
        for v in [message,transcript,permit,record,accept,cancel] as [NSView] {window.contentView?.addSubview(v)}
        _ = NSEvent.addLocalMonitorForEvents(matching:.leftMouseUp) { event in
            self.endAudio()
            return event
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        FileHandle.standardInput.readabilityHandler={ handle in
            _=handle.availableData
            handle.readabilityHandler=nil
            DispatchQueue.main.async {self.stop()}
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+90) {self.stop()}
    }
    @objc func authorize() {
        guard !finished,let recognizer,recognizer.supportsOnDeviceRecognition else {
            message.stringValue="本机暂不支持离线中文转写。";return
        }
        permit.isEnabled=false
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                guard !self.finished,status == .authorized else {
                    self.message.stringValue="没有语音识别权限，未录音。";return
                }
                AVCaptureDevice.requestAccess(for:.audio) { allowed in
                    DispatchQueue.main.async {
                        self.record.isEnabled=allowed && !self.finished
                        self.message.stringValue=allowed ? "按住说话，松开结束。最长 20 秒。":"没有麦克风权限，未录音。"
                    }
                }
            }
        }
    }
    @objc func hold() {
        if NSApp.currentEvent?.type == .leftMouseUp { endAudio();return }
        guard NSApp.currentEvent?.type == .leftMouseDown,!recording,!finished,
              let recognizer,recognizer.isAvailable,recognizer.supportsOnDeviceRecognition else {return}
        generation+=1
        let turn=generation
        recognition?.cancel()
        accept.isEnabled=false
        transcript.isEditable=false
        transcript.stringValue=""
        let req=SFSpeechAudioBufferRecognitionRequest()
        req.requiresOnDeviceRecognition=true
        req.shouldReportPartialResults=true
        let input=audio.inputNode
        let format=input.outputFormat(forBus:0)
        guard format.sampleRate>0,format.channelCount>0 else {message.stringValue="没有可用麦克风。";return}
        request=req
        do {
            try input.installAudioTap(onBus:0,bufferSize:1024,format:format) {buffer,_ in req.append(AVAudioPCMBuffer(copying:buffer))}
        } catch { message.stringValue="无法读取音频。";return }
        recording=true
        do {try audio.start()} catch { endAudio();message.stringValue="录音未启动。";return }
        message.stringValue="正在本机录音，松开即停止。"
        recognition=recognizer.recognitionTask(with:req) {result,error in
            DispatchQueue.main.async {
                guard self.generation==turn,!self.finished else {return}
                if error != nil {
                    self.endAudio();self.accept.isEnabled=false
                    self.message.stringValue="转写未完成，请重新录音或取消。";return
                }
                guard let result else {return}
                self.transcript.stringValue=result.bestTranscription.formattedString
                if result.isFinal {
                    self.endAudio()
                    self.message.stringValue="核对文字及目标应用。只插入草稿，尚未提交。"
                    self.transcript.isEditable=true
                    self.accept.isEnabled=true
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+20) {if self.generation==turn {self.endAudio()}}
    }
    func endAudio() {
        guard recording else {return}
        recording=false
        audio.stop()
        audio.inputNode.removeTap(onBus:0)
        request?.endAudio()
        message.stringValue="录音已停止，等待本机转写。"
    }
    func windowWillClose(_ notification: Notification) {stop()}
    func windowDidResignKey(_ notification: Notification) {endAudio()}
    @objc func confirm() {
        let text=transcript.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !finished,accept.isEnabled,!recording,!text.isEmpty,text.utf8.count<=1024,
              !text.contains(where:{$0.isNewline}),let bytes=try? JSONEncoder().encode(["text":text]) else {return}
        FileHandle.standardOutput.write(bytes)
        stop()
    }
    @objc func stop() {
        if finished{return}
        finished=true;generation+=1
        endAudio();recognition?.cancel();transcript.stringValue=""
        NSApp.terminate(nil)
    }
}
guard CommandLine.arguments.dropFirst()==["draft"] else {exit(2)}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let voice=VoicePanel()
voice.show()
app.run()
