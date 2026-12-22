import AppKit
import CryptoKit
import Security

// One-shot system integration. Never accepts a URL, path, shell command or
// window title. No AX, screen capture or event synthesis.
struct Request: Decodable {
    let query: String
    let operation: String
    let token: String?
}

struct Candidate: Encodable {
    let name, bundle, path, token: String
    let pid: Int32?
    let hidden, front: Bool
    let visibleWindow: Bool?
    let instance: String?
    let canRestore = true
}

func hash(_ bytes: Data) -> String {
    SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
}
func signedID(_ url: URL, _ identifier: String) -> String? {
    var code: SecStaticCode?
    var metadata: CFDictionary?
    let flags = SecCSFlags(rawValue:0)
    guard SecStaticCodeCreateWithPath(url as CFURL,flags,&code)==errSecSuccess, let code,
          SecStaticCodeCheckValidity(code,flags,nil)==errSecSuccess,
          SecCodeCopySigningInformation(code,SecCSFlags(rawValue:kSecCSSigningInformation),&metadata)==errSecSuccess,
          let values = metadata as? [String:Any],
          values[kSecCodeInfoIdentifier as String] as? String == identifier,
          let cdhash = values[kSecCodeInfoUnique as String] as? Data else { return nil }
    return hash(cdhash)
}
func normalize(_ name: String) -> String {
    name.precomposedStringWithCompatibilityMapping.lowercased()
}
struct Installed {
    let name, id: String
    let url: URL
}
// Bundle.object(forInfoDictionaryKey:) only returns the active localization.
// Search the application's own display names too, without executing its code.
func localizedMatch(_ bundle: Bundle, matches: (String) -> Bool) -> Bool {
    guard let resources = bundle.resourceURL else { return false }
    for locale in bundle.localizations where !locale.contains("/") {
        let file = resources.appendingPathComponent(locale + ".lproj/InfoPlist.strings")
        guard let info = try? file.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey,.isSymbolicLinkKey]),
              info.isRegularFile == true, info.isSymbolicLink == false, let size = info.fileSize, size <= 262144,
              let data = try? Data(contentsOf:file),
              let values = try? PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any]
        else { continue }
        for key in ["CFBundleDisplayName","CFBundleName"] {
            if let value = values[key] as? String, matches(value) { return true }
        }
    }
    return false
}
func applications(_ query: String, exact: Bool, processes: [NSRunningApplication]? = nil) -> [Installed] {
    let workspace = NSWorkspace.shared
    let manager = FileManager.default
    // A live window cannot belong to a non-running app. Match aliases
    // against the same process snapshot that supplies the signed instances.
    let running = processes ?? workspace.runningApplications.filter { $0.activationPolicy == .regular }
    var urls = Set(running.compactMap(\.bundleURL))
    if processes == nil {
        for path in ["/Applications","/System/Applications","/System/Applications/Utilities",
                     "/System/Library/CoreServices",manager.homeDirectoryForCurrentUser.path+"/Applications"] {
            let entries = try? manager.contentsOfDirectory(at:URL(fileURLWithPath:path),
                includingPropertiesForKeys:nil,options:[.skipsHiddenFiles])
            urls.formUnion(entries ?? [])
        }
        if query.contains(".") { urls.formUnion(workspace.urlsForApplications(withBundleIdentifier:query)) }
    }
    let needle = normalize(query)
    func matches(_ alias: String) -> Bool {
        exact ? normalize(alias) == needle : normalize(alias).contains(needle)
    }
    var seen = Set<String>()
    var result = [Installed]()
    for input in urls where input.pathExtension == "app" && input.isFileURL {
        let url = input.resolvingSymlinksInPath().standardizedFileURL
        guard seen.insert(url.path).inserted, let bundle = Bundle(url:url),
              let id = bundle.bundleIdentifier else { continue }
        let filename = url.deletingPathExtension().lastPathComponent
        let name = (bundle.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String) ??
            (bundle.object(forInfoDictionaryKey:"CFBundleName") as? String) ?? filename
        let aliases = [name,id,filename,manager.displayName(atPath:url.path).replacingOccurrences(of:".app",with:"")]
        if (!exact && query.isEmpty) || aliases.contains(where:matches) ||
           (!query.contains(".") && localizedMatch(bundle,matches:matches)) {
            result.append(Installed(name:name,id:id,url:url))
        }
    }
    return result.sorted { $0.name < $1.name }
}
// An active process may have closed or minimized its last window. Use
// geometry only, never titles. An unavailable window list is not evidence.
func visibleWindow(_ pid: Int32) -> Bool? {
    guard let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]]
    else {return nil}
    return list.contains { r in
        guard r[kCGWindowOwnerPID as String] as? Int32==pid, r[kCGWindowLayer as String] as? Int==0,
              let bounds=r[kCGWindowBounds as String] as? NSDictionary,
              let rect=CGRect(dictionaryRepresentation:bounds) else {return false}
        return rect.width>1 && rect.height>1 && (r[kCGWindowAlpha as String] as? Double ?? 0)>0
    }
}
func instanceTime(_ pid:Int32) -> String? {
    var info=proc_bsdinfo()
    let size=Int32(MemoryLayout<proc_bsdinfo>.stride)
    guard proc_pidinfo(pid,PROC_PIDTBSDINFO,0,&info,size)==size,info.pbi_start_tvsec>0 else{return nil}
    return String(info.pbi_start_tvsec)+"."+String(info.pbi_start_tvusec)
}
func discover(_ query: String, live: Bool = false) -> [Candidate] {
    let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    var result = [Candidate]()
    for app in applications(query,exact:true,processes:live ? running : nil) {
        let (url,id,name) = (app.url,app.id,app.name)
        guard let signature = signedID(url,id) else { continue }
        let instances = running.filter {
            $0.bundleIdentifier==id && $0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL.path==url.path
        }
        func record(_ process: NSRunningApplication?) {
            let pid = process?.processIdentifier
            let stamp = pid.flatMap(instanceTime) ?? process?.launchDate.map{String($0.timeIntervalSince1970)} ?? ""
            let key = [id,url.path,signature,String(pid ?? 0),String(stamp)].joined(separator:"\u{0}")
            result.append(Candidate(name:name,bundle:id,path:url.path,token:hash(Data(key.utf8)),pid:pid,
                hidden:process?.isHidden ?? false,front:process?.isActive ?? false,visibleWindow:live ? nil : pid.flatMap(visibleWindow),
                instance:!stamp.isEmpty ? hash(Data(key.utf8)) : nil))
        }
        if instances.isEmpty { record(nil) }
        else { for process in instances { record(process) } }
    }
    return result.sorted { $0.token < $1.token }
}
func emit<T: Encodable>(_ x: T) {
    guard let bytes = try? JSONEncoder().encode(x) else { exit(2) }
    FileHandle.standardOutput.write(bytes)
}
func run(_ req: Request) {
    let listAll = req.operation == "catalog" && req.query.isEmpty
    guard listAll || req.query.range(of:#"^[\p{L}\p{N} ._-]{1,80}$"#,options:.regularExpression) != nil,
          ![".",".."].contains(req.query) else { exit(2) }
    if req.operation == "catalog" {
        emit(applications(req.query,exact:false).prefix(500).map { [$0.name,$0.id] })
        return
    }
    if req.operation == "running" {
        emit(discover(req.query,live:true).filter { $0.pid != nil })
        return
    }
    let candidates = discover(req.query)
    if req.operation == "find" { emit(candidates);return }
    guard candidates.count == 1, let chosen=candidates.first, chosen.token==req.token else { exit(3) }
    switch req.operation {
    case "launch","reopen","restore":
        // Opening a running, windowless background app in one Workspace
        // request avoids an activation that macOS can immediately undo.
        let restore=req.operation=="restore"
        let reopen=req.operation=="reopen" || restore
        if reopen {
            guard let pid=chosen.pid, chosen.front != restore, !chosen.hidden, chosen.visibleWindow==false,
                  NSRunningApplication.runningApplications(withBundleIdentifier:chosen.bundle).count==1 else {exit(3)}
            guard visibleWindow(pid)==false else {emit(["accepted":false]);return}
        } else {
            guard chosen.pid==nil, NSRunningApplication.runningApplications(withBundleIdentifier:chosen.bundle).isEmpty
            else {exit(3)}
        }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = reopen
        config.createsNewApplicationInstance = false
        config.addsToRecentItems = false
        config.promptsUserIfNeeded = false
        var finished=false
        NSWorkspace.shared.openApplication(at:URL(fileURLWithPath:chosen.path),configuration:config) { app,error in
            guard error==nil,app?.bundleIdentifier==chosen.bundle,
                  !reopen || app?.processIdentifier==chosen.pid else { exit(4) }
            finished=true
        }
        let limit=ProcessInfo.processInfo.systemUptime+8
        while !finished && ProcessInfo.processInfo.systemUptime<limit {
            RunLoop.main.run(until:Date(timeIntervalSinceNow:0.025))
        }
        guard finished else { exit(4) }
        if let pid=chosen.pid, reopen {
            let until=ProcessInfo.processInfo.systemUptime+1.8
            while visibleWindow(pid)==false && ProcessInfo.processInfo.systemUptime<until {
                RunLoop.main.run(until:Date(timeIntervalSinceNow:0.08))
            }
        }
    case "show","activate":
        guard let pid=chosen.pid, let process=NSRunningApplication(processIdentifier:pid),
              !process.isTerminated, process.bundleIdentifier==chosen.bundle else { exit(3) }
        if req.operation=="show" {
            guard chosen.hidden else { exit(4) }
            _ = process.unhide()
        } else {
            guard !chosen.hidden, !chosen.front else { exit(4) }
            _ = process.activate(options:[])
        }
        // macOS can change visibility asynchronously, even when the method
        // returns false. Observe the same process without sending another event.
        let deadline = ProcessInfo.processInfo.systemUptime+2
        while !process.isTerminated && ProcessInfo.processInfo.systemUptime<deadline {
            if !process.isHidden && (req.operation=="show" || process.isActive) { break }
            RunLoop.main.run(until:Date(timeIntervalSinceNow:0.04))
        }
        guard !process.isTerminated, !process.isHidden, req.operation=="show" || process.isActive else {
            exit(4)
        }
    default: exit(2)
    }
    emit(["accepted":true])
}

guard let line=readLine(), line.utf8.count<=768,
      let request=try? JSONDecoder().decode(Request.self,from:Data(line.utf8)) else { exit(2) }
run(request)
