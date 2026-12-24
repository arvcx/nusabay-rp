import ExpoModulesCore
import UIKit
import Darwin
import Foundation
import ObjectiveC

private typealias EngineMainFn = @convention(c) (Int32, UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32
private typealias StartGameFn = @convention(c) () -> Void
private typealias CompatCallFn = @convention(c) (UInt, UInt, UInt) -> UInt

private struct CompatCall {
  let offset: UInt
  let arg0: UInt
  let arg1: UInt
  let arg2: UInt
}

private final class NusaNoticeTapShim: NSObject {
  private let action: () -> Void

  init(_ action: @escaping () -> Void) {
    self.action = action
  }

  @objc func fire() {
    action()
  }
}

private struct RoleplayAccount {
  let discord: String
  let name: String
  let first: String
  let last: String
  let roleplayName: String
  let player: String
  let token: String
  let lease: String
  let sessionCode: String
  /// Server-owned spawn identity. The client only ever sends this *name*; the
  /// server resolved it against its own SPAWN_POINTS table. Native never trusts
  /// client-supplied coordinates.
  let spawn: String
  /// Coordinates the server resolved for `spawn`, used as a fallback when the
  /// native arrival-identity path is unavailable.
  let spawnPoint: (x: Float, y: Float, z: Float, h: Float)

  static let defaultSessionCode = "NVSABAYRP001"

  static let fallback = RoleplayAccount(
    discord: "nusabay-local",
    name: "Warga",
    first: "Warga",
    last: "NusaBay",
    roleplayName: "Warga",
    player: "",
    token: "",
    lease: "",
    sessionCode: defaultSessionCode,
    spawn: "legion",
    spawnPoint: (215.9, -810.1, 30.7, 0.0)
  )
}

public final class NusaEngineModule: Module {
  private static var engineHandle: UnsafeMutableRawPointer?
  private static var compatBase: UInt = 0
  private static var engineBase: UInt = 0
  private static var prepared = false
  private static var started = false
  private static var launching = false
  private static var engineMainStarted = false
  private static var engineThreadReady = false
  private static var engineMainExited = false
  private static var pendingPreStart: [CompatCall] = []
  private static var pendingPostStart: [CompatCall] = []
  private static var pendingAccount: RoleplayAccount = .fallback
  private static var rpRootPtr: UnsafeMutablePointer<CChar>?
  private static var serverTarget = ""
  private static let stateLock = NSLock()

  private static let defaultLogEndpoint = "https://nusabayrp.growtopia.loc.cc/log/v1"
  private static let logConfigLock = NSLock()
  private static var logEndpoint = defaultLogEndpoint
  private static let logQueue = DispatchQueue(label: "nusabay.engine.log")
  private struct ServerNotice {
    let title: String
    let text: String
    let kind: String
    let duration: Double
  }
  private static var noticeQueue: [ServerNotice] = []
  private static var noticeVisible = false
  private static var noticeLastText = ""
  private static var noticeLastAt: TimeInterval = 0
  private static var noticeDismissWork: DispatchWorkItem?
  private static var noticeTapShim: NusaNoticeTapShim?
  private static var noticeCard: UIView?

  public func definition() -> ModuleDefinition {
    Name("NusaEngine")

    Function("isAvailable") {
      return Bundle.main.path(forResource: "GTA5Engine", ofType: "dylib") != nil ||
        FileManager.default.fileExists(atPath: (Bundle.main.privateFrameworksPath ?? "") + "/GTA5Engine.dylib")
    }

    Function("isPrepared") {
      return NusaEngineModule.withState { NusaEngineModule.prepared }
    }

    Function("isStarted") {
      return NusaEngineModule.withState { NusaEngineModule.started }
    }

    AsyncFunction("launch") { (payload: String, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        NusaEngineModule.handleLaunch(payload: payload, promise: promise)
      }
    }

    // Generic bridge into libgtacompat. The target must accept up to three
    // integer/pointer arguments (AArch64 x0-x2) and return an integer/pointer (x0).
    // Trailing args default to 0; onMain defaults to false.
    AsyncFunction("callCompat") { (offset: UInt, arg0: UInt?, arg1: UInt?, arg2: UInt?, onMain: Bool?) -> UInt in
      return try NusaEngineModule.callCompat(
        offset: offset,
        arg0: arg0 ?? 0,
        arg1: arg1 ?? 0,
        arg2: arg2 ?? 0,
        onMain: onMain ?? false
      )
    }

    Function("writeConfig") { (ini: String, xml: String) -> Bool in
      return NusaEngineModule.writeConfig(ini: ini, xml: xml)
    }

    // Hidden resource/UI/mod paths. Anything under Application Support is not
    // exposed in the Files app, so users cannot edit the protected designs.
    Function("getPaths") { () -> [String: String] in
      return NusaEngineModule.hiddenPaths()
    }

    // Engine/ScriptHook -> RN queue. Only native code should write here, so
    // drainEvents never echoes server-originated UI events back to the server.
    AsyncFunction("sendEvent") { (name: String, payload: String) in
      NusaEngineModule.recordGameEvent(name: name, payload: payload)
    }

    // Server -> native audit trail. This is deliberately a different queue:
    // server events already arrive through libgtacompat /presence, and reusing
    // the engine queue here created a server -> RN -> server echo loop.
    AsyncFunction("pushServerEvent") { (name: String, payload: String) in
      NusaEngineModule.recordServerEvent(name: name, payload: payload)
    }

    // Engine/ScriptHook -> RN events queued in UserDefaults so JS can forward
    // position/fuel/voice actions to the authoritative server without loss.
    AsyncFunction("drainEvents") { () -> [[String: Any]] in
      return NusaEngineModule.drainGameEvents()
    }

    // Real-time voice transport (AVAudioEngine <-> UDP relay). The server
    // decides who hears proximity/radio frames; native only encodes/plays.
    AsyncFunction("voiceStart") { (configJSON: String, promise: Promise) in
      NusaVoiceTransport.shared.start(configJSON: configJSON) { result in
        promise.resolve(result)
      }
    }

    Function("voiceStop") {
      NusaVoiceTransport.shared.stop()
    }

    Function("voiceSetTx") { (prox: Bool, radio: Bool) in
      NusaVoiceTransport.shared.setTx(prox: prox, radio: radio)
    }

    Function("voiceStatus") { () -> [String: Any] in
      return NusaVoiceTransport.shared.status()
    }

    // Native UIKit spawn picker (libgtacompat `0x71264` / `0x71dc0`). Opens the
    // engine's own 2x2 picker, waits for the player to choose, and resolves with
    // the raw SpawnChoice enum. JS maps that enum to a server spawn name using
    // the `spawnPickerMap` the server sends, so the order is changeable without a
    // rebuild. Resolves `{ok:false, cancelled:true}` when the timeout elapses.
    AsyncFunction("openSpawnPicker") { (timeoutMs: Double?, promise: Promise) in
      let timeout = max(1.0, min(120.0, (timeoutMs ?? 45_000) / 1000.0))
      NusaEngineModule.runSpawnPicker(timeout: timeout, promise: promise)
    }
  }

  // MARK: - State helpers

  private static func withState<T>(_ body: () -> T) -> T {
    stateLock.lock()
    defer { stateLock.unlock() }
    return body()
  }

  private static func hex(_ value: UInt) -> String {
    return "0x" + String(value, radix: 16)
  }

  private static func onMainSync<T>(_ body: () throws -> T) rethrows -> T {
    if Thread.isMainThread {
      return try body()
    }
    return try DispatchQueue.main.sync {
      return try body()
    }
  }

  // MARK: - Launch flow

  private static func handleLaunch(payload: String, promise: Promise) {
    updateLogEndpoint(from: payload)
    let requestedHooks = parseCompatHooks(from: payload)
    let account = parseRoleplayAccount(from: payload)
    let target = parseServerTarget(from: payload)
    withState { serverTarget = target }
    // Global UI theme: colours, web-view CSS/JS and HTML overrides, all served by
    // the server so the look can change without a new IPA.
    NusaUITheme.apply(parseTheme(from: payload)) { line in
      NusaEngineModule.nlog(line)
    }
    nlog("launch serverTarget=\(target)")
    nlog("launch requested pre=\(requestedHooks.pre.count) post=\(requestedHooks.post.count) roleplay=\(!account.discord.isEmpty)")

    let claim: String? = withState {
      if started {
        return "started"
      }
      if launching {
        return "busy"
      }
      launching = true
      return nil
    }
    if claim == "started" {
      nlog("launch ignored: engine already started")
      promise.resolve("{\"ok\":true,\"detail\":\"engine already started\"}")
      return
    }
    if claim == "busy" {
      let result = errorJSON(NSError(domain: "NusaEngine", code: 8, userInfo: [NSLocalizedDescriptionKey: "Engine sedang dijalankan"]))
      nlog("launch ignored: \(result)")
      promise.resolve(result)
      return
    }

    do {
      withState {
        pendingPreStart = requestedHooks.pre
        pendingPostStart = requestedHooks.post
        pendingAccount = account
      }
      prepareRoleplayLayout()
      let bases = try prepareEngineDylib()
      let state = withState {
        (mainStarted: engineMainStarted, ready: engineThreadReady, exited: engineMainExited)
      }
      if state.exited {
        throw NSError(domain: "NusaEngine", code: 9, userInfo: [NSLocalizedDescriptionKey: "Engine main sudah berhenti"])
      }
      if state.mainStarted && state.ready {
        DispatchQueue.main.async {
          NusaEngineModule.finishLaunchOnMain(promise: promise)
        }
        return
      }
      if !state.mainStarted {
        withState { engineMainStarted = true }
        // IMPORTANT: dlopen (C++ global constructors) and GTA5 main() must run on
        // the SAME thread. main() reads rage TLS allocator pointers (set by the
        // constructor) and passes them to the engine thread. A different thread
        // would see null TLS and crash in sysThreadRegistry::RegisterThread.
        Thread.detachNewThread {
          NusaEngineModule.waitForEngineReady(compatBase: bases.compatBase, promise: promise)
        }
        nlog("engine main entering on loader thread")
        let mainPtr = bases.engineBase + 0x453c
        let engineMain = unsafeBitCast(mainPtr, to: EngineMainFn.self)
        _ = engineMain(CommandLine.argc, CommandLine.unsafeArgv)
        withState { engineMainExited = true }
        nlog("engine main returned")
      } else {
        // A previous launch timed out while waiting for engine readiness.
        // engine main is still alive, so only wait for readiness again.
        nlog("engine main already running; waiting for readiness again")
        Thread.detachNewThread {
          NusaEngineModule.waitForEngineReady(compatBase: bases.compatBase, promise: promise)
        }
      }
    } catch {
      let result = errorJSON(error)
      nlog("launch error: \(result)")
      withState { launching = false }
      promise.resolve(result)
    }
  }

  private static func waitForEngineReady(compatBase: UInt, promise: Promise) {
    let handlePtr = UnsafeMutableRawPointer(bitPattern: compatBase + 0x44ef30)!.assumingMemoryBound(to: UInt.self)
    let callbackPtr = UnsafeMutableRawPointer(bitPattern: compatBase + 0x44eb80)!.assumingMemoryBound(to: UInt.self)
    let deadline = Date().addingTimeInterval(5.0)
    while Date() < deadline {
      let handle = handlePtr.pointee
      let callback = callbackPtr.pointee
      if handle != 0 && callback != 0 {
        withState { engineThreadReady = true }
        nlog("engine thread ready handle=\(hex(handle)) cb=\(hex(callback))")
        DispatchQueue.main.async {
          NusaEngineModule.finishLaunchOnMain(promise: promise)
        }
        return
      }
      let exited = withState { engineMainExited }
      if exited {
        let result = errorJSON(NSError(domain: "NusaEngine", code: 9, userInfo: [NSLocalizedDescriptionKey: "Engine main berhenti sebelum siap"]))
        nlog("launch error: \(result)")
        withState { launching = false }
        promise.resolve(result)
        return
      }
      usleep(2000)
    }
    let result = errorJSON(NSError(domain: "NusaEngine", code: 6, userInfo: [NSLocalizedDescriptionKey: "Engine thread gagal dibuat"]))
    nlog("launch error: \(result)")
    withState { launching = false }
    promise.resolve(result)
  }

  private static func finishLaunchOnMain(promise: Promise) {
    let result = startEngineUI()
    withState { launching = false }
    nlog("launch resolved: \(result)")
    promise.resolve(result)
  }

  // MARK: - Generic libgtacompat calls

  private static func callCompat(offset: UInt, arg0: UInt, arg1: UInt, arg2: UInt, onMain: Bool) throws -> UInt {
    let base = withState { compatBase }
    guard base != 0 else {
      throw NSError(domain: "NusaEngine", code: 10, userInfo: [NSLocalizedDescriptionKey: "Engine belum siap (compatBase=0)"])
    }
    let (address, overflow) = base.addingReportingOverflow(offset)
    guard !overflow, address != 0 else {
      throw NSError(domain: "NusaEngine", code: 11, userInfo: [NSLocalizedDescriptionKey: "Offset compat tidak valid: \(hex(offset))"])
    }
    nlog("callCompat offset=\(hex(offset)) args=[\(hex(arg0)), \(hex(arg1)), \(hex(arg2))] onMain=\(onMain)")
    let invoke: () throws -> UInt = {
      let fn = unsafeBitCast(address, to: CompatCallFn.self)
      return fn(arg0, arg1, arg2)
    }
    let result: UInt
    if onMain {
      result = try onMainSync(invoke)
    } else {
      result = try invoke()
    }
    nlog("callCompat offset=\(hex(offset)) result=\(hex(result))")
    return result
  }

  private static func runCompatHooks(_ calls: [CompatCall], phase: String) {
    guard !calls.isEmpty else { return }
    nlog("compat \(phase): \(calls.count) call(s)")
    for (index, call) in calls.enumerated() {
      do {
        let result = try callCompat(offset: call.offset, arg0: call.arg0, arg1: call.arg1, arg2: call.arg2, onMain: true)
        nlog("compat \(phase)[\(index)] ok offset=\(hex(call.offset)) result=\(hex(result))")
      } catch {
        nlog("compat \(phase)[\(index)] error offset=\(hex(call.offset)): \((error as NSError).localizedDescription)")
      }
    }
  }

  private static func parseCompatHooks(from payload: String) -> (pre: [CompatCall], post: [CompatCall]) {
    guard let data = payload.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return ([], [])
    }
    return (
      parseCompatCalls(object["compatPreStart"]),
      parseCompatCalls(object["compatPostStart"])
    )
  }

  private static func parseServerTarget(from payload: String) -> String {
    guard let data = payload.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return ""
    }
    let rp = object["roleplay"] as? [String: Any]
    let explicit = (rp?["serverTarget"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !explicit.isEmpty { return explicit }
    let resourceHost = (object["resourceHost"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let host = (object["serverHost"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let base = resourceHost.isEmpty ? host : resourceHost
    if base.isEmpty { return "" }
    if base.contains(":") { return base }
    return base + ":49625"
  }

  private static func parseTheme(from payload: String) -> Any? {
    guard let data = payload.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return nil
    }
    return object["theme"]
  }

  private static func parseRoleplayAccount(from payload: String) -> RoleplayAccount {    guard let data = payload.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let rp = object["roleplay"] as? [String: Any] else {
      return .fallback
    }
    let str: (String) -> String = { key in
      (rp[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
    let discord = str("discord")
    let name = str("name")
    let effectiveName = name.isEmpty ? "Warga" : name
    let first = str("first").isEmpty ? effectiveName : str("first")
    let last = str("last").isEmpty ? "NusaBay" : str("last")
    let rpName = str("roleplayName").isEmpty ? effectiveName : str("roleplayName")
    let player = str("player")
    let token = str("token")
    let lease = str("lease")
    let sessionCode = normalizeSessionCode(str("sessionCode"))
    let spawn = str("spawn").isEmpty ? "legion" : str("spawn").lowercased()
    var spawnPoint: (x: Float, y: Float, z: Float, h: Float) = (215.9, -810.1, 30.7, 0.0)
    if let pt = rp["spawnPoint"] as? [String: Any] {
      let f: (String) -> Float = { key in
        if let n = pt[key] as? NSNumber { return n.floatValue }
        if let s = pt[key] as? String, let d = Double(s) { return Float(d) }
        return 0
      }
      spawnPoint = (f("x"), f("y"), f("z"), f("h"))
    }
    return RoleplayAccount(
      discord: discord.isEmpty ? "\(effectiveName.lowercased())-local" : discord,
      name: effectiveName,
      first: first,
      last: last,
      roleplayName: rpName,
      player: player,
      token: token,
      lease: lease,
      sessionCode: sessionCode,
      spawn: spawn,
      spawnPoint: spawnPoint
    )
  }

  private static func normalizeSessionCode(_ raw: String) -> String {
    let valid = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    let cleaned = raw.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    if cleaned.count == 12 && cleaned.allSatisfy({ valid.contains($0) }) {
      return cleaned
    }
    return RoleplayAccount.defaultSessionCode
  }

  private static func parseCompatCalls(_ raw: Any?) -> [CompatCall] {
    guard let items = raw as? [Any] else { return [] }
    var calls: [CompatCall] = []
    for (index, item) in items.enumerated() {
      guard let dict = item as? [String: Any], let offset = asUInt(dict["offset"]) else {
        nlog("compat hook[\(index)] invalid, expected {offset,arg0,arg1,arg2}")
        continue
      }
      calls.append(CompatCall(
        offset: offset,
        arg0: asUInt(dict["arg0"]) ?? 0,
        arg1: asUInt(dict["arg1"]) ?? 0,
        arg2: asUInt(dict["arg2"]) ?? 0
      ))
    }
    return calls
  }

  private static func asUInt(_ value: Any?) -> UInt? {
    guard let value = value else { return nil }
    if let string = value as? String {
      let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
      if trimmed.lowercased().hasPrefix("0x") {
        return UInt(trimmed.dropFirst(2), radix: 16)
      }
      return UInt(trimmed)
    }
    if let number = value as? NSNumber {
      let doubleValue = number.doubleValue
      guard doubleValue.isFinite, doubleValue >= 0, doubleValue <= 9_007_199_254_740_991 else { return nil }
      return UInt(doubleValue.rounded())
    }
    if let integer = value as? Int, integer >= 0 {
      return UInt(integer)
    }
    return nil
  }

  // MARK: - Roleplay + HUD setup

  private static func hiddenPaths() -> [String: String] {
    let fm = FileManager.default
    let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents")
    let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
    let rpBase = support.appendingPathComponent("5rp3", isDirectory: true)
    let hidden = rpBase.appendingPathComponent("hidden", isDirectory: true)
    let live = rpBase.appendingPathComponent("live", isDirectory: true)
    let userDir = docs.appendingPathComponent("Rockstar Games/GTA V", isDirectory: true)
    let userMods = userDir.appendingPathComponent("user-mods", isDirectory: true)
    for dir in [rpBase, hidden, live, live.appendingPathComponent("mods", isDirectory: true),
                hidden.appendingPathComponent("ui", isDirectory: true), userDir, userMods] {
      try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return [
      "documents": docs.path,
      "appSupport": support.path,
      "hiddenRoot": hidden.path,
      "liveRoot": live.path,
      "userDir": userDir.path,
      "userMods": userMods.path,
    ]
  }

  private static func recordGameEvent(name: String, payload: String) {
    let entry: [String: Any] = ["name": name, "payload": payload, "at": Int(Date().timeIntervalSince1970 * 1000)]
    var log = (UserDefaults.standard.array(forKey: "nusabay.gameEvents") as? [[String: Any]]) ?? []
    log.append(entry)
    if log.count > 256 { log.removeFirst(log.count - 256) }
    UserDefaults.standard.set(log, forKey: "nusabay.gameEvents")
    nlog("gameEvent \(name) \(payload.prefix(240))")
  }

  private static func recordServerEvent(name: String, payload: String) {
    let entry: [String: Any] = ["name": name, "payload": payload, "at": Int(Date().timeIntervalSince1970 * 1000)]
    var log = (UserDefaults.standard.array(forKey: "nusabay.serverEvents") as? [[String: Any]]) ?? []
    log.append(entry)
    if log.count > 128 { log.removeFirst(log.count - 128) }
    UserDefaults.standard.set(log, forKey: "nusabay.serverEvents")
    nlog("serverEvent \(name) \(payload.prefix(240))")
    let lowered = name.lowercased()
    if lowered == "nusabay:notification" || lowered == "nusabay:notify"
        || lowered == "qbcore:notify" || lowered == "nusabay:announce" {
      enqueueServerNotice(payload: payload)
    }
  }

  // MARK: - Server-driven in-game notice (iOS overlay)
  //
  // The server only sends content (text/title/kind/duration); this presenter
  // owns placement, animation and lifetime. It only runs while the engine is
  // presented, so the React Native NoticeHost handles pre-game screens without
  // showing the same banner twice.
  private static func enqueueServerNotice(payload: String) {
    guard withState({ started }) else { return }
    guard let data = payload.data(using: .utf8),
          let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    let text = ((obj["text"] as? String) ?? (obj["message"] as? String) ?? "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    let title = ((obj["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty || !title.isEmpty else { return }
    let kind = ((obj["kind"] as? String) ?? "primary").lowercased()
    let rawDuration = (obj["duration"] as? NSNumber)?.doubleValue ?? (obj["length"] as? NSNumber)?.doubleValue ?? 0
    let duration = rawDuration > 0 ? min(30.0, max(1.2, rawDuration / 1000.0)) : 4.2
    let now = Date().timeIntervalSince1970
    DispatchQueue.main.async {
      if text == NusaEngineModule.noticeLastText && now - NusaEngineModule.noticeLastAt < 1.0 { return }
      NusaEngineModule.noticeLastText = text
      NusaEngineModule.noticeLastAt = now
      NusaEngineModule.noticeQueue.append(NusaEngineModule.ServerNotice(title: title, text: text, kind: kind, duration: duration))
      if NusaEngineModule.noticeQueue.count > 8 {
        NusaEngineModule.noticeQueue.removeFirst(NusaEngineModule.noticeQueue.count - 8)
      }
      NusaEngineModule.presentNextServerNotice()
    }
  }

  private static func noticeColor(_ kind: String) -> UIColor {
    switch kind {
    case "success", "money": return UIColor(red: 0.26, green: 0.90, blue: 0.65, alpha: 1)
    case "warning", "job": return UIColor(red: 1.0, green: 0.75, blue: 0.42, alpha: 1)
    case "error": return UIColor(red: 1.0, green: 0.43, blue: 0.49, alpha: 1)
    case "announce", "phone": return UIColor(red: 0.69, green: 0.61, blue: 1.0, alpha: 1)
    default: return UIColor(red: 0.44, green: 0.89, blue: 1.0, alpha: 1)
    }
  }

  private static func noticeLabel(_ kind: String) -> String {
    switch kind {
    case "success", "money": return "BERHASIL"
    case "warning", "job": return "PERHATIAN"
    case "error": return "GAGAL"
    case "announce": return "PENGUMUMAN"
    case "phone": return "PONSEL"
    case "item": return "ITEM"
    default: return "INFO"
    }
  }

  private static func presentNextServerNotice() {
    guard !noticeVisible, !noticeQueue.isEmpty else { return }
    guard let top = topViewController(), let host = top.view, host.window != nil else { return }
    let notice = noticeQueue.removeFirst()
    noticeVisible = true
    let accentColor = noticeColor(notice.kind)

    let card = UIView()
    card.translatesAutoresizingMaskIntoConstraints = false
    card.backgroundColor = UIColor(red: 13.0 / 255.0, green: 24.0 / 255.0, blue: 40.0 / 255.0, alpha: 0.97)
    card.layer.cornerRadius = 14
    card.layer.borderWidth = 0.5
    card.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
    card.layer.shadowColor = UIColor.black.cgColor
    card.layer.shadowOpacity = 0.35
    card.layer.shadowRadius = 14
    card.layer.shadowOffset = CGSize(width: 0, height: 6)
    card.isUserInteractionEnabled = true

    let accent = UIView()
    accent.translatesAutoresizingMaskIntoConstraints = false
    accent.backgroundColor = accentColor
    accent.layer.cornerRadius = 1.5

    let kindLabel = UILabel()
    kindLabel.text = noticeLabel(notice.kind)
    kindLabel.font = UIFont.monospacedSystemFont(ofSize: 10, weight: .bold)
    kindLabel.textColor = accentColor
    kindLabel.setContentCompressionResistancePriority(.required, for: .horizontal)

    let titleLabel = UILabel()
    titleLabel.text = notice.title
    titleLabel.font = UIFont.systemFont(ofSize: 13, weight: .bold)
    titleLabel.textColor = .white
    titleLabel.numberOfLines = 1
    titleLabel.isHidden = notice.title.isEmpty
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    let header = UIStackView(arrangedSubviews: [kindLabel, titleLabel])
    header.axis = .horizontal
    header.spacing = 8
    header.alignment = .firstBaseline

    let textLabel = UILabel()
    textLabel.text = notice.text
    textLabel.font = UIFont.systemFont(ofSize: 13)
    textLabel.textColor = UIColor(white: 0.72, alpha: 1)
    textLabel.numberOfLines = 4
    textLabel.isHidden = notice.text.isEmpty

    let stack = UIStackView(arrangedSubviews: [header, textLabel])
    stack.translatesAutoresizingMaskIntoConstraints = false
    stack.axis = .vertical
    stack.spacing = 3

    card.addSubview(accent)
    card.addSubview(stack)
    host.addSubview(card)

    let lead = card.leadingAnchor.constraint(equalTo: host.safeAreaLayoutGuide.leadingAnchor, constant: 16)
    lead.priority = .defaultHigh
    let trail = card.trailingAnchor.constraint(equalTo: host.safeAreaLayoutGuide.trailingAnchor, constant: -16)
    trail.priority = .defaultHigh
    NSLayoutConstraint.activate([
      card.topAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor, constant: 10),
      card.centerXAnchor.constraint(equalTo: host.centerXAnchor),
      card.widthAnchor.constraint(lessThanOrEqualToConstant: 560),
      lead, trail,
      accent.leadingAnchor.constraint(equalTo: card.leadingAnchor),
      accent.topAnchor.constraint(equalTo: card.topAnchor),
      accent.bottomAnchor.constraint(equalTo: card.bottomAnchor),
      accent.widthAnchor.constraint(equalToConstant: 3),
      stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 12),
      stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),
      stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
      stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -10),
    ])

    let shim = NusaNoticeTapShim { [weak card] in
      if let card = card { NusaEngineModule.dismissServerNotice(card) }
    }
    noticeTapShim = shim
    noticeCard = card
    card.addGestureRecognizer(UITapGestureRecognizer(target: shim, action: #selector(NusaNoticeTapShim.fire)))

    card.alpha = 0
    card.transform = CGAffineTransform(translationX: 0, y: -12)
    host.layoutIfNeeded()
    UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut]) {
      card.alpha = 1
      card.transform = .identity
    }

    let work = DispatchWorkItem { NusaEngineModule.dismissServerNotice(card) }
    noticeDismissWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + notice.duration, execute: work)
  }

  private static func dismissServerNotice(_ card: UIView) {
    guard noticeCard === card else { return }
    noticeDismissWork?.cancel()
    noticeDismissWork = nil
    noticeTapShim = nil
    noticeCard = nil
    guard card.superview != nil else {
      noticeVisible = false
      presentNextServerNotice()
      return
    }
    UIView.animate(withDuration: 0.18, animations: {
      card.alpha = 0
      card.transform = CGAffineTransform(translationX: 0, y: -8)
    }, completion: { _ in
      card.removeFromSuperview()
      NusaEngineModule.noticeVisible = false
      NusaEngineModule.presentNextServerNotice()
    })
  }

  private static func clearServerNotices() {
    noticeDismissWork?.cancel()
    noticeDismissWork = nil
    noticeTapShim = nil
    noticeQueue.removeAll()
    noticeVisible = false
    noticeLastText = ""
    noticeLastAt = 0
    if let card = noticeCard {
      card.removeFromSuperview()
    }
    noticeCard = nil
  }

  private static func drainGameEvents() -> [[String: Any]] {
    let defaults = UserDefaults.standard
    let log = (defaults.array(forKey: "nusabay.gameEvents") as? [[String: Any]]) ?? []
    if !log.isEmpty {
      defaults.removeObject(forKey: "nusabay.gameEvents")
    }
    return log
  }

  private static func prepareRoleplayLayout() {
    let fm = FileManager.default
    guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first,
          let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      nlog("roleplay: document/appSupport directory tidak tersedia")
      return
    }
    let rpBase = appSupport.appendingPathComponent("5rp3", isDirectory: true)
    let live = rpBase.appendingPathComponent("live", isDirectory: true)
    let scripthook = live.appendingPathComponent("scripthook", isDirectory: true)
    let mods = live.appendingPathComponent("mods", isDirectory: true)
    let recovery = rpBase.appendingPathComponent("hook-recovery", isDirectory: true)
    let src = docs.appendingPathComponent("Rockstar Games/GTA V", isDirectory: true)
    let hidden = hiddenPaths()["hiddenRoot"].map { URL(fileURLWithPath: $0, isDirectory: true) } ?? appSupport.appendingPathComponent("5rp3/hidden", isDirectory: true)
    do {
      try fm.createDirectory(at: mods, withIntermediateDirectories: true)
      try fm.createDirectory(at: recovery, withIntermediateDirectories: true)
      // Prefer the protected hidden pack (App Support, not visible in Files).
      // Legacy Documents fallback remains for manual ZIP imports on old builds.
      var sourceDir = hidden
      var srcMod = hidden.appendingPathComponent("mod.json")
      if !fm.fileExists(atPath: srcMod.path) {
        srcMod = src.appendingPathComponent("mod.json")
        sourceDir = src
      }
      if fm.fileExists(atPath: srcMod.path) {
        let stampFile = scripthook.appendingPathComponent(".seed-signature")
        let stamp = "\(fileSize(srcMod.path)):\(fileSize(sourceDir.appendingPathComponent("scripts/NativeUI.dll").path))"
        let oldStamp = (try? String(contentsOf: stampFile, encoding: .utf8)) ?? ""
        if oldStamp != stamp || !fm.fileExists(atPath: scripthook.appendingPathComponent("mod.json").path) {
          if fm.fileExists(atPath: scripthook.path) {
            try? fm.removeItem(at: scripthook)
          }
          try fm.createDirectory(at: scripthook, withIntermediateDirectories: true)
          try fm.copyItem(at: srcMod, to: scripthook.appendingPathComponent("mod.json"))
          for sub in ["scripts", "dotnet"] {
            let from = sourceDir.appendingPathComponent(sub, isDirectory: true)
            if fm.fileExists(atPath: from.path) {
              try fm.copyItem(at: from, to: scripthook.appendingPathComponent(sub, isDirectory: true))
            }
          }
          try? stamp.write(to: stampFile, atomically: true, encoding: .utf8)
          nlog("roleplay: scripthook seeded from \(sourceDir.path)")
        }
        let modSize = fileSize(scripthook.appendingPathComponent("mod.json").path)
        nlog("roleplay: layout prepared live=\(live.path) mod.json=\(modSize)B")
      } else {
        nlog("roleplay: mod.json belum ada di hidden/Documents (resource pack belum terpasang?)")
      }
    } catch {
      nlog("roleplay: layout error \(error.localizedDescription)")
    }
    prepareStreamedUi(fm: fm, docs: docs, live: live)
    // Skip vanilla Display Configuration calibration screen.
    let gtaDir = docs.appendingPathComponent("GTAV", isDirectory: true)
    let cmdFile = gtaDir.appendingPathComponent("commandline.txt")
    if fm.fileExists(atPath: gtaDir.path) {
      var text = (try? String(contentsOf: cmdFile, encoding: .utf8)) ?? ""
      var changed = false
      for flag in ["-skipLandingPage", "-nodisplaycalibration", "-unattended"] {
        if !text.contains(flag) {
          if !text.isEmpty && !text.hasSuffix("\n") { text += "\n" }
          text += flag + "\n"
          changed = true
        }
      }
      if changed {
        do {
          try text.write(to: cmdFile, atomically: true, encoding: .utf8)
          nlog("roleplay: commandline updated (\(cmdFile.lastPathComponent))")
        } catch {
          nlog("roleplay: commandline write error \(error.localizedDescription)")
        }
      }
    } else {
      nlog("roleplay: Documents/GTAV belum ada; commandline dilewati")
    }
    // Verify required hook frameworks.
    let fw = Bundle.main.privateFrameworksPath ?? (Bundle.main.bundlePath + "/Frameworks")
    for name in ["ScriptHookV.dylib", "libmonosgen-2.0.dylib", "libcorlib-aot.dylib"] {
      let path = fw + "/" + name
      nlog("roleplay: framework \(name)=\(fileSize(path))B")
    }
  }

  private static func prepareStreamedUi(fm: FileManager, docs: URL, live: URL) {
    let bundleRoot = Bundle.main.resourceURL ?? Bundle.main.bundleURL
    let bundled = bundleRoot.appendingPathComponent("roleplay-loading", isDirectory: true)
    let target = live.appendingPathComponent("roleplay-loading", isDirectory: true)
    let overrides = docs.appendingPathComponent("Rockstar Games/GTA V/roleplay-loading", isDirectory: true)
    do {
      try fm.createDirectory(at: live, withIntermediateDirectories: true)
      try fm.createDirectory(at: target, withIntermediateDirectories: true)
      let infoPlist = live.appendingPathComponent("Info.plist")
      if !fm.fileExists(atPath: infoPlist.path) {
        let plist = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0"><dict>
        <key>CFBundleIdentifier</key><string>com.nusabay.liveui</string>
        <key>CFBundleName</key><string>5rp3</string>
        <key>CFBundlePackageType</key><string>BNDL</string>
        <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
        </dict></plist>
        """
        try plist.write(to: infoPlist, atomically: true, encoding: .utf8)
      }
      let build = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "0"
      let bundledAttrs = try? fm.attributesOfItem(atPath: bundled.path)
      let bundledDate = bundledAttrs?[.modificationDate] as? Date
      let version = "\(build):\(Int(bundledDate?.timeIntervalSince1970 ?? 0))"
      let marker = target.appendingPathComponent(".nusabay-seed-version")
      let seeded = (try? String(contentsOf: marker, encoding: .utf8)) ?? ""
      if fm.fileExists(atPath: bundled.path) && seeded != version {
        let copied = try copyUiTree(fm: fm, from: bundled, to: target)
        try version.write(to: marker, atomically: true, encoding: .utf8)
        nlog("ui: seeded bundle roleplay-loading files=\(copied) version=\(version)")
      }
      var overlay = 0
      // Protected resource UI (hidden App Support pack) is applied after the
      // bundle seed. Documents/roleplay-loading is intentionally ignored so
      // users cannot tamper with important designs.
      if let hiddenRoot = hiddenPaths()["hiddenRoot"] {
        let hiddenUi = URL(fileURLWithPath: hiddenRoot, isDirectory: true).appendingPathComponent("roleplay-loading", isDirectory: true)
        if fm.fileExists(atPath: hiddenUi.path) {
          overlay += try copyUiTree(fm: fm, from: hiddenUi, to: target, force: true)
        }
        let serverUi = URL(fileURLWithPath: hiddenRoot, isDirectory: true).appendingPathComponent("ui", isDirectory: true)
        if fm.fileExists(atPath: serverUi.path) {
          let apps = (try? fm.contentsOfDirectory(at: serverUi, includingPropertiesForKeys: [.isDirectoryKey], options: [])) ?? []
          for appDir in apps {
            let isDir = (try? appDir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if !isDir { continue }
            let dst = target.appendingPathComponent("city").appendingPathComponent(appDir.lastPathComponent, isDirectory: true)
            try fm.createDirectory(at: dst, withIntermediateDirectories: true)
            overlay += try copyUiTree(fm: fm, from: appDir, to: dst, force: true)
          }
        }
      }
      _ = overrides
      nlog("ui: streamed roleplay-loading target=\(target.path) hiddenOverrides=\(overlay)")
      var shader = docs.appendingPathComponent("Rockstar Games/GTA V/metal_shaders.pack")
      if let hiddenRoot = hiddenPaths()["hiddenRoot"] {
        let hiddenShader = URL(fileURLWithPath: hiddenRoot, isDirectory: true).appendingPathComponent("metal_shaders.pack")
        if fm.fileExists(atPath: hiddenShader.path) { shader = hiddenShader }
      }
      if fm.fileExists(atPath: shader.path) {
        shader.path.withCString { _ = setenv("MACPORT_METAL_PACK", $0, 1) }
        nlog("ui: shader pack streamed path=\(shader.path) bytes=\(fileSize(shader.path))")
      } else {
        "MACPORT_METAL_PACK".withCString { _ = unsetenv($0) }
        nlog("ui: shader pack belum ada di Documents/hidden")
      }
    } catch {
      nlog("ui: stream error \(error.localizedDescription)")
    }
  }

  private static func copyUiTree(fm: FileManager, from: URL, to: URL, force: Bool = false) throws -> Int {
    var count = 0
    let items = try fm.contentsOfDirectory(at: from, includingPropertiesForKeys: [.isDirectoryKey], options: [])
    for item in items {
      let name = item.lastPathComponent
      if name == ".DS_Store" || name == ".nusabay-seed-version" { continue }
      let isDir = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
      let dest = to.appendingPathComponent(name)
      if isDir {
        try fm.createDirectory(at: dest, withIntermediateDirectories: true)
        count += try copyUiTree(fm: fm, from: item, to: dest, force: force)
      } else {
        let srcValues = try? item.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        let dstValues = try? dest.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        let sameSize = srcValues?.fileSize != nil && srcValues?.fileSize == dstValues?.fileSize
        let notNewer = srcValues?.contentModificationDate != nil &&
          dstValues?.contentModificationDate != nil &&
          dstValues!.contentModificationDate! >= srcValues!.contentModificationDate!
        if force || !(sameSize && notNewer) {
          try fm.createDirectory(at: to, withIntermediateDirectories: true)
          if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
          try fm.copyItem(at: item, to: dest)
          count += 1
        }
      }
    }
    return count
  }

  private static func fileSize(_ path: String) -> Int {
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
          let size = attrs[.size] as? NSNumber else { return 0 }
    return size.intValue
  }

  private static func readUInt(at address: UInt) -> UInt {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return 0 }
    return ptr.assumingMemoryBound(to: UInt.self).pointee
  }

  private static func writeUInt(_ value: UInt, at address: UInt) {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return }
    ptr.assumingMemoryBound(to: UInt.self).pointee = value
  }

  private static func writeUInt32(_ value: UInt32, at address: UInt) {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return }
    ptr.assumingMemoryBound(to: UInt32.self).pointee = value
  }

  private static func invokeObjCSharedBeginGame(_ account: RoleplayAccount) -> Bool {
    guard let cls = NSClassFromString("FIAccount") else {
      nlog("roleplay: FIAccount class tidak ditemukan")
      return false
    }
    let clsPtr = unsafeBitCast(cls, to: UnsafeMutableRawPointer.self)
    let sharedSel = NSSelectorFromString("shared")
    guard let sharedMethod = class_getClassMethod(cls, sharedSel) else {
      nlog("roleplay: +[FIAccount shared] tidak ditemukan")
      return false
    }
    typealias ObjCNoArgFn = @convention(c) (UnsafeMutableRawPointer, Selector) -> UnsafeMutableRawPointer?
    let sharedIMP = method_getImplementation(sharedMethod)
    guard let accountPtr = unsafeBitCast(sharedIMP, to: ObjCNoArgFn.self)(clsPtr, sharedSel) else {
      nlog("roleplay: FIAccount shared nil")
      return false
    }
    let beginSel = NSSelectorFromString("beginGame:")
    guard let beginMethod = class_getInstanceMethod(cls, beginSel) else {
      nlog("roleplay: -[FIAccount beginGame:] tidak ditemukan")
      return false
    }
    let progress: [String: Any] = [
      "character": [
        "name": account.roleplayName,
        "identity": ["first": account.first, "last": account.last],
      ],
      "roleplayName": account.roleplayName,
      "spawn": account.spawn,
      "spawnPoint": ["x": account.spawnPoint.x, "y": account.spawnPoint.y,
                     "z": account.spawnPoint.z, "h": account.spawnPoint.h],
    ]
    let reply: [String: Any] = [
      "profile": ["discord": account.discord, "name": account.name],
      "player": account.player,
      "token": account.token,
      "lease": account.lease,
      "progress": progress,
    ]
    typealias ObjCDictFn = @convention(c) (UnsafeMutableRawPointer, Selector, NSDictionary) -> Void
    let beginIMP = method_getImplementation(beginMethod)
    unsafeBitCast(beginIMP, to: ObjCDictFn.self)(accountPtr, beginSel, reply as NSDictionary)
    nlog("roleplay: FIAccount beginGame done discord=\(account.discord) name=\(account.roleplayName)")
    // Server-authoritative spawn: hand the native account the spawn *name* so its
    // arrival logic resolves the position itself, then publish the coordinates the
    // server resolved as a fallback for the ped position.
    _ = setArrivalIdentity(account.spawn)
    publishCoordinates(x: account.spawnPoint.x, y: account.spawnPoint.y,
                       z: account.spawnPoint.z, h: account.spawnPoint.h)
    return true
  }

  private static func activateRoleplay(bases: (engine: UInt, compat: UInt), account: RoleplayAccount) {
    let base = bases.compat
    do {
      // Point libgtacompat at <AppSupport>/5rp3/live and start the ScriptHook roleplay addon.
      let fm = FileManager.default
      if let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
        let live = appSupport.appendingPathComponent("5rp3/live", isDirectory: true).path
        let cstr = live.withCString { strdup($0) }
        rpRootPtr = cstr
        if let ptr = cstr {
          writeUInt(UInt(bitPattern: ptr), at: base + 0x444e60)
        }
        nlog("roleplay: s_rpRoot set \(live)")
      }
      let hookResult = try callCompat(offset: 0x16d8bc, arg0: 0, arg1: 0, arg2: 0, onMain: true)
      let handle = readUInt(at: base + 0x4453e0)
      nlog("roleplay: FIStartRoleplayHook=\(hookResult) handle=\(hex(handle))")
      _ = try callCompat(offset: 0x1811b8, arg0: 0, arg1: 0, arg2: 0, onMain: true) // online_set_mods_signature(NULL)
      let target = withState { serverTarget }
      let sessionCode = account.sessionCode
      if !target.isEmpty {
        target.withCString { _ = setenv("MACPORT_ONLINE_SERVER", $0, 1) }
        nlog("roleplay: MACPORT_ONLINE_SERVER=\(target)")
      }
      sessionCode.withCString { _ = setenv("MACPORT_ONLINE_CODE", $0, 1) }
      nlog("roleplay: MACPORT_ONLINE_CODE=\(sessionCode)")
      // compat_SetOnlineMode / ParseTarget expects a 12-char session code, not host:port.
      let targetPtr = sessionCode.withCString { strdup($0) }
      defer { if let p = targetPtr { free(p) } }
      _ = try callCompat(
        offset: 0x175668,
        arg0: 3,
        arg1: targetPtr.map { UInt(bitPattern: $0) } ?? 0,
        arg2: 0,
        onMain: true
      ) // compat_SetOnlineMode(3, session code)
      // Mark libgtacompat's online/P2P subsystem active before starting the session.
      writeUInt32(1, at: base + 0x3c59f8)
      _ = try callCompat(offset: 0x18bb54, arg0: 0, arg1: 0, arg2: 0, onMain: true)
      // Start the local P2P/session state (0x446a04=1 and session code at 0x446a08).
      // rphost stays the UDP server address; the join target is the 12-char code above.
      let sessionInfo = "made=1\nhost=1\nstate=session\ninvite=1\nrphost=\(target)\n"
      let sessionPtr = sessionInfo.withCString { strdup($0) }
      defer { if let p = sessionPtr { free(p) } }
      _ = try callCompat(
        offset: 0x17fccc,
        arg0: sessionPtr.map { UInt(bitPattern: $0) } ?? 0,
        arg1: 0,
        arg2: 0,
        onMain: true
      ) // compat_OnlineSetSessionInfo(query)
      // libgtacompat only sends the 12-char session code in Hello when the
      // "server code" slot (+0x588) matches the local code; mirror it so the
      // server can echo it back in the subtype-1 welcome packet.
      if let src = UnsafeRawPointer(bitPattern: base + 0x446a08),
         let dst = UnsafeMutableRawPointer(bitPattern: base + 0x446f90) {
        dst.copyMemory(from: src, byteCount: 24)
        nlog("roleplay: session code mirrored")
      } else {
        nlog("roleplay: session code mirror skipped")
      }
      // compat_P2pRoomTarget() reads the join/room code at 0x446b70 when no
      // invite/relay target exists. p2p_game_session() only copies it there
      // once the server room code arrives, so seed it before the join state.
      if let src = UnsafeRawPointer(bitPattern: base + 0x446a08),
         let roomDst = UnsafeMutableRawPointer(bitPattern: base + 0x446b70) {
        roomDst.copyMemory(from: src, byteCount: 24)
        nlog("roleplay: room code seeded")
      }
      let sessState = UnsafeRawPointer(bitPattern: base + 0x446a04)
        .map { $0.assumingMemoryBound(to: UInt32.self).pointee } ?? 0
      let codeLen = UnsafeRawPointer(bitPattern: base + 0x446a1f)
        .map { Int($0.assumingMemoryBound(to: UInt8.self).pointee) } ?? 0
      nlog("roleplay: sessionState=\(sessState) codeLen=\(codeLen)")
      _ = invokeObjCSharedBeginGame(account)
      let discord = account.discord.withCString { strdup($0) }
      let display = account.roleplayName.withCString { strdup($0) }
      defer {
        if let p = discord { free(p) }
        if let p = display { free(p) }
      }
      if let d = discord, let n = display {
        _ = try callCompat(
          offset: 0x177a9c,
          arg0: UInt(bitPattern: d),
          arg1: UInt(bitPattern: n),
          arg2: 0,
          onMain: true
        )
      }
      nlog("roleplay: activation calls selesai")
    } catch {
      nlog("roleplay: activation error \((error as NSError).localizedDescription)")
    }
  }

  private static func setupWindowAndHud(bases: (engine: UInt, compat: UInt), top: UIViewController) {
    let base = bases.compat
    let rootPtr = readUInt(at: base + 0x44e8d8)
    let viewPtr = readUInt(at: base + 0x44e8d0)
    if let window = top.view.window ?? UIApplication.shared.windows.first(where: { $0.isKeyWindow }) {
      writeUInt(UInt(bitPattern: Unmanaged.passUnretained(window).toOpaque()), at: base + 0x44e8c8)
      nlog("hud: s_window set")
    } else {
      nlog("hud: UIWindow tidak ditemukan")
    }
    guard rootPtr != 0, viewPtr != 0,
          let viewRaw = UnsafeMutableRawPointer(bitPattern: viewPtr) else {
      nlog("hud: s_root/s_view belum tersedia root=\(hex(rootPtr)) view=\(hex(viewPtr))")
      return
    }
    let renderView = Unmanaged<UIView>.fromOpaque(UnsafeRawPointer(viewRaw)).takeUnretainedValue()
    let layerPtr = UInt(bitPattern: Unmanaged.passUnretained(renderView.layer).toOpaque())

    nlog("hud: attaching panel + touchpad root=\(hex(rootPtr))")
    let panelPtr: UInt = withState {
      callCompatUnchecked(address: base + 0x80714, arg0: rootPtr, arg1: layerPtr, arg2: 0)
    }
    if panelPtr != 0 {
      writeUInt(panelPtr, at: base + 0x44e8e0)
      if let panelRaw = UnsafeMutableRawPointer(bitPattern: panelPtr) {
        let panel = Unmanaged<UIView>.fromOpaque(UnsafeRawPointer(panelRaw)).takeUnretainedValue()
        panel.isHidden = true
      }
    }
    // Enable the standard on-foot/vehicle buttons before attaching the overlay.
    let features: UInt32 = 0x8001B800
    writeUInt32(features, at: base + 0x44e5e8)
    _ = withState {
      callCompatUnchecked(address: base + 0x218be0, arg0: rootPtr, arg1: 0, arg2: 0)
    }
    _ = try? callCompat(offset: 0x21b59c, arg0: UInt(features), arg1: 0, arg2: 0, onMain: true)
    let overlayPtr = readUInt(at: base + 0x44c310)
    let panelNow = readUInt(at: base + 0x44e8e0)
    nlog("hud: panel=\(hex(panelNow)) overlay=\(hex(overlayPtr)) features=\(hex(UInt(features)))")
  }

  private static func callCompatUnchecked(address: UInt, arg0: UInt, arg1: UInt, arg2: UInt) -> UInt {
    let fn = unsafeBitCast(address, to: CompatCallFn.self)
    return fn(arg0, arg1, arg2)
  }

  /// `_FiveIndPublishCoordinates(float x, float y, float z, float heading)` at
  /// libgtacompat va `0x218a7c` (see reports/libgtacompat-map.md).
  ///
  /// Validates NaN/range internally and takes an atomic rate-limit latch, so call it
  /// once per spawn or teleport — never every frame.
  private static func publishCoordinates(x: Float, y: Float, z: Float, h: Float) {
    let base = withState { compatBase }
    guard base != 0 else {
      nlog("publishCoordinates skipped: compatBase=0")
      return
    }
    typealias PublishFn = @convention(c) (Float, Float, Float, Float) -> Void
    let fn = unsafeBitCast(base + 0x218a7c, to: PublishFn.self)
    nlog("publishCoordinates x=\(x) y=\(y) z=\(z) h=\(h)")
    fn(x, y, z, h)
  }

  /// Push the server-owned spawn identity into the native account object so its own
  /// arrival logic resolves the position. `-[FIAccount setArrivalIdentity:]`.
  @discardableResult
  private static func setArrivalIdentity(_ name: String) -> Bool {
    guard let cls = NSClassFromString("FIAccount") else { return false }
    let clsPtr = unsafeBitCast(cls, to: UnsafeMutableRawPointer.self)
    let sharedSel = NSSelectorFromString("shared")
    guard let sharedMethod = class_getClassMethod(cls, sharedSel) else { return false }
    typealias ObjCNoArgFn = @convention(c) (UnsafeMutableRawPointer, Selector) -> UnsafeMutableRawPointer?
    guard let accountPtr = unsafeBitCast(method_getImplementation(sharedMethod), to: ObjCNoArgFn.self)(clsPtr, sharedSel) else {
      return false
    }
    let sel = NSSelectorFromString("setArrivalIdentity:")
    guard let method = class_getInstanceMethod(cls, sel) else { return false }
    typealias ObjCStrFn = @convention(c) (UnsafeMutableRawPointer, Selector, NSString) -> Void
    unsafeBitCast(method_getImplementation(method), to: ObjCStrFn.self)(accountPtr, sel, name as NSString)
    nlog("setArrivalIdentity -> \(name)")
    return true
  }

  // MARK: - Native spawn picker

  /// `_FiveIndOpenSpawnPicker(bool)` at libgtacompat va `0x71264`.
  ///
  /// Clears the selection latch (`0x4108a0`) and presents the engine's native
  /// UIKit spawn picker. The argument is passed straight through to
  /// `PresentSpawnPicker(bool, uint32)`; `false` is the ordinary case.
  @discardableResult
  private static func openSpawnPicker(animated: Bool) -> Bool {
    let base = withState { compatBase }
    guard base != 0 else {
      nlog("openSpawnPicker skipped: compatBase=0")
      return false
    }
    typealias OpenFn = @convention(c) (Bool) -> Void
    let fn = unsafeBitCast(base + 0x71264, to: OpenFn.self)
    nlog("openSpawnPicker animated=\(animated)")
    fn(animated)
    return true
  }

  /// `_FiveIndSpawnSelection()` at libgtacompat va `0x71dc0`.
  ///
  /// Returns the picker latch at `0x4108a0`. The button handler in
  /// `SpawnButton`'s block (`0x721e4`) does a compare-and-swap of the chosen
  /// `SpawnChoice` enum into that latch, so `0` means "nothing chosen yet" and
  /// `1...4` are the four grid positions. The latch is cleared when the picker
  /// opens, which is what makes "did the player pick something" observable.
  private static func spawnSelection() -> UInt32 {
    let base = withState { compatBase }
    guard base != 0 else { return 0 }
    typealias SelectionFn = @convention(c) () -> UInt32
    let fn = unsafeBitCast(base + 0x71dc0, to: SelectionFn.self)
    return fn()
  }

  /// Poll the picker latch until the player chooses or `timeout` elapses.
  ///
  /// Runs off the main thread: the picker writes the latch atomically
  /// (`ldaxr`/`stlxr`), so reading it from a background thread is safe and keeps
  /// the UI responsive while the panel is up.
  private static func awaitSpawnSelection(timeout: TimeInterval) -> UInt32 {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
      let choice = spawnSelection()
      if choice != 0 {
        return choice
      }
      Thread.sleep(forTimeInterval: 0.15)
    }
    return 0
  }

  /// Open the native picker, wait for a choice, and report the raw `SpawnChoice`.
  ///
  /// The enum is engine-internal (1...4, grid order), so mapping it to one of our
  /// `SPAWN_POINTS` names is done in JS from the server-provided `spawnPickerMap`
  /// — that way the order can be changed without rebuilding the IPA.
  private static func runSpawnPicker(timeout: TimeInterval, promise: Promise) {
    guard withState({ compatBase }) != 0 else {
      promise.reject("engine_not_ready", "Engine belum siap (compatBase=0).")
      return
    }
    DispatchQueue.main.async {
      guard openSpawnPicker(animated: true) else {
        promise.reject("picker_failed", "Picker native tidak bisa dibuka.")
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        let choice = awaitSpawnSelection(timeout: timeout)
        nlog("spawnPicker choice=\(choice)")
        promise.resolve([
          "ok": choice != 0,
          "choice": Int(choice),
          "cancelled": choice == 0,
        ])
      }
    }
  }

  // MARK: - Logging

  private static func updateLogEndpoint(from payload: String) {
    guard let data = payload.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let raw = object["apiBase"] as? String else { return }
    var base = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    while base.hasSuffix("/") {
      base.removeLast()
    }
    guard !base.isEmpty,
          let url = URL(string: base),
          let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https",
          url.host != nil else {
      return
    }
    let endpoint = base.hasSuffix("/log/v1") ? base : base + "/log/v1"
    logConfigLock.lock()
    logEndpoint = endpoint
    logConfigLock.unlock()
  }

  private static func nlog(_ line: String) {
    let timestamp = Date().timeIntervalSince1970
    let text = "\(timestamp) [NusaEngine] \(line)\n"
    logConfigLock.lock()
    let endpoint = logEndpoint
    logConfigLock.unlock()
    logQueue.async {
      let fm = FileManager.default
      if let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first {
        let dirs = [docs, docs.appendingPathComponent("Logs", isDirectory: true)]
        for dir in dirs {
          try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
          let url = dir.appendingPathComponent("nusabay-engine.log")
          if fm.fileExists(atPath: url.path), let handle = try? FileHandle(forWritingTo: url) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: Data(text.utf8))
          } else {
            fm.createFile(atPath: url.path, contents: Data(text.utf8))
          }
        }
      }
      if let url = URL(string: endpoint) {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 8
        let body: [String: Any] = [
          "event": "nusa-engine",
          "mode": "NusaEngine",
          "kind": "log",
          "at": Int(Date().timeIntervalSince1970),
          "values": ["line": line],
        ]
        if let data = try? JSONSerialization.data(withJSONObject: body) {
          req.httpBody = data
          URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
        }
      }
    }
  }

  private static func errorJSON(_ error: Error) -> String {
    let msg = (error as NSError).localizedDescription
      .replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "\"", with: "\\\"")
      .replacingOccurrences(of: "\n", with: " ")
    return "{\"ok\":false,\"error\":\"\(msg)\"}"
  }

  // MARK: - Native setup

  private static func writeConfig(ini: String, xml: String) -> Bool {
    let fm = FileManager.default
    guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else {
      nlog("writeConfig error: documentDirectory tidak tersedia")
      return false
    }
    let dir = docs.appendingPathComponent("Rockstar Games/GTA V", isDirectory: true)
    do {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      try ini.write(to: dir.appendingPathComponent("macport.ini"), atomically: true, encoding: .utf8)
      try xml.write(to: dir.appendingPathComponent("settings.xml"), atomically: true, encoding: .utf8)
      return true
    } catch {
      nlog("writeConfig error: \(error.localizedDescription)")
      return false
    }
  }

  private static func prepareEngineDylib() throws -> (engineBase: UInt, compatBase: UInt) {
    let existing: (UInt, UInt)? = withState {
      prepared ? (engineBase, compatBase) : nil
    }
    if let current = existing {
      return (engineBase: current.0, compatBase: current.1)
    }
    nlog("loadEngine start")
    let fm = Bundle.main
    let frameworks = fm.privateFrameworksPath ?? (fm.bundlePath + "/Frameworks")
    let candidates = [
      "@rpath/GTA5Engine.dylib",
      frameworks + "/GTA5Engine.dylib",
      fm.bundlePath + "/GTA5Engine.dylib",
    ]
    var handle: UnsafeMutableRawPointer?
    var lastError = "GTA5Engine.dylib tidak ditemukan"
    for path in candidates {
      nlog("dlopen try \(path)")
      handle = dlopen(path, RTLD_NOW | RTLD_GLOBAL)
      if handle != nil {
        nlog("dlopen success via \(path)")
        break
      }
      if let err = dlerror() {
        lastError = String(cString: err)
        nlog("dlopen failed: \(lastError)")
      }
    }
    guard let h = handle else {
      throw NSError(domain: "NusaEngine", code: 1, userInfo: [NSLocalizedDescriptionKey: lastError])
    }
    do {
      guard let compatSym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "compat_GetMetalLayer") else {
        throw NSError(domain: "NusaEngine", code: 2, userInfo: [NSLocalizedDescriptionKey: "compat_GetMetalLayer tidak ditemukan"])
      }
      var cinfo = Dl_info()
      guard dladdr(UnsafeRawPointer(compatSym), &cinfo) != 0, let cbase = cinfo.dli_fbase else {
        throw NSError(domain: "NusaEngine", code: 3, userInfo: [NSLocalizedDescriptionKey: "Base libgtacompat tidak terbaca"])
      }
      guard let opusSym = dlsym(h, "opus_decode") else {
        throw NSError(domain: "NusaEngine", code: 4, userInfo: [NSLocalizedDescriptionKey: "Simbol engine tidak ditemukan"])
      }
      var einfo = Dl_info()
      guard dladdr(UnsafeRawPointer(opusSym), &einfo) != 0, let ebase = einfo.dli_fbase else {
        throw NSError(domain: "NusaEngine", code: 5, userInfo: [NSLocalizedDescriptionKey: "Base engine tidak terbaca"])
      }
      let engineAddress = UInt(bitPattern: ebase)
      let compatAddress = UInt(bitPattern: cbase)
      withState {
        engineHandle = h
        compatBase = compatAddress
        engineBase = engineAddress
        prepared = true
      }
      nlog("dlopen ok engine=\(hex(engineAddress)) compat=\(hex(compatAddress))")
      return (engineBase: engineAddress, compatBase: compatAddress)
    } catch {
      dlclose(h)
      throw error
    }
  }

  // MARK: - UI / StartGame

  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow }) ?? scenes.first?.windows.first
    guard let root = window?.rootViewController else { return nil }
    var top: UIViewController? = root
    while let presented = top?.presentedViewController {
      top = presented
    }
    return top
  }

  private static func forceLandscape() {
    if #available(iOS 16.0, *) {
      let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      for scene in scenes {
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { _ in }
      }
    }
    UIDevice.current.setValue(UIInterfaceOrientation.landscapeRight.rawValue, forKey: "orientation")
    UIViewController.attemptRotationToDeviceOrientation()
  }

  private static func startEngineUI() -> String {
    do {
      let alreadyStarted = withState { started }
      if alreadyStarted {
        return "{\"ok\":true,\"detail\":\"engine already started\"}"
      }
      let preStart = withState { pendingPreStart }
      let postStart = withState { pendingPostStart }
      DispatchQueue.main.async { clearServerNotices() }
      let bases = withState { (engine: engineBase, compat: compatBase) }
      guard bases.compat != 0 else {
        throw NSError(domain: "NusaEngine", code: 10, userInfo: [NSLocalizedDescriptionKey: "Engine belum siap (compatBase=0)"])
      }
      guard let top = topViewController() else {
        throw NSError(domain: "NusaEngine", code: 7, userInfo: [NSLocalizedDescriptionKey: "Root view controller tidak tersedia"])
      }
      guard let vcClass = NSClassFromString("MacwinViewController") as? UIViewController.Type else {
        throw NSError(domain: "NusaEngine", code: 7, userInfo: [NSLocalizedDescriptionKey: "MacwinViewController tidak ditemukan"])
      }
      nlog("ui: creating MacwinViewController")
      let engineVC = vcClass.init(nibName: nil, bundle: nil)
      engineVC.modalPresentationStyle = .fullScreen
      engineVC.modalTransitionStyle = .crossDissolve
      _ = engineVC.view
      nlog("ui: loadView ok")
      let account = withState { pendingAccount }
      setupWindowAndHud(bases: bases, top: top)
      activateRoleplay(bases: bases, account: account)

      runCompatHooks(preStart, phase: "preStart")
      let startGame = unsafeBitCast(bases.compat + 0x233ae0, to: StartGameFn.self)
      nlog("ui: calling StartGame")
      startGame()
      nlog("ui: StartGame returned")
      runCompatHooks(postStart, phase: "postStart")

      nlog("ui: presenting engine VC")
      top.present(engineVC, animated: false) {
        nlog("ui: present completion")
        forceLandscape()
      }
      withState {
        started = true
        pendingPreStart = []
        pendingPostStart = []
      }
      nlog("ui: scheduled ok")
      return "{\"ok\":true,\"engine\":\"\(hex(bases.engine))\",\"compat\":\"\(hex(bases.compat))\"}"
    } catch {
      let result = errorJSON(error)
      nlog("ui error: \(result)")
      return result
    }
  }
}
