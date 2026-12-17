import AppKit

// A static popup owned by the test process. No mouse, keyboard or clipboard
// events are needed to exercise OCR from both access modes.
let app=NSApplication.shared
app.setActivationPolicy(.regular)
let win=NSWindow(contentRect:NSRect(x:0,y:0,width:480,height:315),styleMask:[.titled],backing:.buffered,defer:false)
win.title="SkydiveScope "+CommandLine.arguments[1]
let form=VisualForm(frame:win.contentView!.bounds)
win.contentView=form
// The diagnostic window and its owned popup stay together during Space
// transitions. Do not re-activate on loss of focus.
win.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
if let screen=NSScreen.main {
    let bounds=screen.visibleFrame
    win.setFrameOrigin(NSPoint(x:bounds.maxX-495,y:bounds.minY+18))
}else{win.center()}
win.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps:true)
form.start()
form.showResults()
form.panel?.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
DispatchQueue.global().async{
    while readLine() != nil {}
    DispatchQueue.main.async{app.terminate(nil)}
}
app.run()
