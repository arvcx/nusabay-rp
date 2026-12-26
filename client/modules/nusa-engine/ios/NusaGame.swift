import Foundation

/// Runs work on GTA's game thread, and reads and changes the game's own settings.
///
/// The way in is `scripts/patch-game-thread.py`: the engine calls our function from its
/// frame update whenever its "placements read" byte is 0. Offsets are relative to the
/// image bases and belong to the shipped GTA5Engine.dylib and libgtacompat.dylib.
/// Reads use guarded copies, so a value the engine has not set up yet is just missing.
enum NusaGame {
  private enum Compat {
    static let hook: UInt = 0x1a63a4
    static let slot: UInt = 0x447958
    static let structCall: UInt = hook + 0x18
    static let hookWords: [UInt32] = [0xb0001508, 0xf944ad08, 0xb4000048, 0xd61f0100]
  }
  private enum Engine {
    static let placementsRead: UInt = 0x3735e8c      // 0 = call the hook on the next frame
    static let graphics: UInt = 0x28fe880            // CSettingsManager
    static let graphicsReady: UInt = 0x28feec0       // its static-init guard
    static let getSettings: UInt = 0xf28b70          // Settings (manager)
    static let requestSettings: UInt = 0xf276a4      // (manager, const Settings&)
    static let saveSettings: UInt = 0xf27dd8         // (manager, Settings&), user:/settings.xml
    static let prefs: UInt = 0x2c88018               // int32 per CPauseMenu preference
    static let setPref: UInt = 0x7e6b1c              // (id, value, source)
    static let prefsToProfile: UInt = 0x7d5228       // (bool)
    static let profile: UInt = 0x2c893d0             // CProfileSettings*
    static let writeProfile: UInt = 0x7fad18         // (profile, bool)
    static let drawDistance: UInt = 0x2998320        // int32 metres, 0 = full, -1 = not read
    static let fpsCounter: UInt = 0x29d3118          // int32, -1 = not read
    static let iniSet: UInt = 0x1cc9574              // (key, value), macport.ini
    static let setWaypoint: UInt = 0xcd74c4          // (x, y)
    static let clearWaypoint: UInt = 0xcd7444
  }

  /// One field of the engine's Settings struct, at the offset GetUISettings returns it.
  private struct Field {
    enum Kind { case int, flag, float }
    let offsets: [Int]
    let kind: Kind
    let top: Double
    var restart = false
  }
  private static let fields: [String: Field] = [
    "gfx.tess": Field(offsets: [0x18], kind: .int, top: 3),
    "gfx.distscale": Field(offsets: [0x1c], kind: .float, top: 1),
    "gfx.shadow": Field(offsets: [0x28], kind: .int, top: 3),
    "gfx.reflection": Field(offsets: [0x2c], kind: .int, top: 3),
    "gfx.ssao": Field(offsets: [0x34], kind: .int, top: 2),
    "gfx.aniso": Field(offsets: [0x38], kind: .int, top: 16),
    "gfx.water": Field(offsets: [0x54], kind: .int, top: 2),
    "gfx.soft": Field(offsets: [0x60], kind: .int, top: 3),
    "gfx.longshadow": Field(offsets: [0x6c], kind: .flag, top: 1),
    "gfx.fxaa": Field(offsets: [0x7e], kind: .flag, top: 1),
    "gfx.density": Field(offsets: [0x84], kind: .float, top: 1),
    "gfx.variety": Field(offsets: [0x88, 0x8c], kind: .float, top: 1),
    "gfx.postfx": Field(offsets: [0x94], kind: .int, top: 3),
    "gfx.dof": Field(offsets: [0x98], kind: .flag, top: 1),
    "gfx.hdstream": Field(offsets: [0x99], kind: .flag, top: 1),
    "gfx.maxlod": Field(offsets: [0x9c], kind: .float, top: 1),
    "gfx.blur": Field(offsets: [0xa0], kind: .float, top: 1),
    "gfx.texture": Field(offsets: [0x4c], kind: .int, top: 2, restart: true),
    "gfx.particles": Field(offsets: [0x50], kind: .int, top: 2, restart: true),
    "gfx.grass": Field(offsets: [0x58], kind: .int, top: 3, restart: true),
    "gfx.shader": Field(offsets: [0x5c], kind: .int, top: 2, restart: true),
  ]
  private static let shadowDistance = 0x68
  private static let settingsSize = 0x130
  /// The manager keeps the same struct 0x10 into itself, without the first pointer.
  private static let storedShift: UInt = 8

  /// CPauseMenu preference ids; the first one is the one read back.
  private static let prefs: [String: (ids: [Int32], top: Double)] = [
    "pref.sfx": ([7], 10), "pref.music": ([8, 37], 10), "pref.gamma": ([14], 30),
    "pref.radar": ([28], 1), "pref.gps": ([32], 1),
  ]

  /// Keys the touch pad reads from NSUserDefaults: name, lowest, highest, value when unset.
  private static let touch: [String: (key: String, low: Double, top: Double, unset: Double)] = [
    "touch.look": ("touchLookSensitivity", 0.3, 3, 1), "touch.opacity": ("touchOpacity", 0.2, 1, 1),
    "touch.sprint": ("touchSprintMode", 0, 2, 0), "touch.static": ("staticJoystick", 0, 1, 0),
    "touch.slideaim": ("fireSlideAims", 0, 1, 1), "touch.steer": ("vehicleSteering", 0, 1, 0),
    "touch.gyro": ("gyroSteering", 0, 1, 0), "touch.vibrate": ("phoneVibration", 0, 1, 1),
  ]
  private static let onOffTouch: Set<String> = ["touch.static", "touch.slideaim", "touch.gyro"]
  private static let vibration = 0.75

  /// Shared with the launcher, which writes them into macport.ini before the next start.
  private static let drawKey = "nusaDrawDistance", fpsKey = "nusaFps"
  private static let prefsKey = "nusaPrefs", restartKey = "nusaGfxNextStart"

  private static let lock = NSLock()
  private static var engine: UInt = 0
  private static var compat: UInt = 0
  private static var jobs: [() -> Void] = []
  private static var placements = ""
  private static var placementText: UnsafeMutablePointer<CChar>?
  private static var log: (String) -> Void = { _ in }
  private static var ran = false

  /// False when this engine bundle has no hook; the menu then says so.
  private(set) static var isInstalled = false

  // MARK: - Game thread

  static func install(engineBase: UInt, compatBase: UInt, log: @escaping (String) -> Void) {
    guard !isInstalled, engineBase != 0, compatBase != 0 else { return }
    guard NusaEngineProbe.words(compatBase + Compat.hook, 4) == Compat.hookWords else {
      log("game: no game thread hook in this engine, settings and zones are off")
      return
    }
    engine = engineBase
    compat = compatBase
    self.log = log
    UnsafeMutablePointer<(@convention(c) () -> UnsafePointer<CChar>?)?>(bitPattern: compatBase + Compat.slot)?.pointee = onFrame
    isInstalled = true
    log("game: hook installed")
  }

  private static let onFrame: @convention(c) () -> UnsafePointer<CChar>? = { NusaGame.frame() }

  private static func frame() -> UnsafePointer<CChar>? {
    lock.lock()
    let work = jobs, text = placements, first = !ran
    jobs = []
    placements = ""
    ran = true
    lock.unlock()
    if first { log("game: running on the game thread") }
    for job in work { job() }
    guard !text.isEmpty else { return nil }
    // The engine copies what it needs before its frame ends.
    free(placementText)
    placementText = strdup(text)
    return UnsafePointer(placementText)
  }

  static func run(_ job: @escaping () -> Void) {
    guard isInstalled else { return }
    lock.lock()
    jobs.append(job)
    lock.unlock()
    wake()
  }

  /// Objects to add to the map, in the engine's placement format. They stay until the
  /// game closes; the engine draws each one only while the player is near it.
  static func place(_ text: String) {
    guard isInstalled, !text.isEmpty else { return }
    lock.lock()
    placements += text
    lock.unlock()
    wake()
  }

  private static func wake() {
    UnsafeMutablePointer<UInt8>(bitPattern: engine + Engine.placementsRead)?.pointee = 0
  }

  // MARK: - Settings

  /// Everything the engine holds now, under the names nusa-hud/menu.js uses.
  static func values() -> [String: Any] {
    var out: [String: Any] = [:]
    let store = UserDefaults.standard
    for (name, t) in touch {
      let raw = (store.object(forKey: t.key) as? NSNumber)?.doubleValue ?? t.unset
      out[name] = name == "touch.vibrate" ? (raw > 0 ? 1 : 0) : min(t.top, max(t.low, raw))
    }
    guard isInstalled else { return out }
    if let ready = NusaEngineProbe.words(engine + Engine.graphicsReady, 1), ready[0] & 1 != 0 {
      let next = store.dictionary(forKey: restartKey) as? [String: Double] ?? [:]
      for (name, field) in fields {
        guard let live = stored(field) else { continue }
        out[name] = field.restart ? next[name] ?? live : live
      }
    }
    for (name, pref) in prefs {
      guard let raw = NusaEngineProbe.words(engine + Engine.prefs + UInt(pref.ids[0]) * 4, 1)?.first else { continue }
      let value = Double(Int32(bitPattern: raw))
      guard value >= 0, value <= max(pref.top, 2) else { continue }
      out[name] = pref.top == 1 ? (value > 0 ? 1 : 0) : value
    }
    if let raw = NusaEngineProbe.words(engine + Engine.drawDistance, 1)?.first {
      out["draw"] = max(0, Int(Int32(bitPattern: raw)))
    }
    if let raw = NusaEngineProbe.words(engine + Engine.fpsCounter, 1)?.first {
      out["fps"] = Int32(bitPattern: raw) > 0 ? 1 : 0
    }
    return out
  }

  private static func stored(_ field: Field) -> Double? {
    let at = engine + Engine.graphics + UInt(field.offsets[0]) + storedShift
    let value: Double
    switch field.kind {
    case .int:
      guard let raw = NusaEngineProbe.words(at, 1)?.first else { return nil }
      value = Double(Int32(bitPattern: raw))
    case .float:
      guard let raw = NusaEngineProbe.words(at, 1)?.first else { return nil }
      value = Double(Float(bitPattern: raw))
    case .flag:
      guard let raw = NusaEngineProbe.bytes(at, 1)?.first else { return nil }
      value = raw == 0 ? 0 : 1
    }
    return value.isFinite && value >= 0 && value <= max(field.top, 16) ? value : nil
  }

  /// Applies what the page asked for. Unknown names are ignored and numbers are kept
  /// inside the range GTA's own menu offers. Returns true when the touch pad must redraw.
  static func set(_ wanted: [String: Any]) -> Bool {
    let store = UserDefaults.standard
    var graphics: [String: Double] = [:], menu: [String: Double] = [:], pad = false
    for (name, any) in wanted {
      guard let number = any as? NSNumber, number.doubleValue.isFinite else { continue }
      let value = number.doubleValue
      if let t = touch[name] {
        let v = min(t.top, max(t.low, value))
        if name == "touch.vibrate" { store.set(v > 0 ? vibration : 0, forKey: t.key) }
        else if onOffTouch.contains(name) { store.set(v > 0, forKey: t.key) }
        else if t.low == 0 { store.set(Int(v.rounded()), forKey: t.key) }
        else { store.set(v, forKey: t.key) }
        pad = true
      } else if let field = fields[name] {
        graphics[name] = min(field.top, max(0, field.kind == .float ? value : value.rounded()))
      } else if let pref = prefs[name] {
        menu[name] = min(pref.top, max(0, value.rounded()))
      } else if name == "draw" {
        let metres = Int32(min(10_000, max(0, value)))
        store.set(Int(metres), forKey: drawKey)
        run { number32(Engine.drawDistance, metres, ini: "drawdistance") }
      } else if name == "fps" {
        store.set(value > 0, forKey: fpsKey)
        run { number32(Engine.fpsCounter, value > 0 ? 1 : 0, ini: "fpscounter") }
      }
    }
    if !graphics.isEmpty { apply(graphics: graphics) }
    if !menu.isEmpty {
      var saved = store.dictionary(forKey: prefsKey) as? [String: Double] ?? [:]
      saved.merge(menu) { _, new in new }
      store.set(saved, forKey: prefsKey)
      run { apply(prefs: menu) }
    }
    return pad
  }

  /// The player's sound and screen choices, in case the engine started without its profile.
  static func restorePrefs() {
    guard isInstalled, let saved = UserDefaults.standard.dictionary(forKey: prefsKey) as? [String: Double] else { return }
    let now = values()
    let changed = saved.filter { name, value in (now[name] as? NSNumber).map { $0.doubleValue != value } ?? false }
    guard !changed.isEmpty else { return }
    log("game: restoring \(changed.count) setting(s)")
    run { apply(prefs: changed) }
  }

  // MARK: Game thread only

  private static func number32(_ offset: UInt, _ value: Int32, ini key: String) {
    typealias IniFn = @convention(c) (UnsafePointer<CChar>, Int32) -> Void
    UnsafeMutablePointer<Int32>(bitPattern: engine + offset)?.pointee = value
    key.withCString { unsafeBitCast(engine + Engine.iniSet, to: IniFn.self)($0, value) }
  }

  private static func apply(prefs wanted: [String: Double]) {
    typealias SetFn = @convention(c) (Int32, Int32, Int32) -> Void
    typealias SyncFn = @convention(c) (Int32) -> Void
    typealias WriteFn = @convention(c) (UInt, Int32) -> Void
    guard let profile = NusaEngineProbe.pointer(engine + Engine.profile) else { return }
    let setPref = unsafeBitCast(engine + Engine.setPref, to: SetFn.self)
    for (name, value) in wanted { for id in prefs[name]?.ids ?? [] { setPref(id, Int32(value), 1) } }
    unsafeBitCast(engine + Engine.prefsToProfile, to: SyncFn.self)(1)
    unsafeBitCast(engine + Engine.writeProfile, to: WriteFn.self)(profile, 0)
  }

  private static func apply(graphics wanted: [String: Double]) {
    let store = UserDefaults.standard
    // Saving writes the whole struct, so choices waiting for a restart go in each time.
    var next = store.dictionary(forKey: restartKey) as? [String: Double] ?? [:]
    for (name, value) in wanted where fields[name]?.restart == true { next[name] = value }
    next = next.filter { name, value in fields[name].flatMap(stored) != value }
    store.set(next, forKey: restartKey)
    let live = wanted.filter { fields[$0.key]?.restart != true }
    run {
      typealias CallFn = @convention(c) (UInt, UInt, UnsafeMutableRawPointer) -> Void
      typealias SettingsFn = @convention(c) (UInt, UnsafeMutableRawPointer) -> Void
      guard let ready = NusaEngineProbe.words(engine + Engine.graphicsReady, 1), ready[0] & 1 != 0 else { return }
      let manager = engine + Engine.graphics
      let settings = UnsafeMutableRawPointer.allocate(byteCount: settingsSize, alignment: 16)
      defer { settings.deallocate() }
      settings.initializeMemory(as: UInt8.self, repeating: 0, count: settingsSize)
      unsafeBitCast(compat + Compat.structCall, to: CallFn.self)(engine + Engine.getSettings, manager, settings)
      if !live.isEmpty {
        for (name, value) in live { write(value, fields[name], to: settings) }
        // GTA's menu only stretches shadows on its highest level.
        if let shadow = live["gfx.shadow"], shadow < 3 { settings.storeBytes(of: Float(1), toByteOffset: shadowDistance, as: Float.self) }
        unsafeBitCast(engine + Engine.requestSettings, to: SettingsFn.self)(manager, settings)
      }
      for (name, value) in next { write(value, fields[name], to: settings) }
      unsafeBitCast(engine + Engine.saveSettings, to: SettingsFn.self)(manager, settings)
      log("game: graphics \(live.keys.sorted().joined(separator: " ")) next start \(next.keys.sorted().joined(separator: " "))")
    }
  }

  private static func write(_ value: Double, _ field: Field?, to settings: UnsafeMutableRawPointer) {
    guard let field = field else { return }
    for at in field.offsets {
      switch field.kind {
      case .int: settings.storeBytes(of: Int32(value), toByteOffset: at, as: Int32.self)
      case .float: settings.storeBytes(of: Float(value), toByteOffset: at, as: Float.self)
      case .flag: settings.storeBytes(of: value > 0 ? 1 : 0, toByteOffset: at, as: UInt8.self)
      }
    }
  }

  // MARK: - Route

  static func waypoint(x: Double, y: Double) {
    typealias Fn = @convention(c) (Float, Float) -> Void
    guard abs(x) < 10_000, abs(y) < 10_000 else { return }
    run { unsafeBitCast(engine + Engine.setWaypoint, to: Fn.self)(Float(x), Float(y)) }
  }

  static func clearWaypoint() {
    typealias Fn = @convention(c) () -> Void
    run { unsafeBitCast(engine + Engine.clearWaypoint, to: Fn.self)() }
  }
}
