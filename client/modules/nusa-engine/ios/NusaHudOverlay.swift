import Foundation
import UIKit
import WebKit

/// Our own in-game HUD: a transparent web page above the game.
///
/// The engine's HUD page is only drawn when native posts `/presence`, which it never
/// does in our launch flow, so vitals, money, chat, voice and job progress had no
/// home. This view loads `roleplay-loading/nusa-hud/` (streamed from the server pack,
/// so the design changes without a new IPA), polls `/api/game-account/hud` and relays
/// button presses to `/api/game-account/action`. See reports/HUD-CONTRACT.md.
final class NusaHudOverlay: NSObject, WKScriptMessageHandler {
  struct Session {
    let apiBase: String
    let token: String
    let lease: String
  }

  /// Last player state read from the engine. The server validates it (anti-cheat).
  struct LiveState {
    var x: Double
    var y: Double
    var z: Double
    var heading: Double
    /// Raw engine health, 100 (dead) to 200 for a freemode ped.
    var health: Double
    var at: Date
    var maxHealth: Double = 200
    /// Metres per second, nil when unknown.
    var speed: Double?
    var inVehicle: Bool = false
  }

  private static let handlerName = "nusaHud"
  private static let layoutKey = "nusaHudLayout"
  private static let languageKey = "nusaLanguage"

  private let session: Session
  private let pageURL: URL
  private let readRoot: URL
  private let log: (String) -> Void
  /// Opens the native text field; the closure receives the typed line.
  var onOpenChat: ((@escaping (String) -> Void) -> Void)?
  /// A new citizen: the character has no saved look yet, so the editor opens by itself.
  var needsCreator = false
  private var creatorAsked = false
  /// The engine's creator is on screen; the HUD steps aside like for the control editor.
  var creatorActive: (() -> Bool)?
  private var creating = false
  var onPushToTalk: ((Bool) -> Void)?
  /// Reads the engine's live state; nil until the player is in the world.
  var probe: (() -> NusaEngineProbe.Sample?)?
  /// The engine's own HUD web view, hidden while ours is up so nothing shows twice.
  var engineHud: (() -> UIView?)?
  /// Taps the engine's crouch input.
  var onCrouch: (() -> Void)?

  private var web: PassthroughWebView?
  private var timer: Timer?
  private var sceneTimer: Timer?
  private var pad: NusaTouchPad?
  private var scene = NusaTouchPad.Scene()
  private var pageShowsNotices = false
  private var zones: NusaZones?
  private var lastPose = ""
  private var polling = false
  private var pageReady = false
  private var inWorld = false
  private var failures = 0
  private var skipUntil = Date.distantPast
  private var lastStatus = 0
  private var live: LiveState?
  private var gameClock: (h: Int, m: Int)?
  private var lastProbe: (sample: NusaEngineProbe.Sample, at: Date)?
  private var lastSpeed: Double?
  private var probeHits = 0
  private let http: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.timeoutIntervalForRequest = 8
    c.waitsForConnectivity = false
    return URLSession(configuration: c)
  }()

  init?(session: Session, liveRoot: URL, log: @escaping (String) -> Void) {
    // The folder above the page: the menu's map uses the shared street-map pictures.
    let root = liveRoot.appendingPathComponent("roleplay-loading", isDirectory: true)
    let page = root.appendingPathComponent("nusa-hud/index.html")
    guard !session.lease.isEmpty, !session.apiBase.isEmpty else {
      log("nusahud: no session, HUD off")
      return nil
    }
    guard FileManager.default.fileExists(atPath: page.path) else {
      log("nusahud: page missing, resource pack is older than the HUD")
      return nil
    }
    self.session = session
    self.pageURL = page
    self.readRoot = root
    self.log = log
    super.init()
    guard NusaGame.isInstalled else { return }
    zones = NusaZones(folder: liveRoot.deletingLastPathComponent().appendingPathComponent("zones", isDirectory: true),
                      request: { [weak self] in self?.request($0, body: nil) },
                      report: { [weak self] in
                        guard let self = self, let text = self.json($0) else { return }
                        self.run("NusaHUD.download(\(text))")
                      }, log: log)
  }

  // MARK: - Lifetime (main thread)

  /// Adds the hidden page. It appears once the player is in the world.
  func attach(to root: UIView) {
    guard web == nil else { return }
    let config = WKWebViewConfiguration()
    config.userContentController.add(WeakHandler(self), name: NusaHudOverlay.handlerName)
    let view = PassthroughWebView(frame: root.bounds, configuration: config)
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.backgroundColor = .clear
    view.scrollView.isScrollEnabled = false
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.isHidden = true
    root.addSubview(view)
    web = view
    // Stamina, armour and air come from the game itself (NusaWorld's script).
    NusaWorld.shared.onBody = { [weak self] stamina, armor, air in
      DispatchQueue.main.async {
        guard let self = self, self.pageReady else { return }
        var body: [String: Any] = ["stamina": Int(stamina.rounded()), "armor": Int(armor.rounded())]
        if let air = air { body["air"] = Int(air.rounded()) }
        guard let text = self.json(body) else { return }
        self.run("NusaHUD.body&&NusaHUD.body(\(text))")
      }
    }
    // Floating buttons: where each nearby interaction point is on screen.
    NusaWorld.shared.onPrompts = { [weak self] list in
      guard let self = self, self.pageReady, let text = self.json(["points": list]) else { return }
      self.run("NusaHUD.prompts&&NusaHUD.prompts(\(text).points)")
    }
    _ = view.loadFileURL(pageURL, allowingReadAccessTo: readRoot)
    let t = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in self?.tick() }
    RunLoop.main.add(t, forMode: .common)
    timer = t
    let s = Timer(timeInterval: 0.15, repeats: true) { [weak self] _ in self?.watchScene() }
    RunLoop.main.add(s, forMode: .common)
    sceneTimer = s
    log("nusahud: attached")
    // The world marker comes from the engine log; do not depend on it forever.
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.enterWorld(reason: "timeout") }
  }

  func enterWorld(reason: String) {
    guard !inWorld else { return }
    inWorld = true
    log("nusahud: shown (\(reason))")
    showIfReady()
    // The engine reads its own profile while it loads; check a little later.
    DispatchQueue.main.asyncAfter(deadline: .now() + 4) { NusaGame.restorePrefs() }
  }

  private func showIfReady() {
    guard inWorld, pageReady, let view = web, view.isHidden, let root = view.superview else { return }
    // Above the engine's touch pad, or it would swallow our buttons; below anything
    // the engine opens later (spawn picker, phone, pause).
    if let pad = root.subviews.last(where: { NSStringFromClass(type(of: $0)).contains("TCOverlay") }) {
      root.insertSubview(view, aboveSubview: pad)
    } else {
      root.bringSubviewToFront(view)
    }
    view.isHidden = false
    if needsCreator, !creatorAsked {
      creatorAsked = true
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
        guard let self = self, self.needsCreator else { return }
        self.log("nusahud: new citizen, opening the appearance editor")
        self.run("NusaHUD.openEditor&&NusaHUD.openEditor({mode:'create'})")
      }
    }
  }

  /// The page blurs while the game's own menu is open and leaves while its control
  /// editor is, so neither is ever covered.
  private func watchScene() {
    guard let root = web?.superview else { return }
    if pad == nil || pad?.view == nil {
      pad = NusaTouchPad(in: root, onCrouch: { [weak self] in self?.onCrouch?() }, onJump: { NusaWorld.shared.requestJump() })
      if pad != nil { log("nusahud: touch pad found, double tap crouch and sprint jump on") }
    }
    pad?.hideKeyboardButton()
    sendPose()
    let nowCreating = creatorActive?() ?? false
    let now = pad?.scene ?? scene
    guard now != scene || nowCreating != creating else { return }
    if nowCreating != creating { log("nusahud: creator \(nowCreating ? "open" : "closed")") }
    scene = now
    creating = nowCreating
    if pageReady { sendScene() }
  }

  /// Compass and map follow the player without waiting for the server.
  private func sendPose() {
    guard inWorld, pageReady, !scene.menu, !scene.editing, let s = probe?() else { return }
    let text = String(format: "{x:%.1f,y:%.1f,heading:%.1f}", locale: Locale(identifier: "en_US_POSIX"), s.x, s.y, s.heading)
    guard text != lastPose else { return }
    lastPose = text
    run("NusaHUD.pose(\(text))")
  }

  private func sendSettings() {
    guard let text = json(NusaGame.values()) else { return }
    run("NusaHUD.settings(\(text))")
  }

  private func sendScene() {
    run("NusaHUD.scene({menu:\(scene.menu),away:\(scene.editing || creating)})")
  }

  /// False when this page cannot draw notices, so the caller shows its own banner.
  func showNotice(_ payload: [String: Any]) -> Bool {
    guard pageShowsNotices, let view = web, !view.isHidden, !scene.menu, !scene.editing,
          let text = json(payload) else { return false }
    run("NusaHUD.notice(\(text))")
    return true
  }

  /// From the engine log, only used when the direct read does not work.
  func updateLive(_ state: LiveState) {
    if probeHits == 0 { live = state }
  }
  func updateClock(h: Int, m: Int) { gameClock = (h, m) }

  // MARK: - Native to page

  func event(name: String, payload: String) {
    guard pageReady else { return }
    let data = Data(payload.utf8)
    let object = (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) ?? [String: Any]()
    guard let args = json([name, object]) else { return }
    run("NusaHUD.event.apply(null,\(args))")
  }

  private func run(_ js: String) {
    web?.evaluateJavaScript("try{window.NusaHUD&&\(js)}catch(e){}", completionHandler: nil)
  }

  /// JSON is a safe JavaScript literal apart from the two line separators.
  private func json(_ value: Any) -> String? {
    guard JSONSerialization.isValidJSONObject(value),
          let data = try? JSONSerialization.data(withJSONObject: value),
          let text = String(data: data, encoding: .utf8) else { return nil }
    return text.replacingOccurrences(of: "\u{2028}", with: "\\u2028")
      .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
  }

  // MARK: - Device info (menu: Umum > Info perangkat)

  private var lastFrames: (count: UInt64, at: TimeInterval)?

  /// Once a second: game frame rate, the phone's heat level and its model name.
  /// iOS gives apps a heat level (`thermalState`), not degrees, so that is what is shown.
  private func sendPerf() {
    guard pageReady else { return }
    let now = ProcessInfo.processInfo.systemUptime
    var fps: Any = NSNull()
    if let count = NusaWorld.shared.frameCount() {
      if let last = lastFrames, count >= last.count, now - last.at > 0.2 {
        fps = Int((Double(count - last.count) / (now - last.at)).rounded())
      }
      lastFrames = (count, now)
    }
    let heat: Int
    switch ProcessInfo.processInfo.thermalState {
    case .nominal: heat = 0
    case .fair: heat = 1
    case .serious: heat = 2
    case .critical: heat = 3
    @unknown default: heat = 0
    }
    guard let text = json(["fps": fps, "heat": heat, "device": NusaHudOverlay.deviceName]) else { return }
    run("NusaHUD.perf(\(text))")
  }

  static let deviceName: String = {
    var info = utsname()
    uname(&info)
    let id = withUnsafeBytes(of: &info.machine) { raw in
      String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
    }
    let names: [String: String] = [
      "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max",
      "iPhone12,8": "iPhone SE (2nd gen)", "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12",
      "iPhone13,3": "iPhone 12 Pro", "iPhone13,4": "iPhone 12 Pro Max", "iPhone14,4": "iPhone 13 mini",
      "iPhone14,5": "iPhone 13", "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max",
      "iPhone14,6": "iPhone SE (3rd gen)", "iPhone14,7": "iPhone 14", "iPhone14,8": "iPhone 14 Plus",
      "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max", "iPhone15,4": "iPhone 15",
      "iPhone15,5": "iPhone 15 Plus", "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max",
      "iPhone17,1": "iPhone 16 Pro", "iPhone17,2": "iPhone 16 Pro Max", "iPhone17,3": "iPhone 16",
      "iPhone17,4": "iPhone 16 Plus", "iPhone17,5": "iPhone 16e",
    ]
    return names[id] ?? id
  }()

  // MARK: - Server

  private func request(_ path: String, body: [String: Any]?) -> URLRequest? {
    guard let url = URL(string: session.apiBase + "/api/game-account/" + path) else { return nil }
    var req = URLRequest(url: url)
    req.httpMethod = body == nil ? "GET" : "POST"
    if !session.token.isEmpty { req.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization") }
    req.setValue(session.lease, forHTTPHeaderField: "X-Session-Lease")
    if let body = body {
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    }
    return req
  }

  private func tick() {
    readEngine()
    sendPerf()
    // `isHidden`, not alpha: the engine checks it and then draws notices natively.
    if inWorld, let native = engineHud?(), !native.isHidden { native.isHidden = true }
    poll()
  }

  private func readEngine() {
    guard let s = probe?() else { return }
    let now = Date()
    var speed: Double?
    if let last = lastProbe {
      let dt = now.timeIntervalSince(last.at)
      let dx = s.x - last.sample.x, dy = s.y - last.sample.y, dz = s.z - last.sample.z
      let metres = (dx * dx + dy * dy + dz * dz).squareRoot()
      // A respawn or teleport is not speed.
      if dt > 0.2, dt < 5, metres / dt < 120 { speed = metres / dt }
    }
    lastProbe = (s, now)
    lastSpeed = speed
    probeHits += 1
    if probeHits == 1 { log("nusahud: engine state readable at \(Int(s.x)), \(Int(s.y)), \(Int(s.z)) hp \(Int(s.health))/\(Int(s.maxHealth))") }
    if probeHits == 3 { enterWorld(reason: "engine state") }
    if let c = s.clock { gameClock = c }
    if inWorld { zones?.player(x: s.x, y: s.y) }
    live = LiveState(x: s.x, y: s.y, z: s.z, heading: s.heading, health: s.health, at: now,
                     maxHealth: s.maxHealth, speed: speed, inVehicle: s.inVehicle)
  }

  /// GTA counts a ped as dead at 100, so 100...200 is the usable range.
  private func healthPercent(_ value: Double, max top: Double) -> Double {
    guard top > 100 else { return top > 0 ? Swift.max(0, min(100, value * 100 / top)) : 100 }
    return Swift.max(0, min(100, (value - 100) * 100 / (top - 100)))
  }

  private func poll() {
    guard !polling, pageReady, Date() >= skipUntil,
          UIApplication.shared.applicationState == .active else { return }
    var body: [String: Any]?
    if let s = live, Date().timeIntervalSince(s.at) < 5 {
      var report: [String: Any] = ["lease": session.lease, "x": s.x, "y": s.y, "z": s.z, "heading": s.heading,
                                   "hp": healthPercent(s.health, max: s.maxHealth), "maxHp": 100, "inVehicle": s.inVehicle]
      if let v = s.speed { report["speed"] = v }
      body = report
      live = nil   // each reading is reported once
    }
    guard let req = request("hud", body: body) else { return }
    polling = true
    http.dataTask(with: req) { [weak self] data, response, _ in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      let object = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
      DispatchQueue.main.async { self?.received(status: status, state: object) }
    }.resume()
  }

  private func received(status: Int, state: [String: Any]?) {
    polling = false
    if status != lastStatus {
      lastStatus = status
      log("nusahud: poll status=\(status)")
    }
    guard status == 200, var state = state else {
      failures += 1
      // 1 s, 2 s, 4 s ... capped, so an old server or a dead link is not hammered.
      skipUntil = Date().addingTimeInterval(min(15, pow(2, Double(min(failures, 4)))))
      return
    }
    failures = 0
    if let last = lastProbe, healthPercent(last.sample.health, max: last.sample.maxHealth) <= 0,
       var vitals = state["vitals"] as? [String: Any] {
      vitals["health"] = 0
      state["vitals"] = vitals
    }
    if let c = gameClock { state["clock"] = ["h": c.h, "m": c.m] }
    // The server only knows owned cars; show speed in any car the player is driving.
    if !(state["vehicle"] is [String: Any]), let last = lastProbe, last.sample.inVehicle, Date().timeIntervalSince(last.at) < 3 {
      state["vehicle"] = ["kmh": (lastSpeed ?? 0) * 3.6]
    }
    if let world = state["world"] as? [String: Any] { NusaWorld.shared.setWorld(world) }
    if let text = json(state) { run("NusaHUD.update(\(text))") }
  }

  /// `/admin`: the panel is loaded from the server, so an edit there shows next time.
  private func openAdmin() {
    let stamp = Int(Date().timeIntervalSince1970 * 1000)
    let url = session.apiBase + "/api/game-account/ui/admin/index.html?t=\(stamp)"
    guard url.hasPrefix("http"), let arg = json(["url": url]) else { return }
    log("nusahud: opening the admin panel")
    run("NusaHUD.openAdmin&&NusaHUD.openAdmin((\(arg)).url)")
  }

  func sendAction(_ action: String, payload: [String: Any], completion: @escaping ([String: Any]) -> Void) {
    var body = payload
    body["lease"] = session.lease
    body["action"] = action
    guard let req = request("action", body: body) else {
      completion(["ok": false, "error": "Alamat server tidak valid."])
      return
    }
    http.dataTask(with: req) { [weak self] data, response, error in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      var result = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
      if error != nil || status == 0 {
        result = ["ok": false, "error": "Tidak ada koneksi ke server."]
      } else if status != 200 {
        // Human sentences pass through; machine codes such as `action_rate_limited` do not.
        let raw = result["error"] as? String ?? ""
        let text = status == 429 ? "Terlalu cepat. Tunggu sebentar."
          : raw.contains(" ") ? raw : "Permintaan ditolak server (\(status))."
        result = ["ok": false, "error": text]
      } else if result["ok"] == nil {
        result["ok"] = true
      }
      DispatchQueue.main.async {
        if status == 200 { self?.skipUntil = .distantPast }
        completion(result)
      }
    }.resume()
  }

  // MARK: - Page to native

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
    switch type {
    case "ready":
      pageReady = true
      pageShowsNotices = (body["notices"] as? NSNumber)?.boolValue ?? false
      let language = NusaHudOverlay.language.map { ",language:'\($0)'" } ?? ""
      let can = "{controls:\(pad != nil),settings:\(NusaGame.isInstalled),places:true,perf:true,creator:\(needsCreator)\(language)}"
      lastPose = ""
      run("NusaHUD.restore(\(UserDefaults.standard.string(forKey: NusaHudOverlay.layoutKey) ?? "null"),\(can))")
      sendScene()
      showIfReady()
      poll()
    case "hit":
      let rects = (body["rects"] as? [[NSNumber]]) ?? []
      web?.hitRects = rects.compactMap { r in
        r.count == 4 ? CGRect(x: r[0].doubleValue, y: r[1].doubleValue, width: r[2].doubleValue, height: r[3].doubleValue) : nil
      }
    case "ptt":
      onPushToTalk?((body["down"] as? NSNumber)?.boolValue ?? false)
    case "openChat":
      onOpenChat? { [weak self] text in
        self?.sendAction("chat:message", payload: ["text": text]) { result in
          guard let self = self else { return }
          if (result["ok"] as? NSNumber)?.boolValue == true, result["open"] as? String == "admin" {
            self.openAdmin()
          } else if (result["ok"] as? NSNumber)?.boolValue == true {
            // The server fans the line out too; the page shows a repeated line once.
            if let line = result["chat"] as? [String: Any], let args = self.json(["nusabay:chat", line]) {
              self.run("NusaHUD.event.apply(null,\(args))")
            }
          } else {
            let line: [String: Any] = ["kind": "error", "text": result["error"] as? String ?? "Pesan gagal dikirim."]
            if let args = self.json(["nusabay:chat", line]) { self.run("NusaHUD.event.apply(null,\(args))") }
          }
        }
      }
    case "layout":
      // Kept outside the web view: iOS may clear a page's own storage.
      guard let value = body["value"] as? [String: Any], let text = json(value), text.utf8.count < 8192 else { return }
      UserDefaults.standard.set(text, forKey: NusaHudOverlay.layoutKey)
      log("nusahud: layout saved, \(value.count) part(s) changed")
    case "settings":
      sendSettings()
    case "set":
      guard let values = body["values"] as? [String: Any], values.count <= 64 else { return }
      if let code = values["language"] as? String, NusaHudOverlay.languages.contains(code) {
        UserDefaults.standard.set(code, forKey: NusaHudOverlay.languageKey)
      }
      if NusaGame.set(values) { pad?.reload() }
      // The engine applies graphics a frame or two later; the page then shows the result.
      for delay in [0.4, 1.5] { DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.sendSettings() } }
    case "waypoint":
      if (body["clear"] as? NSNumber)?.boolValue == true { NusaGame.clearWaypoint(); return }
      guard let x = body["x"] as? NSNumber, let y = body["y"] as? NSNumber else { return }
      NusaGame.waypoint(x: x.doubleValue, y: y.doubleValue)
    case "creator":
      guard needsCreator else { return }
      run("NusaHUD.openEditor&&NusaHUD.openEditor({mode:'create'})")
    case "look":
      // Editor preview, Cancel (the saved look again) or the look just bought.
      if let look = body["look"] as? [String: Any] { NusaWorld.shared.setOwnLook(look) }
      if (body["saved"] as? NSNumber)?.boolValue == true, needsCreator {
        needsCreator = false
        log("nusahud: first look saved")
      }
    case "editorView":
      let view = body["view"] as? String
      NusaWorld.shared.editor(view: ["face", "body", "legs"].contains(view ?? "") ? view : nil)
    case "editorTurn":
      if let degrees = (body["degrees"] as? NSNumber)?.doubleValue { NusaWorld.shared.editorTurn(degrees) }
    case "lookQuery":
      guard let id = (body["id"] as? NSNumber)?.intValue, let kind = body["kind"] as? String,
            ["counts", "textures"].contains(kind) else { return }
      NusaWorld.shared.query(kind, body["args"] as? [String: Any] ?? [:]) { [weak self] result in
        guard let text = self?.json(result) else { return }
        self?.run("NusaHUD.lookReply&&NusaHUD.lookReply(\(id),\(text))")
      }
    case "promptPoints":
      NusaWorld.shared.setPromptPoints(body["points"] as? [[String: Any]] ?? [])
    case "editControls":
      pad?.beginEditing()
    case "adminAction":
      // The server checks the admin role on every admin.* verb; this only keeps
      // the page from reaching anything else.
      guard let id = (body["id"] as? NSNumber)?.intValue, let action = body["action"] as? String,
            action.hasPrefix("admin."), action.count <= 40 else { return }
      sendAction(action, payload: body["payload"] as? [String: Any] ?? [:]) { [weak self] result in
        guard let text = self?.json(result) else { return }
        self?.run("NusaHUD.result(\(id),\(text))")
      }
    case "action":
      guard let id = (body["id"] as? NSNumber)?.intValue, let action = body["action"] as? String,
            NusaHudOverlay.allowedActions.contains(action) else { return }
      sendAction(action, payload: body["payload"] as? [String: Any] ?? [:]) { [weak self] result in
        guard let text = self?.json(result) else { return }
        self?.run("NusaHUD.result(\(id),\(text))")
      }
    default:
      break
    }
  }

  /// The page may only ask for player verbs; the server checks every one again.
  private static let allowedActions: Set<String> = [
    "job.start", "job.cancel", "job.claim", "job.duty", "item.use", "shop.buy", "voice.state", "map.places",
    "look.get", "look.create", "look.shop", "interact.open",
  ]

  private static let languages = ["id", "en"]
  /// Chosen in the menu; nil until then. Kept here because iOS may clear a page's storage.
  static var language: String? {
    UserDefaults.standard.string(forKey: languageKey).flatMap { languages.contains($0) ? $0 : nil }
  }
}

/// Lets every touch through to the game except on the rectangles the page reports.
private final class PassthroughWebView: WKWebView {
  var hitRects: [CGRect] = []

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard hitRects.contains(where: { $0.contains(point) }) else { return nil }
    return super.hitTest(point, with: event)
  }
}

/// `WKUserContentController` retains its handler; this breaks the cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
  private weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}

/// Reads the player state the engine prints to run.log about every ten seconds:
/// `state: frame 548, game time 12:09` and
/// `state: player mp_m_freemode_01 at -1037.4, -2738.0, 20.2, heading -30, health 200`.
enum NusaEngineLogState {
  enum Line {
    case inWorld
    case clock(Int, Int)
    case player(NusaHudOverlay.LiveState)
  }

  private static let playerRx = try? NSRegularExpression(
    pattern: "state: player (\\S+) at (-?[0-9.]+), (-?[0-9.]+), (-?[0-9.]+), heading (-?[0-9.]+), health (-?[0-9.]+)")
  private static let clockRx = try? NSRegularExpression(pattern: "state: frame [0-9]+, game time ([0-9]{1,2}):([0-9]{2})(.*)")

  static func parse(_ line: String) -> Line? {
    // Cheap test first: this runs on every line the engine prints.
    if line.contains("sandbox: in the world as") { return .inWorld }
    guard line.contains("state: ") else { return nil }
    let ns = line as NSString
    let all = NSRange(location: 0, length: ns.length)
    if let m = playerRx?.firstMatch(in: line, options: [], range: all) {
      // Player_Zero at the origin is the engine's placeholder while it still loads.
      guard ns.substring(with: m.range(at: 1)).lowercased().hasPrefix("mp_") else { return nil }
      let v = (2...6).compactMap { Double(ns.substring(with: m.range(at: $0))) }
      guard v.count == 5 else { return nil }
      return .player(NusaHudOverlay.LiveState(x: v[0], y: v[1], z: v[2], heading: v[3], health: v[4], at: Date()))
    }
    if let m = clockRx?.firstMatch(in: line, options: [], range: all) {
      guard !ns.substring(with: m.range(at: 3)).contains("loading"),
            let h = Int(ns.substring(with: m.range(at: 1))), let min = Int(ns.substring(with: m.range(at: 2))) else { return nil }
      return .clock(h, min)
    }
    return nil
  }
}
