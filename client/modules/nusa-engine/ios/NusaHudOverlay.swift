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

  private let session: Session
  private let pageURL: URL
  private let readRoot: URL
  private let log: (String) -> Void
  /// Opens the native text field; the closure receives the typed line.
  var onOpenChat: ((@escaping (String) -> Void) -> Void)?
  var onPushToTalk: ((Bool) -> Void)?
  /// Reads the engine's live state; nil until the player is in the world.
  var probe: (() -> NusaEngineProbe.Sample?)?
  /// The engine's own HUD web view, hidden while ours is up so nothing shows twice.
  var engineHud: (() -> UIView?)?

  private var web: PassthroughWebView?
  private var timer: Timer?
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
    let root = liveRoot.appendingPathComponent("roleplay-loading/nusa-hud", isDirectory: true)
    let page = root.appendingPathComponent("index.html")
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
    _ = view.loadFileURL(pageURL, allowingReadAccessTo: readRoot)
    let t = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in self?.tick() }
    RunLoop.main.add(t, forMode: .common)
    timer = t
    log("nusahud: attached")
    // The world marker comes from the engine log; do not depend on it forever.
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.enterWorld(reason: "timeout") }
  }

  func enterWorld(reason: String) {
    guard !inWorld else { return }
    inWorld = true
    log("nusahud: shown (\(reason))")
    showIfReady()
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
    if let text = json(state) { run("NusaHUD.update(\(text))") }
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
          if (result["ok"] as? NSNumber)?.boolValue == true {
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
    "job.start", "job.cancel", "job.claim", "job.duty", "item.use", "shop.buy", "voice.state",
  ]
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
