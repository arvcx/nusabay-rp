import ExpoModulesCore
import UIKit
import WebKit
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
  /// Shared room on the server: `host:port`, this player's 16-hex id and the key
  /// that signs their packets. Never log `p2pSecret`.
  let p2pServer: String
  let p2pPlayer: String
  let p2pSecret: String
  /// The server wants this phone to open its own private room: the city and the
  /// HTTP RP layer work, other players are not visible.
  let hostLocal: Bool
  /// The server already holds this character's looks (`character.creatorDone`).
  var creatorDone = true
  /// The saved look in GTA's numbers (`character.look`, server/pedlook.py).
  var look: [String: Any]? = nil
  /// False for a new citizen: the HUD opens the appearance editor.
  var lookDone = true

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
    spawnPoint: (215.9, -810.1, 30.7, 0.0),
    p2pServer: "",
    p2pPlayer: "",
    p2pSecret: "",
    hostLocal: true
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
  /// True once the server has accepted this player into the shared room.
  private static var sharedRoomReady = false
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
  /// Native chat state. The engine's own `-[TCOverlay showChat]` (0x1ea104) is a
  /// UIAlertController with one text field; its send block calls
  /// `_compat_OnlineSendChat` (0x1786c8), which only appends to the engine's own
  /// session chat queue. Our RP server never sees it. This presenter keeps its
  /// own overlay, scrollback and callback so the WebView HUD can drive chat and
  /// read the transcript without depending on a libgtacompat patch.
  private static var chatOverlay: NusaChatOverlay?
  private static var chatLines: [[String: Any]] = []
  private static let chatLinesLock = NSLock()
  private static let chatLineCap = 120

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

    // Character creator bridge. The engine's GTA Online freemode creator keeps
    // the ped's looks in Documents/Rockstar Games/GTA V/Online/character.json;
    // RN syncs that file with the server so the looks follow the character.
    Function("readCreatorJson") { () -> String? in
      return NusaEngineModule.readCreatorJson()
    }

    // True once the creator was opened in this run, so RN uploads only its result.
    Function("creatorOpened") { () -> Bool in
      return NusaEngineModule.withState { NusaEngineModule.creatorOpened }
    }

    Function("writeCreatorJson") { (json: String) -> Bool in
      return NusaEngineModule.writeCreatorJson(json)
    }

    // Opens the in-engine creator (compat_OnlineCreatorOpen). `edit` selects the
    // "Edit your character" variant; false is the first-time "Create" variant.
    AsyncFunction("openCreator") { (edit: Bool?) -> String in
      return NusaEngineModule.openCreator(edit: edit ?? false)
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

    Function("worldStatus") { () -> [String: Any] in
      return NusaWorld.shared.status()
    }

    Function("worldStop") {
      NusaWorld.shared.stop()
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

    // MARK: - In-game chat
    //
    // The server owns what a line means (say / `/me` / `/do` / `/ooc` / admin
    // verbs). Native owns the composer and the scrollback so the keyboard and
    // the transcript behave like the rest of the game UI, and it mirrors every
    // line into the engine's own HUD WebView so it stays readable while the
    // composer is closed.

    /// Append one line to the native scrollback and mirror it to the HUD.
    /// `kind` is one of `chat`, `me`, `do`, `ooc`, `system`, `command`.
    AsyncFunction("chatPush") { (payload: String) in
      NusaEngineModule.appendChatLine(json: payload)
    }

    /// Mirror one chat line straight into the HUD WebView. Separate from
    /// `chatPush` so a caller that only wants the transcript (e.g. a replay)
    /// does not also touch the native buffer.
    Function("chatHud") { (payload: String) -> Bool in
      guard let data = payload.data(using: .utf8),
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        return false
      }
      return NusaEngineModule.pushCityWebEvent("chat", obj)
    }

    /// Replace the whole scrollback (used after a rejoin or a server resync).
    AsyncFunction("chatReset") { (payload: String) in
      NusaEngineModule.resetChatLines(json: payload)
    }

    /// Return the current scrollback oldest-first.
    Function("chatHistory") { () -> [[String: Any]] in
      return NusaEngineModule.chatLinesSnapshot()
    }

    /// Show the native composer. Resolves with `{ok:true, text}` when the player
    /// submits and `{ok:false, cancelled:true}` when they dismiss it.
    AsyncFunction("openChat") { (placeholder: String?, promise: Promise) in
      DispatchQueue.main.async {
        NusaEngineModule.presentChatComposer(placeholder: placeholder ?? "", promise: promise)
      }
    }

    /// Dismiss the composer if it is up (e.g. the player opened the inventory).
    Function("closeChat") {
      DispatchQueue.main.async { NusaEngineModule.chatOverlay?.dismiss() }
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
    startStderrCapture()
    startRunLogMirror()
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
        enterCity(compatBase: bases.compatBase, promise: promise)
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
        enterCity(compatBase: compatBase, promise: promise)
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

  /// Background thread: joining the room can take a few seconds.
  private static func enterCity(compatBase: UInt, promise: Promise) {
    let account = withState { pendingAccount }
    let ready = connectSharedRoom(base: compatBase, account: account)
    withState { sharedRoomReady = ready }
    // Alone in a private room the engine keeps every control but pause disabled, so
    // stop here with a reason the player can act on. The engine stays loaded and the
    // next Play tries again.
    if !ready && !account.hostLocal {
      let result = errorJSON(NSError(domain: "NusaEngine", code: 12, userInfo: [NSLocalizedDescriptionKey:
        "Ruang kota tidak menjawab. Coba main lagi, atau ganti dari Wi-Fi ke data seluler karena sebagian Wi-Fi memblokir UDP 49625."]))
      nlog("launch error: \(result)")
      withState { launching = false }
      promise.resolve(result)
      return
    }
    DispatchQueue.main.async {
      NusaEngineModule.finishLaunchOnMain(promise: promise)
    }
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
      spawnPoint: spawnPoint,
      p2pServer: str("p2pServer"),
      p2pPlayer: str("p2pPlayer"),
      p2pSecret: str("p2pSecret"),
      hostLocal: (rp["hostLocal"] as? Bool) ?? false,
      creatorDone: (rp["creatorDone"] as? Bool) ?? true,
      look: rp["look"] as? [String: Any],
      lookDone: (rp["lookDone"] as? Bool) ?? true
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
    } else if lowered == "nusabay:look",
              let object = (try? JSONSerialization.jsonObject(with: Data(payload.utf8))) as? [String: Any],
              let source = (object["source"] as? NSNumber)?.intValue, let look = object["look"] as? [String: Any] {
      NusaWorld.shared.lookChanged(source: source, look: look)
    } else if lowered == "chat:addmessage" || lowered == "nusabay:chat" {
      // Mirror server chat into the native scrollback + HUD transcript. The
      // legacy `chat:addMessage` shape nests the real line one level down.
      appendChatLine(json: chatLineJSON(from: payload))
    }
    DispatchQueue.main.async { hudOverlay?.event(name: name, payload: payload) }
  }

  // MARK: - NusaBay HUD overlay

  private static var hudOverlay: NusaHudOverlay?

  /// Main thread, after the engine view exists and before it is presented.
  private static func attachHudOverlay(to root: UIView, account: RoleplayAccount) {
    guard hudOverlay == nil,
          let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return }
    logConfigLock.lock()
    let endpoint = logEndpoint
    logConfigLock.unlock()
    let apiBase = endpoint.hasSuffix("/log/v1") ? String(endpoint.dropLast("/log/v1".count)) : endpoint
    let session = NusaHudOverlay.Session(apiBase: apiBase, token: account.token, lease: account.lease)
    let bases = withState { (engine: engineBase, compat: compatBase) }
    NusaGame.install(engineBase: bases.engine, compatBase: bases.compat, log: { nlog($0) })
    // Other players come from the server, not from GTA's room (server/sync.py).
    NusaWorld.shared.start(apiBase: apiBase, token: account.token, lease: account.lease, log: { nlog($0) })
    guard let overlay = NusaHudOverlay(session: session, liveRoot: support.appendingPathComponent("5rp3/live", isDirectory: true), log: { nlog($0) }) else { return }
    overlay.onOpenChat = { reply in
      composeChat(placeholder: NusaHudOverlay.language == "en" ? "Write a message, or /me /do /ooc" : "Tulis pesan, atau /me /do /ooc") { text in
        if let text = text { reply(text) }
      }
    }
    overlay.onPushToTalk = { down in NusaVoiceTransport.shared.setTx(prox: down, radio: false) }
    overlay.probe = { NusaEngineProbe.sample(engineBase: withState { engineBase }) }
    overlay.engineHud = { engineHudWebView() }
    overlay.onCrouch = { _ = try? callCompat(offset: 0x81790, arg0: 1, arg1: 0, arg2: 0, onMain: true) }
    // A new citizen has no saved look: the HUD opens its appearance editor once they
    // stand in the city. The menu keeps a way back in if they leave it unfinished.
    overlay.needsCreator = !account.lookDone
    if let look = account.look { NusaWorld.shared.setOwnLook(look) }
    // Active flag of the creator global (libgtacompat 0x446008 + 0x2dc, set by
    // compat_OnlineCreatorOpen, cleared by the engine when the player finishes).
    overlay.creatorActive = {
      let compat = withState { compatBase }
      let global = compat + 0x446008
      guard compat != 0, let active = UnsafePointer<UInt8>(bitPattern: global + 0x2dc),
            let result = UnsafePointer<UInt8>(bitPattern: global + 0x2cc) else { return false }
      // A finished result (+0x2cc) also counts as closed, in case the engine keeps +0x2dc set.
      return active.pointee != 0 && result.pointee == 0
    }
    overlay.attach(to: root)
    hudOverlay = overlay
  }

  /// Called for every line of the engine log (background queue).
  private static func handleEngineLogLine(_ line: String) {
    guard let state = NusaEngineLogState.parse(line) else { return }
    DispatchQueue.main.async {
      switch state {
      case .inWorld: hudOverlay?.enterWorld(reason: "engine log")
      case .clock(let h, let m): hudOverlay?.updateClock(h: h, m: m)
      case .player(let live): hudOverlay?.updateLive(live)
      }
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
      if hudOverlay?.showNotice(obj) == true { return }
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
    // After the copy above, so it reads the texts that came with the current pack.
    NusaTextOverrides.apply(nil) { line in nlog(line) }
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
      // The engine's own [p2p] diagnostics ("no UDP socket", "Not joining a session",
      // server lookups) print only when MACPORT_P2P_LOG is set. They reach the
      // uploaded log through the stderr capture.
      "MACPORT_P2P_LOG".withCString { _ = setenv($0, "1", 1) }
      "MACPORT_P2P_LOG_TIME".withCString { _ = setenv($0, "1", 1) }
      // Any value switches these flags on. NO_LAN keeps the engine off Bonjour,
      // which is what raises iOS's Local Network prompt and deactivates the app
      // in the middle of launch.
      "MACPORT_P2P_NO_LAN".withCString { _ = setenv($0, "1", 1) }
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

  private static func readUInt32(at address: UInt) -> UInt32 {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return 0 }
    return ptr.assumingMemoryBound(to: UInt32.self).pointee
  }

  private static func readUInt16(at address: UInt) -> UInt16 {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return 0 }
    return ptr.assumingMemoryBound(to: UInt16.self).pointee
  }

  private static func readUInt8(at address: UInt) -> UInt8 {
    guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return 0 }
    return ptr.assumingMemoryBound(to: UInt8.self).pointee
  }

  /// One-line snapshot of the P2P/online state so a stuck arrival can be
  /// diagnosed from the uploaded log instead of guessing.
  ///
  /// `0x446a04` session state (1 after StartSession), `0x446e48` P2P view state
  /// (3 = "Dalam perjalanan menuju kota…"), `0x446b88` arrived flag,
  /// `0x446e4c` HELLO counter, `0x446e5c` HELLO timer, `0x446e68` host flag,
  /// `0x447088` socket-opened flag, `0x4469d8` node id, `0x446e06` resolved
  /// port, `0x446de0` resolved address struct.
  private static func logP2pState(tag: String) {
    let base = withState { compatBase }
    guard base != 0 else { return }
    let sess = readUInt32(at: base + 0x446a04)
    let state = readUInt32(at: base + 0x446e48)
    let arrived = readUInt8(at: base + 0x446b88)
    let hellos = readUInt32(at: base + 0x446e4c)
    let hostFlag = readUInt8(at: base + 0x446e68)
    let sockOk = readUInt8(at: base + 0x447088)
    let roomLen = Int(readUInt8(at: base + 0x446eff))
    let port = readUInt16(at: base + 0x446e06)
    let addr = (0..<4).map { String(Int(readUInt8(at: base + 0x446de1 + UInt($0)))) }.joined(separator: ".")
    nlog("p2p[\(tag)] session=\(sess) state=\(state) arrived=\(arrived) hellos=\(hellos) host=\(hostFlag) sock=\(sockOk) roomLen=\(roomLen) srv=\(addr):\(port)")
    // The descriptor at 0x446de0 is family byte, address (4 or 16 bytes, maybe
    // IPv4-mapped) and the port at +0x12 (0x446df2). The fields above can read
    // 0.0.0.0:0 even when it is populated, so dump the raw bytes too.
    let descBytes = (0..<0x30).map { String(format: "%02x", readUInt8(at: base + 0x446de0 + UInt($0))) }.joined()
    let descPort = readUInt16(at: base + 0x446df2)
    nlog("p2p[\(tag)] desc=\(descBytes) descPort=\(descPort) joinTargetLen=\(readUInt8(at: base + 0x445568 + 0x17))")
  }

  private static var stderrPipe: Pipe?

  /// Mirror the engine's own NSLog/stderr output into nlog so the `[p2p]` and
  /// loading diagnostics land in nusabay-engine.log and the uploaded log.
  private static func startStderrCapture() {
    guard stderrPipe == nil else { return }
    let pipe = Pipe()
    stderrPipe = pipe
    dup2(pipe.fileHandleForWriting.fileDescriptor, STDERR_FILENO)
    dup2(pipe.fileHandleForWriting.fileDescriptor, STDOUT_FILENO)
    let reader = pipe.fileHandleForReading
    DispatchQueue.global(qos: .background).async {
      var pending = Data()
      while true {
        let chunk = reader.availableData
        if chunk.isEmpty { break }
        pending.append(chunk)
        while let nl = pending.firstIndex(of: 0x0A) {
          let lineData = pending.subdata(in: pending.startIndex..<nl)
          pending.removeSubrange(pending.startIndex...nl)
          if let line = String(data: lineData, encoding: .utf8) {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { nlog("engine: \(trimmed)") }
          }
        }
      }
    }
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
      // `compat_SetOnlineMode` / `ParseTarget` do **not** accept a bare 12-char
      // code: the join target is the full `gtavmp:2.<code>.<payload>` string.
      // Handing them the code alone made `online_session_code` return "" and
      // the engine quietly fell back to hosting a private room, which is the
      // "Dalam perjalanan menuju kota…" hang.
      let host = target.split(separator: ":").first.map(String.init) ?? target
      let port = UInt16(target.split(separator: ":").last.map(String.init) ?? "") ?? 49625
      // `compat_P2pJoin` refuses the target unless the server has already
      // accepted us, so without that the engine opens its own private room.
      let hostLocal = !withState { sharedRoomReady }
      let joinTarget = hostLocal ? "" : p2pJoinTarget(code: sessionCode, host: host, port: port)
      if !target.isEmpty {
        target.withCString { _ = setenv("MACPORT_ONLINE_SERVER", $0, 1) }
        nlog("roleplay: MACPORT_ONLINE_SERVER=\(target)")
        // `LoadProfileLocked` only reads that env var once per process (it
        // returns early when the profile pointer at 0x445e40 is already set),
        // and the engine's boot can load the profile before this point. Push
        // the address through the same setter the engine's own UI uses so the
        // P2P loop always has a server to send its HELLO to.
        _ = setOnlineServer(target)
      }
      if !joinTarget.isEmpty {
        joinTarget.withCString { _ = setenv("MACPORT_ONLINE_CODE", $0, 1) }
        nlog("roleplay: MACPORT_ONLINE_CODE=\(joinTarget)")
      }
      let targetPtr = joinTarget.withCString { strdup($0) }
      defer { if let p = targetPtr { free(p) } }
      let setModeRet = try callCompat(
        offset: 0x175668,
        arg0: 3,
        arg1: targetPtr.map { UInt(bitPattern: $0) } ?? 0,
        arg2: 0,
        onMain: true
      ) // compat_SetOnlineMode(3, join target)
      nlog("roleplay: compat_SetOnlineMode(3) returned=\(setModeRet) joinTargetEmpty=\(joinTarget.isEmpty)")
      // Mark libgtacompat's online/P2P subsystem active before starting the session.
      writeUInt32(1, at: base + 0x3c59f8)
      _ = try callCompat(offset: 0x18bb54, arg0: 0, arg1: 0, arg2: 0, onMain: true)
      if hostLocal {
        // Pre-4f1b098 hosting path: `host=1` makes `p2p_game_session` (`0x1862bc`)
        // take `StartSession(code, host=1, rand)` and open a private room, which is
        // enough for the world, the arrival cinematic and the HTTP RP layer.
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
        // The server-code slot (+0x588) must match the local code, and the join/room
        // code at 0x446b70 is read before the server room code arrives: mirror both.
        if let src = UnsafeRawPointer(bitPattern: base + 0x446a08),
           let dst = UnsafeMutableRawPointer(bitPattern: base + 0x446f90),
           let roomDst = UnsafeMutableRawPointer(bitPattern: base + 0x446b70) {
          dst.copyMemory(from: src, byteCount: 24)
          roomDst.copyMemory(from: src, byteCount: 24)
          nlog("roleplay: hostLocal session code mirrored and room seeded")
        }
        nlog("roleplay: hostLocal private room requested")
      }
      // No forced `compat_OnlineSetSessionInfo` / room-code seeding here: those
      // set `host=1`, which makes `p2p_game_session` (`0x1862bc`) take the
      // `StartSession(..., host=1, ...)` branch and open a private room instead
      // of joining ours. With a valid join target the engine now runs
      // `compat_P2pJoin` (`0x18c8f4`), matches the kind-7 candidate against the
      // server descriptor at `0x446de0`, and calls `StartSession(code, 1, rand)`
      // on the join path, where `MacportJoinUpdate` waits for the server's room.
      let sessState = readUInt32(at: base + 0x446a04)
      let codeLen = Int(readUInt8(at: base + 0x446a1f))
      let roomLen = Int(readUInt8(at: base + 0x446eff))
      let mode = readUInt32(at: base + 0x3c59d8)
      nlog("roleplay: joinTargetLen=\(joinTarget.count) mode=\(mode) active=\(readUInt32(at: base + 0x3c59f8)) sessionState=\(sessState) codeLen=\(codeLen) roomLen=\(roomLen)")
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
    NusaTouchPad.hideCrouchButtonOnce()
    NusaTouchPad.hideReplacedButtonsOnce()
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

  /// `online_set_server(const std::string&)` at libgtacompat va `0x177070`.
  ///
  /// `LoadProfileLocked` reads `MACPORT_ONLINE_SERVER` only once per process —
  /// it returns early at `0x1758e0` when the profile pointer (`0x445e40`) is
  /// already set — and the engine's boot can load the profile before
  /// `activateRoleplay` sets the env. That leaves the community-server string
  /// cached empty, so the P2P loop's `ServerHello` finds no address and returns
  /// without sending; the client never registers and the arrival UI stays on
  /// "Dalam perjalanan menuju kota…".
  ///
  /// This setter is the same one the engine's own UI calls: it assigns the
  /// profile's server string, saves it, and runs `p2p_set_server` (`0x189aa8`)
  /// so the loop resolves the address on its next `TakePending` pass regardless
  /// of load order.
  ///
  /// The argument is a libc++ `std::string` in the alternate layout: 24 bytes,
  /// short form = data in bytes 0..22 and the size in byte 23 (high bit set
  /// means long). Only the short form (<= 22 bytes) is needed for `host:port`.
  @discardableResult
  private static func setOnlineServer(_ target: String) -> Bool {
    let base = withState { compatBase }
    guard base != 0, !target.isEmpty else { return false }
    let bytes = Array(target.utf8)
    guard bytes.count <= 22 else {
      nlog("online_set_server skipped: target too long (\(bytes.count))")
      return false
    }
    var storage = [UInt8](repeating: 0, count: 24)
    for (i, b) in bytes.enumerated() { storage[i] = b }
    storage[23] = UInt8(bytes.count)
    typealias SetServerFn = @convention(c) (UnsafeRawPointer) -> Void
    let fn = unsafeBitCast(base + 0x177070, to: SetServerFn.self)
    storage.withUnsafeBytes { raw in
      if let p = raw.baseAddress { fn(p) }
    }
    nlog("online_set_server -> \(target)")
    return true
  }

  /// Calls `body` with `value` as a libc++ `const std::string&`. The callee must
  /// copy it: the storage is gone when `body` returns.
  private static func withCxxString<R>(_ value: String, _ body: (UnsafeRawPointer) -> R) -> R {
    let count = value.utf8.count
    let bytes = Array(value.utf8) + [0]
    return bytes.withUnsafeBytes { data -> R in
      var rep: (UInt, UInt, UInt) = (0, 0, 0)
      if count > 22 {
        rep = (UInt(bitPattern: data.baseAddress!), UInt(count), UInt(count + 1) | (1 << 63))
      }
      return withUnsafeMutableBytes(of: &rep) { raw -> R in
        if count <= 22 {
          raw.copyBytes(from: data.prefix(count))
          raw[23] = UInt8(count)
        }
        return body(UnsafeRawPointer(raw.baseAddress!))
      }
    }
  }

  /// Sign in to the shared room before the game starts, in the original
  /// launcher's order: `p2p_account_relay` (`0x189a3c`), then
  /// `p2p_server_view` (`0x189e74`) until it says connected. The first view also
  /// starts the P2P thread; without it nothing is sent until ~20 s after
  /// StartGame, which is after the engine's single `compat_P2pJoin` attempt.
  ///
  /// False clears the account again: the engine will not host a private room while it
  /// waits for the account's server.
  private static func connectSharedRoom(base: UInt, account: RoleplayAccount) -> Bool {
    guard !account.hostLocal, base != 0, account.p2pServer.utf8.count >= 23,
          account.p2pPlayer.utf8.count == 16, !account.p2pSecret.isEmpty else {
      nlog("room: private (server did not offer the shared room)")
      return false
    }
    typealias RelayFn = @convention(c) (UnsafeRawPointer, UnsafeRawPointer, UnsafeRawPointer) -> Void
    // P2pServerView is 0x74 bytes and returned through x8. `rusage` (144 bytes)
    // stands in for it: any imported C struct over 16 bytes uses the same register.
    typealias ViewFn = @convention(c) () -> rusage
    typealias DestroyViewFn = @convention(c) (UnsafeMutableRawPointer) -> Void
    let relay = unsafeBitCast(base + 0x189a3c, to: RelayFn.self)
    let serverView = unsafeBitCast(base + 0x189e74, to: ViewFn.self)
    let destroyView = unsafeBitCast(base + 0xd331c, to: DestroyViewFn.self)
    let signIn: (String, String, String) -> Void = { server, player, secret in
      NusaEngineModule.withCxxString(server) { a in
        NusaEngineModule.withCxxString(player) { b in
          NusaEngineModule.withCxxString(secret) { c in relay(a, b, c) }
        }
      }
    }

    nlog("room: joining \(account.p2pServer) as \(account.p2pPlayer)")
    signIn(account.p2pServer, account.p2pPlayer, account.p2pSecret)
    let begin = Date()
    var state: Int32 = 0
    while Date().timeIntervalSince(begin) < 20 {
      var view = serverView()
      state = withUnsafeMutableBytes(of: &view) { raw -> Int32 in
        let value = raw.load(fromByteOffset: 0x48, as: Int32.self)
        destroyView(raw.baseAddress!)
        return value
      }
      // The two values `compat_P2pJoin` checks.
      if state == 2, readUInt8(at: base + 0x44704d) == 1, readUInt32(at: base + 0x446e48) == 3 {
        nlog("room: accepted after \(Int(Date().timeIntervalSince(begin) * 1000)) ms")
        return true
      }
      usleep(200_000)
    }
    nlog("room: no welcome (view=\(state) state=\(readUInt32(at: base + 0x446e48)))")
    logP2pState(tag: "room")
    signIn("", "", "")
    return false
  }

  /// Engine's own base64url encoder, reimplemented byte-for-byte.
  ///
  /// `B64` at libgtacompat va `0x185d5c` walks the input three bytes at a time
  /// through the alphabet at `0x2d2c9f` — `ABC…xyz0123456789-_` — and emits
  /// 4 / 3 / 2 characters for a 3 / 2 / 1 byte tail. There is **no** `=`
  /// padding, so `urlsafe_b64encode(...).rstrip("=")` is the same string.
  /// `ParseTarget` (`0x185810`) decodes with the matching routine, so anything
  /// we hand it must use this exact alphabet.
  private static func encodeP2pPayload(_ bytes: [UInt8]) -> String {
    let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
    var out = ""
    var i = 0
    while i < bytes.count {
      let remaining = bytes.count - i
      let b0 = Int(bytes[i])
      let b1 = remaining > 1 ? Int(bytes[i + 1]) : 0
      let b2 = remaining > 2 ? Int(bytes[i + 2]) : 0
      out.append(alphabet[(b0 >> 2) & 0x3f])
      out.append(alphabet[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0f)])
      if remaining > 1 {
        out.append(alphabet[((b1 & 0x0f) << 2) | ((b2 >> 6) & 0x03)])
      }
      if remaining > 2 {
        out.append(alphabet[b2 & 0x3f])
      }
      i += 3
    }
    return out
  }

  /// Build the string `ParseTarget` actually accepts for a direct join:
  /// `gtavmp:2.<12-char code>.<base64url-nopad payload>`.
  ///
  /// The engine's own `p2p_server_target` (`0x18b914`) produces this shape for
  /// a server it resolved itself: a one-byte candidate count followed by one
  /// record per candidate — `b0` where bit0 selects IPv6 and `b0 >> 1` is the
  /// transport kind, then 4 (or 16) address bytes, then a big-endian port.
  /// `compat_P2pJoin` (`0x18c8f4`) only takes the join path when a candidate
  /// carries **kind 7** and its address/port equal the server descriptor at
  /// `0x446de0`, which is what `p2p_server_target` writes for our server. A raw
  /// 12-char code therefore fails `ParseTarget` outright — that is why
  /// `online_session_code` (`0x176658`) returned an empty string and the client
  /// fell through to hosting its own private room.
  ///
  /// For `13.55.183.221:49625` the payload is `01 0e 0d 37 b7 dd c1 d9`
  /// → `AQ4NN7fdwdk`.
  private static func p2pJoinTarget(code: String, host: String, port: UInt16) -> String {
    let cleanedCode = code.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    let octets = host.split(separator: ".").compactMap { UInt8($0) }
    guard cleanedCode.count == 12, octets.count == 4, port != 0 else {
      nlog("p2pJoinTarget: invalid code/host/port code=\(cleanedCode) host=\(host) port=\(port)")
      return ""
    }
    var payload: [UInt8] = [1]                 // candidate count
    payload.append(0x0e)                       // bit0=0 -> IPv4, kind 7 -> 0x0e
    payload.append(contentsOf: octets)
    payload.append(UInt8(port >> 8))
    payload.append(UInt8(port & 0xff))
    let target = "gtavmp:2.\(cleanedCode).\(encodeP2pPayload(payload))"
    nlog("p2pJoinTarget -> \(target)")
    return target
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

  // MARK: - In-game chat (native overlay + scrollback)

  /// Normalize a server chat payload into `{text, kind, author}`.
  ///
  /// `nusabay:chat` is already flat. The legacy `chat:addMessage` wraps one
  /// dict in `args`, and the dict itself wraps `[label, body]` in `args`, so the
  /// body lives two levels down. Both shapes land here.
  private static func chatLineJSON(from payload: String) -> String {
    guard let data = payload.data(using: .utf8),
          let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return payload
    }
    var text = (obj["display"] as? String) ?? (obj["text"] as? String) ?? ""
    var author = (obj["author"] as? String) ?? ""
    if text.isEmpty, let args = obj["args"] as? [Any], let first = args.first {
      if let inner = first as? [String: Any], let innerArgs = inner["args"] as? [Any] {
        // ["Name [id]", "body"] — the label is the author when we have nothing else.
        if innerArgs.count >= 2 {
          let label = innerArgs[0] as? String ?? ""
          text = innerArgs[1] as? String ?? ""
          if author.isEmpty {
            author = label.split(separator: "[").first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
          }
        } else if let only = innerArgs.first as? String {
          text = only
        }
      } else if let flat = first as? String {
        text = flat
      }
    }
    let kind = (obj["kind"] as? String)?.lowercased() ?? "chat"
    let line: [String: Any] = ["text": text, "kind": kind, "author": author]
    guard let out = try? JSONSerialization.data(withJSONObject: line, options: []),
          let json = String(data: out, encoding: .utf8) else { return payload }
    return json
  }

  /// Decode one JSON line and append it. Accepts either
  /// `{text, kind, author, color}` or a bare string.
  private static func appendChatLine(json payload: String) {
    let data = payload.data(using: .utf8) ?? Data()
    var entry: [String: Any] = [:]
    if let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      entry = obj
    } else if let obj = (try? JSONSerialization.jsonObject(with: data)) as? String {
      entry["text"] = obj
    } else if !payload.isEmpty {
      entry["text"] = payload
    }
    let text = ((entry["text"] as? String) ?? (entry["message"] as? String) ?? "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return }
    let line: [String: Any] = [
      "text": text,
      "kind": ((entry["kind"] as? String) ?? "chat").lowercased(),
      "author": (entry["author"] as? String) ?? "",
      "at": Int(Date().timeIntervalSince1970 * 1000),
    ]
    chatLinesLock.lock()
    chatLines.append(line)
    if chatLines.count > chatLineCap { chatLines.removeFirst(chatLines.count - chatLineCap) }
    let snapshot = chatLines
    chatLinesLock.unlock()
    nlog("chat: \(line["kind"] ?? "chat") \(text.prefix(160))")
    // Keep the native transcript in UserDefaults so a cold relaunch still shows
    // the last few lines before the server resends anything.
    UserDefaults.standard.set(Array(snapshot.suffix(40)), forKey: "nusabay.chatLines")
    // Mirror into the engine's HUD WebView so the transcript is readable while
    // the composer is closed. `cityEvent('chat', line)` appends one line.
    _ = pushCityWebEvent("chat", line)
    DispatchQueue.main.async {
      chatOverlay?.reload(with: snapshot)
    }
  }

  private static func resetChatLines(json payload: String) {
    let data = payload.data(using: .utf8) ?? Data()
    let incoming = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    let normalized: [[String: Any]] = incoming.compactMap { raw in
      let text = ((raw["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !text.isEmpty else { return nil }
      return [
        "text": text,
        "kind": ((raw["kind"] as? String) ?? "chat").lowercased(),
        "author": (raw["author"] as? String) ?? "",
        "at": (raw["at"] as? NSNumber)?.intValue ?? Int(Date().timeIntervalSince1970 * 1000),
      ]
    }
    chatLinesLock.lock()
    chatLines = Array(normalized.suffix(chatLineCap))
    let snapshot = chatLines
    chatLinesLock.unlock()
    _ = pushCityWebEvent("chat", ["replace": true, "lines": snapshot])
    DispatchQueue.main.async { chatOverlay?.reload(with: snapshot) }
  }

  private static func chatLinesSnapshot() -> [[String: Any]] {
    chatLinesLock.lock()
    defer { chatLinesLock.unlock() }
    return chatLines
  }

  /// Push one already-built dictionary to the engine's HUD WebView, if it is
  /// alive and visible. The handle is a field of the city-UI struct: `adrp`
  /// page `0x44c3d0` + `ldr [x19, #0x328]`, so the slot is `0x44c6f8`; the
  /// engine's own `_FiveIndCityAnnounce` (`0x20f31c`) reaches the same view
  /// through `FIWebSend` (`0x20d3bc`), but calling `evaluateJavaScript:` on it
  /// directly skips the dictionary round trip and goes straight to the
  /// `window.cityEvent(name, data)` surface the HUD already exposes.
  ///
  /// Returns false when the engine is not running or the WebView is not
  /// attached, so the caller can skip without guessing.
  @discardableResult
  static func pushCityWebEvent(_ name: String, _ payload: [String: Any]) -> Bool {
    guard withState({ started }), compatBase != 0 else { return false }
    guard let web = engineHudWebView() else { return false }
    // `evaluateJavaScript:completionHandler:` is the WKWebView JS bridge. The
    // HUD's `window.cityEvent(name, data)` is the same surface libgtacompat
    // targets internally, just without the FIWebSend dictionary round trip.
    let data = (try? JSONSerialization.data(withJSONObject: payload, options: [])) ?? Data("{}".utf8)
    let json = String(data: data, encoding: .utf8) ?? "{}"
    let script = "try{window.cityEvent&&window.cityEvent(\(jsString(name)),\(json));}catch(e){}"
    // Chat lines arrive on a background queue; WebKit is main thread only.
    DispatchQueue.main.async { web.evaluateJavaScript(script, completionHandler: nil) }
    return true
  }

  /// The engine's HUD web view (`fiHud`, compat+0x44c328). Nil until the engine is in a
  /// finished network session, because only then does it create the view.
  private static func engineHudWebView() -> WKWebView? {
    let base = withState { compatBase }
    guard base != 0, let raw = UnsafeRawPointer(bitPattern: readUInt(at: base + 0x44c328)) else { return nil }
    return Unmanaged<AnyObject>.fromOpaque(raw).takeUnretainedValue() as? WKWebView
  }

  /// Quote a string for embedding in JavaScript source.
  private static func jsString(_ value: String) -> String {
    var out = "\""
    for ch in value.unicodeScalars {
      switch ch {
      case "\"": out += "\\\""
      case "\\": out += "\\\\"
      case "\n": out += "\\n"
      case "\r": out += "\\r"
      case "\t": out += "\\t"
      default:
        if ch.value < 0x20 {
          out += String(format: "\\u%04x", ch.value)
        } else {
          out.unicodeScalars.append(ch)
        }
      }
    }
    return out + "\""
  }

  private static func presentChatComposer(placeholder: String, promise: Promise) {
    guard withState({ started }) else {
      promise.resolve(["ok": false, "cancelled": true, "reason": "engine-not-started"])
      return
    }
    composeChat(placeholder: placeholder) { text in
      if let text = text {
        promise.resolve(["ok": true, "text": text])
      } else {
        promise.resolve(["ok": false, "cancelled": true])
      }
    }
  }

  /// Shows the text field and calls back once with the line, or nil when cancelled.
  private static func composeChat(placeholder: String, completion: @escaping (String?) -> Void) {
    if let existing = chatOverlay {
      // Drop the previous one without touching its promise: it was already
      // resolved when its owner gave up, and resolving twice is a hard error.
      existing.onSubmit = nil
      existing.onCancel = nil
      existing.dismiss()
      chatOverlay = nil
    }
    let overlay = NusaChatOverlay(placeholder: placeholder, lines: chatLinesSnapshot())
    chatOverlay = overlay
    overlay.onSubmit = { text in
      chatOverlay = nil
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      completion(trimmed.isEmpty ? nil : trimmed)
    }
    overlay.onCancel = {
      chatOverlay = nil
      completion(nil)
    }
    overlay.present(from: topViewController())
  }

  private static func clearChatOverlay() {
    DispatchQueue.main.async {
      chatOverlay?.dismiss()
      chatOverlay = nil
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

  // MARK: - Character creator bridge

  /// `sizeof(MacportOnlineChar)`: `compat_OnlineCreatorOpen` and
  /// `online_creator_get` both memcpy exactly 0x2c4 bytes.
  private static let creatorStructSize = 0x2c4
  private static var creatorOpened = false

  private static func creatorFileURL(create: Bool = false) -> URL? {
    guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
    let dir = docs.appendingPathComponent("Rockstar Games/GTA V/Online", isDirectory: true)
    if create { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
    return dir.appendingPathComponent("character.json")
  }

  private static func readCreatorJson() -> String? {
    guard let url = creatorFileURL(),
          let data = try? Data(contentsOf: url),
          !data.isEmpty, data.count <= 64 * 1024 else { return nil }
    return String(data: data, encoding: .utf8)
  }

  /// An empty string removes character.json, so one character's looks never
  /// leak into the next character that signs in on the same device.
  private static func writeCreatorJson(_ json: String) -> Bool {
    if json.isEmpty {
      if let url = creatorFileURL() { try? FileManager.default.removeItem(at: url) }
      nlog("creator: cleared character.json")
      return true
    }
    guard let url = creatorFileURL(create: true), let data = json.data(using: .utf8),
          !data.isEmpty, data.count <= 64 * 1024 else {
      nlog("creator: write rejected (empty or too large)")
      return false
    }
    do {
      try data.write(to: url, options: .atomic)
      nlog("creator: wrote character.json bytes=\(data.count)")
      return true
    } catch {
      nlog("creator: write failed \(error.localizedDescription)")
      return false
    }
  }

  private static func openCreator(edit: Bool) -> String {
    let base = withState { compatBase }
    guard base != 0 else { return "engine-not-ready" }
    let size = creatorStructSize + 64
    let buf = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 16)
    defer { buf.deallocate() }
    memset(buf, 0, size)
    do {
      // Seed with the character the engine currently holds, so "edit" starts
      // from the present looks. `online_creator_get(MacportOnlineChar*, bool*)`.
      var flag: UInt8 = 0
      try withUnsafeMutablePointer(to: &flag) { flagPtr in
        _ = try callCompat(
          offset: 0x17fa98,
          arg0: UInt(bitPattern: buf),
          arg1: UInt(bitPattern: flagPtr),
          arg2: 0,
          onMain: false
        )
      }
      // `compat_OnlineCreatorOpen(const MacportOnlineChar*, int edit)` copies the
      // struct under the creator lock and raises the "creator active" flag the
      // engine's own UI loop polls, so the buffer can be freed on return.
      _ = try callCompat(
        offset: 0x17f82c,
        arg0: UInt(bitPattern: buf),
        arg1: edit ? 1 : 0,
        arg2: 0,
        onMain: false
      )
      withState { creatorOpened = true }
      nlog("creator: opened edit=\(edit)")
      return "opened"
    } catch {
      nlog("creator: open failed \(error.localizedDescription)")
      return "error: \(error.localizedDescription)"
    }
  }

  // MARK: - Engine run.log mirror

  private static var runLogMirror: RunLogMirror?

  /// The engine prints everything (Metal errors, [p2p], arrival, crashes) to
  /// Documents/Logs/run.log, which is hard to get off a phone. Forward the useful
  /// lines to the server log for ten minutes after launch.
  private static func startRunLogMirror() {
    guard runLogMirror == nil,
          let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
    let mirror = RunLogMirror(
      url: docs.appendingPathComponent("Logs/run.log"),
      observe: { line in handleEngineLogLine(line) },
      log: { line in nlog(line) }
    )
    runLogMirror = mirror
    mirror.start()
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
      // Empty from the app: settings.xml belongs to the game, which saves the player's graphics there.
      if !xml.isEmpty { try xml.write(to: dir.appendingPathComponent("settings.xml"), atomically: true, encoding: .utf8) }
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

  /// Engine's full-screen Metal view controller, kept weak so the lifecycle
  /// observer can check whether the view is still attached to a window.
  private static weak var engineViewController: UIViewController?
  private static var lifecycleObservers: [NSObjectProtocol] = []

  /// Log every app/scene phase change and recover the engine view when the app
  /// comes back. iOS refuses GPU work while the scene is not foreground-active
  /// ("Insufficient Permission (to submit GPU work from background)"), which
  /// left the game with sound but a black screen. The log now shows exactly when
  /// that happens, and returning to active re-asserts landscape and checks that
  /// the engine view is still in a window.
  private static func observeAppLifecycle() {
    guard lifecycleObservers.isEmpty else { return }
    let nc = NotificationCenter.default
    let events: [(Notification.Name, String)] = [
      (UIApplication.willResignActiveNotification, "app.willResignActive"),
      (UIApplication.didEnterBackgroundNotification, "app.didEnterBackground"),
      (UIApplication.willEnterForegroundNotification, "app.willEnterForeground"),
      (UIApplication.didBecomeActiveNotification, "app.didBecomeActive"),
      (UIScene.willDeactivateNotification, "scene.willDeactivate"),
      (UIScene.didEnterBackgroundNotification, "scene.didEnterBackground"),
      (UIScene.willEnterForegroundNotification, "scene.willEnterForeground"),
      (UIScene.didActivateNotification, "scene.didActivate"),
    ]
    for (name, tag) in events {
      let token = nc.addObserver(forName: name, object: nil, queue: .main) { _ in
        let attached = engineViewController?.view.window != nil
        nlog("lifecycle: \(tag) engineViewAttached=\(attached)")
        if tag == "app.didBecomeActive" || tag == "scene.didActivate" {
          forceLandscape()
          if !attached, let vc = engineViewController, let top = topViewController(), vc.presentingViewController == nil {
            nlog("lifecycle: engine view detached while active; re-presenting")
            top.present(vc, animated: false) { nlog("lifecycle: re-present completion") }
          }
        }
      }
      lifecycleObservers.append(token)
    }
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
      engineViewController = engineVC
      observeAppLifecycle()
      nlog("ui: loadView ok")
      let account = withState { pendingAccount }
      setupWindowAndHud(bases: bases, top: top)
      activateRoleplay(bases: bases, account: account)

      runCompatHooks(preStart, phase: "preStart")
      let startGame = unsafeBitCast(bases.compat + 0x233ae0, to: StartGameFn.self)
      nlog("ui: calling StartGame")
      startGame()
      nlog("ui: StartGame returned")
      logP2pState(tag: "postStart")
      // Dense P2P sampling: a join that never opens its socket shows up as
      // sock=0 in the first seconds, so the log must not skip that window.
      for delay in [1.0, 2.0, 4.0, 8.0, 15.0, 20.0, 30.0, 45.0, 60.0] {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
          logP2pState(tag: "t+\(Int(delay))s")
        }
      }
      runCompatHooks(postStart, phase: "postStart")
      attachHudOverlay(to: engineVC.view, account: account)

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

// MARK: - Native chat overlay

/// Minimal chat presenter drawn over the engine view. The WebView HUD owns the
/// text field and the transcript; this exists so the RN `openChat` call can
/// raise a real first-responder text field with the system keyboard and hand
/// the submitted line back to JS, which forwards it to the RP server as
/// `chat:message`.
///
/// Deliberately built from UIKit only: no WKWebView, no storyboard, no
/// autolayout constraints against the engine view, so it cannot interfere with
/// `MacwinViewController`'s presentation or the touch pad.
final class NusaChatOverlay: UIView, UITextFieldDelegate {
  var onSubmit: ((String) -> Void)?
  var onCancel: (() -> Void)?

  private let backdrop = UIView()
  private let panel = UIView()
  private let transcript = UITextView()
  private let field = UITextField()
  private var lines: [[String: Any]]
  private var finished = false
  private var hint: UILabel?

  init(placeholder: String, lines: [[String: Any]]) {
    self.lines = lines
    super.init(frame: .zero)
    build(placeholder: placeholder)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  // MARK: Layout

  private func build(placeholder: String) {
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    backgroundColor = .clear

    backdrop.backgroundColor = UIColor(white: 0, alpha: 0.45)
    backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    backdrop.isUserInteractionEnabled = true
    backdrop.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(cancelTapped)))
    addSubview(backdrop)

    panel.backgroundColor = UIColor(red: 13.0 / 255.0, green: 24.0 / 255.0, blue: 40.0 / 255.0, alpha: 0.98)
    panel.layer.cornerRadius = 12
    panel.layer.borderWidth = 0.5
    panel.layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor
    addSubview(panel)

    transcript.backgroundColor = UIColor(red: 6.0 / 255.0, green: 12.0 / 255.0, blue: 21.0 / 255.0, alpha: 0.9)
    transcript.isEditable = false
    transcript.isScrollEnabled = true
    transcript.showsVerticalScrollIndicator = true
    transcript.textContainerInset = UIEdgeInsets(top: 6, left: 8, bottom: 6, right: 8)
    transcript.layer.cornerRadius = 8
    panel.addSubview(transcript)

    field.backgroundColor = UIColor(red: 6.0 / 255.0, green: 12.0 / 255.0, blue: 21.0 / 255.0, alpha: 1)
    field.textColor = .white
    field.tintColor = UIColor(red: 0.44, green: 0.89, blue: 1.0, alpha: 1)
    field.font = UIFont.monospacedSystemFont(ofSize: 13, weight: .regular)
    field.attributedPlaceholder = NSAttributedString(
      string: placeholder.isEmpty ? "Tulis pesan atau /perintah" : placeholder,
      attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1)]
    )
    field.returnKeyType = .send
    field.autocapitalizationType = .sentences
    field.autocorrectionType = .no
    field.spellCheckingType = .no
    field.enablesReturnKeyAutomatically = false
    field.borderStyle = .none
    field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 1))
    field.leftViewMode = .always
    field.layer.cornerRadius = 8
    field.layer.borderWidth = 0.5
    field.layer.borderColor = UIColor(red: 0.44, green: 0.89, blue: 1.0, alpha: 0.5).cgColor
    field.delegate = self
    panel.addSubview(field)

    let hint = UILabel()
    hint.text = "ENTER kirim  ·  ESC tutup"
    hint.font = UIFont.monospacedSystemFont(ofSize: 10, weight: .medium)
    hint.textColor = UIColor(white: 0.5, alpha: 1)
    panel.addSubview(hint)
    self.hint = hint

    reload(with: lines)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    backdrop.frame = bounds

    // Chat sits in the lower third: close to the thumbs, clear of the radar
    // band on the left and the readouts on the right.
    let inset: CGFloat = 16
    let width = min(bounds.width - inset * 2, 720)
    let height = min(bounds.height * 0.46, 320)
    let originX = (bounds.width - width) / 2
    let originY = bounds.height - height - max(inset, bounds.height * 0.10)
    panel.frame = CGRect(x: originX, y: originY, width: width, height: height)

    let pad: CGFloat = 10
    let hintHeight: CGFloat = 14
    let fieldHeight: CGFloat = 34
    let fieldY = panel.bounds.height - pad - fieldHeight
    field.frame = CGRect(x: pad, y: fieldY, width: panel.bounds.width - pad * 2, height: fieldHeight)
    transcript.frame = CGRect(x: pad, y: pad, width: panel.bounds.width - pad * 2,
                              height: max(0, fieldY - pad - hintHeight))
    if let hint = hint {
      hint.frame = CGRect(x: pad + 2, y: fieldY + fieldHeight + 2,
                          width: panel.bounds.width - pad * 2, height: hintHeight)
    }
  }

  // MARK: Presentation

  func present(from host: UIViewController?) {
    guard let host, let container = host.view ?? host.viewIfLoaded else { return }
    frame = container.bounds
    container.addSubview(self)
    alpha = 0
    panel.transform = CGAffineTransform(translationX: 0, y: 24)
    UIView.animate(withDuration: 0.16, delay: 0, options: [.curveEaseOut]) {
      self.alpha = 1
      self.panel.transform = .identity
    } completion: { _ in
      self.field.becomeFirstResponder()
    }
  }

  func dismiss() {
    finish(cancelled: true)
    field.resignFirstResponder()
    // The overlay may never have been attached (dismissed before present); in
    // that case there is nothing to animate away.
    guard superview != nil else { return }
    UIView.animate(withDuration: 0.12, delay: 0, options: [.curveEaseIn]) {
      self.alpha = 0
    } completion: { _ in
      self.removeFromSuperview()
    }
  }

  private func finish(cancelled: Bool, text: String = "") {
    guard !finished else { return }
    finished = true
    if cancelled { onCancel?() } else { onSubmit?(text) }
  }

  // MARK: Content

  func reload(with lines: [[String: Any]]) {
    self.lines = lines
    let rendered = NSMutableAttributedString()
    for line in lines.suffix(80) {
      let kind = (line["kind"] as? String) ?? "chat"
      let author = (line["author"] as? String) ?? ""
      let text = (line["text"] as? String) ?? ""
      let prefix: String
      switch kind {
      case "me": prefix = "* \(author.isEmpty ? "Seseorang" : author) "
      case "do": prefix = "> "
      case "ooc": prefix = "((\(author.isEmpty ? "" : author + ": ")\(text)))"
      case "system": prefix = "» "
      case "command": prefix = "⌘ "
      default: prefix = author.isEmpty ? "" : "\(author): "
      }
      // `ooc` already carries its author and parentheses inside the prefix, and
      // `do` has no body beyond the prefix, so both append nothing.
      let body = (kind == "do" || kind == "ooc") ? "" : text
      let full = prefix + body + "\n"
      rendered.append(NSAttributedString(string: full, attributes: [
        .font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular),
        .foregroundColor: color(for: kind),
      ]))
    }
    transcript.attributedText = rendered
    if rendered.length > 0 {
      transcript.scrollRangeToVisible(NSRange(location: rendered.length - 1, length: 1))
    }
  }

  private func color(for kind: String) -> UIColor {
    switch kind {
    case "me": return UIColor(red: 1.0, green: 0.75, blue: 0.42, alpha: 1)
    case "do": return UIColor(red: 0.69, green: 0.61, blue: 1.0, alpha: 1)
    case "ooc": return UIColor(white: 0.62, alpha: 1)
    case "system": return UIColor(red: 0.44, green: 0.89, blue: 1.0, alpha: 1)
    case "command": return UIColor(red: 0.62, green: 1.0, blue: 0.55, alpha: 1)
    default: return UIColor(white: 0.88, alpha: 1)
    }
  }

  // MARK: Actions

  @objc private func cancelTapped() {
    finish(cancelled: true)
    dismiss()
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    let text = (textField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    textField.text = ""
    if text.isEmpty {
      finish(cancelled: true)
    } else {
      finish(cancelled: false, text: text)
    }
    dismiss()
    return true
  }

  override var keyCommands: [UIKeyCommand]? {
    [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(cancelTapped))]
  }
}

/// Tails the engine's own log file and forwards the interesting lines. The first
/// 80 lines always go (boot environment), later ones only when they look relevant,
/// at most 40 per tick, so a chatty engine cannot flood the server. `observe` sees
/// every line for as long as the app runs (player position, in-game clock).
private final class RunLogMirror {
  private let url: URL
  private let observe: (String) -> Void
  private let log: (String) -> Void
  private let queue = DispatchQueue(label: "nusabay.runlog", qos: .utility)
  private let started = Date()
  private var offset: UInt64 = 0
  private var sent = 0
  private let interesting = try! NSRegularExpression(
    pattern: "p2p|error|fail|metal|gpu|arriv|spawn|crash|exception|assert|abort|signal|session|server|join|hello|shader|exit|teardown|permission|timeout|sandbox|character|touch|placements",
    options: [.caseInsensitive]
  )

  init(url: URL, observe: @escaping (String) -> Void, log: @escaping (String) -> Void) {
    self.url = url
    self.observe = observe
    self.log = log
  }

  func start() {
    queue.asyncAfter(deadline: .now() + 2) { self.tick() }
  }

  private func tick() {
    let forwarding = Date().timeIntervalSince(started) < 600
    if let handle = try? FileHandle(forReadingFrom: url) {
      defer { try? handle.close() }
      let size = (try? handle.seekToEnd()) ?? 0
      if size < offset { offset = 0 }   // the engine rotated the file
      if size > offset {
        try? handle.seek(toOffset: offset)
        let data = (try? handle.read(upToCount: 96 * 1024)) ?? Data()
        offset += UInt64(data.count)
        let text = String(decoding: data, as: UTF8.self)
        var posted = 0
        for raw in text.split(separator: "\n") {
          let line = String(raw).trimmingCharacters(in: .whitespacesAndNewlines)
          if line.isEmpty { continue }
          observe(line)
          // DHT chatter alone would use up the whole budget.
          if !forwarding || posted >= 40 || line.contains("[p2p] DHT") { continue }
          let range = NSRange(line.startIndex..., in: line)
          if sent < 80 || interesting.firstMatch(in: line, options: [], range: range) != nil {
            log("run.log: " + String(line.prefix(260)))
            posted += 1
            sent += 1
          }
        }
      }
    }
    queue.asyncAfter(deadline: .now() + 2) { self.tick() }
  }
}
