import AppKit

// The launcher accepts only synthetic data in its own trial directory.
let configs = [
    "text":("/System/Applications/TextEdit.app","com.apple.TextEdit",["观察.txt","交接单.txt","订单A.csv","订单B.csv"]),
    "grid":("/Applications/Microsoft Excel.app","com.microsoft.Excel",["统计.xlsx"])
]
guard CommandLine.arguments.count>=3,let (app,bundle,names)=configs[CommandLine.arguments[1]] else {exit(2)}
let manager=FileManager.default
let cwd=URL(fileURLWithPath:manager.currentDirectoryPath).resolvingSymlinksInPath()
guard cwd.lastPathComponent.hasPrefix("sky-p6-") else { exit(3) }
let urls=CommandLine.arguments.dropFirst(2).map{URL(fileURLWithPath:$0).resolvingSymlinksInPath()}
for url in urls {
    let parent=url.deletingLastPathComponent()
    guard parent.lastPathComponent.hasPrefix("skydive-lab-"),names.contains(url.lastPathComponent),
          parent.deletingLastPathComponent().path==cwd.path else { exit(4) }
}
let before=NSRunningApplication.runningApplications(withBundleIdentifier:bundle)
let conf=NSWorkspace.OpenConfiguration()
conf.createsNewApplicationInstance=true
conf.addsToRecentItems=false
conf.activates=true
conf.arguments=["-ApplePersistenceIgnoreState","YES"]
NSWorkspace.shared.open(urls,withApplicationAt:URL(fileURLWithPath:app),configuration:conf) { proc,err in
    guard let proc,err==nil,proc.bundleIdentifier==bundle,
          !before.contains(where:{$0.processIdentifier==proc.processIdentifier}) else {exit(5)}
    print(proc.processIdentifier)
    exit(0)
}
RunLoop.main.run(until:Date(timeIntervalSinceNow:15))
exit(6)
