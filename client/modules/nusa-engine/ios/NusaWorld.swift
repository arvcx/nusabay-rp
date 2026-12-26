import Foundation
import Darwin
import MachO

/// Players shared by the server (server/sync.py), drawn as local peds.
///
/// Every phone hosts a GTA room of its own, so GTA itself never shows other players.
/// This class sends our own state over UDP about ten times a second and receives the
/// players near us. A ScriptHookV script (natives only run inside one) spawns, moves
/// and removes a ped for each of them. When the server rejects a sample it sends a
/// correction, and we move our own ped back to the last spot it accepted.
///
/// Wire format: see the docstring at the top of server/sync.py. Big endian.
final class NusaWorld {
  static let shared = NusaWorld()

  // MARK: - ScriptHookV

  private typealias PushFn = @convention(c) (UInt64) -> Void
  private typealias CallFn = @convention(c) () -> UnsafeMutablePointer<UInt64>?
  private typealias WaitFn = @convention(c) (UInt32) -> Void
  private typealias ScriptFn = @convention(c) () -> Void
  private typealias RegisterFn = @convention(c) (UnsafeMutableRawPointer?, ScriptFn?) -> Void

  private var nativeInit: PushFn?
  private var nativePush: PushFn?
  private var nativeCall: CallFn?
  private var scriptWait: WaitFn?
  private var registered = false

  /// Standard native hashes, as ScriptHookV takes them.
  private enum N {
    static let playerPedId: UInt64 = 0xD80958FC74E988A6
    static let playerId: UInt64 = 0x4F8644AF03D0E0D6
    static let getEntityCoords: UInt64 = 0x3FEF770D40960D5A
    static let getEntityHeading: UInt64 = 0xE83D4F9BA2A38914
    static let getEntitySpeed: UInt64 = 0xD5037BA82E12416F
    static let isPedInAnyVehicle: UInt64 = 0x997ABD671D25CA0B
    static let getVehiclePedIsIn: UInt64 = 0x9A9112A0FE9A4713
    static let getEntityModel: UInt64 = 0x9F47B058362C84B5
    static let getPedInVehicleSeat: UInt64 = 0xBB40DD2270B65366
    static let getEntityHealth: UInt64 = 0xEEF059FAD016D209
    static let getEntityMaxHealth: UInt64 = 0x15D757606D170C3C
    static let getPedArmour: UInt64 = 0x9483AF821605B1D8
    static let isPedSprinting: UInt64 = 0x57E457CD2C0FC168
    static let isPedDucking: UInt64 = 0xD125AE748725C6BC
    static let getPedStealthMovement: UInt64 = 0x7C2AC9CA66575FBF
    static let isPlayerFreeAiming: UInt64 = 0x2E397FD2ECD37C87
    static let isPedDeadOrDying: UInt64 = 0x3317DEDB88C95038
    static let isPedSwimming: UInt64 = 0x9DE327631295B4C2
    static let isPedFalling: UInt64 = 0xFB92A102F1C4DFA3
    static let isPedJumping: UInt64 = 0xCEDABC5900A0BF97
    static let taskJump: UInt64 = 0x0AE4086104E067B1
    static let getPlayerSprintStaminaRemaining: UInt64 = 0x3F9F16F8E65A7ED7
    static let getPlayerUnderwaterTimeRemaining: UInt64 = 0xA1FCF8E6AF40B731
    static let isPedSwimmingUnderWater: UInt64 = 0xC024869A53992F34
    static let requestModel: UInt64 = 0x963D27A58DF860AC
    static let hasModelLoaded: UInt64 = 0x98A4EB5D89A0C952
    static let isModelInCdimage: UInt64 = 0x35B9E0803292B641
    static let setModelAsNoLongerNeeded: UInt64 = 0xE532F5D78798DAAB
    static let createPed: UInt64 = 0xD49F9B0955C367DE
    static let deletePed: UInt64 = 0x9614299DCB53E54B
    static let createVehicle: UInt64 = 0xAF35D0D2583051B0
    static let deleteVehicle: UInt64 = 0xEA386986E786A54F
    static let doesEntityExist: UInt64 = 0x7239B21A38F536BA
    static let setEntityAsMissionEntity: UInt64 = 0xAD738C3085FE7E11
    static let setEntityCoordsNoOffset: UInt64 = 0x239A3351AC1DA385
    static let setEntityHeading: UInt64 = 0x8E2530AA8ADA980E
    static let setEntityInvincible: UInt64 = 0x3882114BDE571AD4
    static let setEntityVisible: UInt64 = 0xEA1C610A04DB6BBB
    static let setEntityCollision: UInt64 = 0x1A9205C1B9EE827F
    static let setEntityVelocity: UInt64 = 0x1C99BB7B6E96D16F
    static let setBlockingOfNonTemporaryEvents: UInt64 = 0x9F8AA94D6D97DBF4
    static let setPedCanRagdoll: UInt64 = 0xB128377056A54E2A
    static let setPedDefaultComponentVariation: UInt64 = 0x45EEE61580806D63
    static let setPedHeadBlendData: UInt64 = 0x9414E18B9434C2FE
    static let setPedHairColor: UInt64 = 0x4CFFC65454C93A49
    static let setPedIntoVehicle: UInt64 = 0xF75B0D629E1C063D
    static let clearPedTasksImmediately: UInt64 = 0xAAA34F8A7CB32098
    static let taskGoStraightToCoord: UInt64 = 0xD76B57B44F1E6F8B
    static let taskStandStill: UInt64 = 0x919BE13EED931959
    static let addBlipForEntity: UInt64 = 0x5CDE92C702A8FCE7
    static let removeBlip: UInt64 = 0x86A652570E5F25DD
    static let setBlipScale: UInt64 = 0xD38744167B2FA257
    // Ambient life. The *_THIS_FRAME ones only last one frame, so they run every tick.
    static let setPedDensityThisFrame: UInt64 = 0x95E3D6257B166CF2
    static let setScenarioPedDensityThisFrame: UInt64 = 0x7A556143A1C03898
    static let setVehicleDensityThisFrame: UInt64 = 0x245A6883D966D537
    static let setRandomVehicleDensityThisFrame: UInt64 = 0xB3B3359379FE77D3
    static let setParkedVehicleDensityThisFrame: UInt64 = 0xEAE6DCC7EEE3DB1D
    static let setCreateRandomCops: UInt64 = 0x102E68B2024D536D
    static let setGarbageTrucks: UInt64 = 0x2AFD795EEAC8D30D
    static let setRandomBoats: UInt64 = 0x84436EC293B1415F
    static let enableDispatchService: UInt64 = 0xDC0F817884CDD856
    static let clearAreaOfPeds: UInt64 = 0xBE31FD6CE464AC59
    // Looks (server/pedlook.py uses the same numbers)
    static let setPedFaceFeature: UInt64 = 0x71A5C1DBA060049E
    static let setPedHeadOverlay: UInt64 = 0x48F44967FA05CC1E
    static let setPedHeadOverlayColor: UInt64 = 0x497BF74A7B9CB952
    static let setPedEyeColor: UInt64 = 0x50B56988B170AFDF
    static let setPedComponentVariation: UInt64 = 0x262B14F48D29DE80
    static let setPedPropIndex: UInt64 = 0x93376B65A266EB5F
    static let clearPedProp: UInt64 = 0x0943E5B8E078E76E
    static let getNumberOfPedDrawableVariations: UInt64 = 0x27561561732A7842
    static let getNumberOfPedTextureVariations: UInt64 = 0x8F7156A3142A6BAD
    static let getNumberOfPedPropDrawableVariations: UInt64 = 0x5FAF9754E789FB47
    static let getNumberOfPedPropTextureVariations: UInt64 = 0xA6E7F1CEB523E171
    static let getNumHeadOverlayValues: UInt64 = 0xCF1CE768BB43480E
    static let getNumHairColors: UInt64 = 0xE5C0CF872C2AD150
    static let setPlayerModel: UInt64 = 0x00A1CADD00108836
    // Appearance editor camera
    static let createCam: UInt64 = 0xC3981DCE61D9E13F
    static let setCamCoord: UInt64 = 0x4D41783FB745E42E
    static let pointCamAtCoord: UInt64 = 0xF75497BB865F0803
    static let setCamFov: UInt64 = 0xB13C14F66A00D047
    static let setCamActive: UInt64 = 0x026FB97D0A425F84
    static let renderScriptCams: UInt64 = 0x07E5B515DB0636FC
    static let destroyCam: UInt64 = 0x865908C81A2C22E9
    static let freezeEntityPosition: UInt64 = 0x428CA6DBD1094446
    static let getOffsetFromEntityInWorldCoords: UInt64 = 0x1899F328B0E12848
    // Floating buttons
    static let getScreenCoordFromWorldCoord: UInt64 = 0x34E82F05DF2974F5
  }

  /// C string the camera native keeps a pointer to; never freed.
  private static let cameraName = strdup("DEFAULT_SCRIPTED_CAMERA")!

  private static let freemodeMale: UInt32 = 0x705E61F2

  // MARK: - Wire

  private static let magic: [UInt8] = Array("NVS1".utf8)
  private static let typeState: UInt8 = 1, typeBye: UInt8 = 2
  private static let typeSnapshot: UInt8 = 0x21, typeCorrect: UInt8 = 0x22
  private static let snapHead = 14, snapItem = 32

  private enum Bit {
    static let vehicle: UInt16 = 0x1, sprint: UInt16 = 0x2, crouch: UInt16 = 0x4, aim: UInt16 = 0x8
    static let dead: UInt16 = 0x10, swim: UInt16 = 0x20, fall: UInt16 = 0x40, talk: UInt16 = 0x80
    static let jump: UInt16 = 0x100
  }

  private struct Sample {
    var at: Double
    var x: Double, y: Double, z: Double
    var heading: Double
    var speed: Double
    var state: UInt16
    var model: UInt32
    var vehicle: UInt32
    var seat: Int8
  }

  /// What the network thread knows about one remote player.
  private struct Remote {
    var samples: [Sample] = []
    var seen: Double = 0
  }

  /// What the script fiber made for one remote player.
  private struct Drawn {
    var ped: Int32 = 0
    var vehicle: Int32 = 0
    var vehicleModel: UInt32 = 0
    var blip: Int32 = 0
    var model: UInt32 = 0
    var asked: Double = 0
    var lastTask: Double = 0
    var hidden = false
    /// Stamp of the look last put on this ped; -1 before the first.
    var styled = -1
  }

  /// A ped's look in GTA's numbers (server/pedlook.py). The older creator data
  /// (heritage and hair colour only) parses too, without clothes.
  private struct Look {
    var stamp = 0
    var model: UInt32 = 0
    var mother = 0, father = 0
    var mix = 0.5, skin = 0.5
    var face: [Double] = []
    var hairStyle: Int?
    var hairColor = 0, highlight = 0
    var eyes: Int?
    var overlays: [(id: Int, index: Int, opacity: Double, color: Int)] = []
    var components: [(id: Int, drawable: Int, texture: Int)] = []
    var props: [(id: Int, drawable: Int, texture: Int)] = []

    static func parse(_ look: [String: Any]?, creator: [String: Any]? = nil) -> Look? {
      func n(_ v: Any?) -> Double? {
        guard let d = (v as? NSNumber)?.doubleValue, d.isFinite else { return nil }
        return d
      }
      func pairs(_ v: Any?) -> [(id: Int, drawable: Int, texture: Int)] {
        var out: [(id: Int, drawable: Int, texture: Int)] = []
        for (key, value) in v as? [String: Any] ?? [:] {
          guard let id = Int(key), let pair = value as? [Any], pair.count == 2,
                let d = n(pair[0]), let t = n(pair[1]) else { continue }
          out.append((id, Int(d), Int(t)))
        }
        return out.sorted { $0.id < $1.id }
      }
      if let l = look, let model = l["model"] as? String, model.hasPrefix("mp_") {
        var out = Look()
        out.model = NusaWorld.joaat(model)
        let hb = l["headBlend"] as? [String: Any] ?? [:]
        out.mother = Int(n(hb["mother"]) ?? 0)
        out.father = Int(n(hb["father"]) ?? 0)
        out.mix = n(hb["mix"]) ?? 0.5
        out.skin = n(hb["skin"]) ?? 0.5
        out.face = (l["face"] as? [Any] ?? []).prefix(20).map { n($0) ?? 0 }
        let hair = l["hair"] as? [String: Any] ?? [:]
        out.hairStyle = n(hair["style"]).map { Int($0) }
        out.hairColor = Int(n(hair["color"]) ?? 0)
        out.highlight = Int(n(hair["highlight"]) ?? 0)
        out.eyes = n(l["eyes"]).map { Int($0) }
        for (key, value) in l["overlays"] as? [String: Any] ?? [:] {
          guard let id = Int(key), let o = value as? [String: Any] else { continue }
          out.overlays.append((id, Int(n(o["index"]) ?? -1), n(o["opacity"]) ?? 1, Int(n(o["color"]) ?? 0)))
        }
        out.overlays.sort { $0.id < $1.id }
        out.components = pairs(l["components"])
        out.props = pairs(l["props"])
        return out
      }
      guard let c = creator, !c.isEmpty else { return nil }
      var out = Look()
      out.mother = Int(n(c["mother"]) ?? 0)
      out.father = Int(n(c["father"]) ?? 0)
      out.mix = n(c["resemblance"]) ?? 0.5
      out.skin = n(c["skinTone"]) ?? 0.5
      out.hairColor = Int(n(c["hairColour"]) ?? 0)
      out.highlight = Int(n(c["hairHighlight"]) ?? 0)
      return out
    }
  }

  /// GTA's model hash (Jenkins one-at-a-time over the lower-case name).
  static func joaat(_ name: String) -> UInt32 {
    var h: UInt32 = 0
    for b in name.lowercased().utf8 {
      h &+= UInt32(b)
      h &+= h << 10
      h ^= h >> 6
    }
    h &+= h << 3
    h ^= h >> 11
    h &+= h << 15
    return h
  }

  private let lock = NSLock()
  private var fd: Int32 = -1
  private var server = sockaddr_in()
  private var token: UInt64 = 0
  private var source: Int = 0
  private var hz = 10.0
  private var generation: UInt64 = 0
  private var running = false
  private var remotes: [UInt16: Remote] = [:]
  private var corrections: [(at: Double, x: Double, y: Double, z: Double, heading: Double)] = []
  private var looks: [UInt16: Look] = [:]
  private var lookAsked: Set<UInt16> = []
  private var lookStamp = 0
  /// The player's own look: the saved one, or the editor's preview while it is open.
  private var ownLook: Look?
  /// Appearance editor: camera view ("face", "body", "legs") while open, and turns to apply.
  private var editorView: String?
  private var editorTurnPending = 0.0
  /// Questions from the editor answered on the script fiber (natives only run there).
  private var queries: [(kind: String, args: [String: Any], reply: ([String: Any]) -> Void)] = []
  /// Floating buttons: world points to project, and where to send the screen positions.
  private var promptPoints: [(id: String, x: Double, y: Double, z: Double)] = []
  var onPrompts: (([[String: Any]]) -> Void)?
  private var session: (apiBase: String, token: String, lease: String)?
  private var stats = (sent: 0, received: 0, corrected: 0, drawn: 0)
  /// Script ticks; ScriptHookV runs the script once per game frame.
  private var frames: UInt64 = 0
  /// Set by a double tap on the sprint button; the script jumps on its next frame.
  private var jumpWanted = false
  /// Script thread, twice a second: what the HUD shows that only the game knows.
  var onBody: ((_ stamina: Double, _ armor: Double, _ air: Double?) -> Void)?
  private var lastBody = 0.0
  /// Longest underwater time seen, so the air left can be shown as a share.
  private var airTop = 0.0
  /// From the server (`world` in /play, /sync/register and every /hud reply).
  /// Starts at "none" so a city without settings looks like a FiveM one.
  private var npc = (peds: 0.0, cars: 0.0, cops: false)
  /// Script fiber: what was last applied, so one-off calls run only on a change.
  private var npcApplied: (peds: Double, cars: Double, cops: Bool)?
  private var lastError = ""
  private var log: (String) -> Void = { _ in }

  // Script fiber state; only touched from the script.
  private var drawn: [UInt16: Drawn] = [:]
  private var seq: UInt16 = 0
  private var lastSend = 0.0
  private var clearAll = false
  private var announced = false
  private var correctedAt: [Double] = []
  private var ownApplied: (stamp: Int, ped: Int32) = (-1, 0)
  private var modelAskedAt = 0.0
  private var cam: Int32 = 0
  private var camView = ""
  private var frozen = false
  private var lastPrompts = 0.0
  private var promptsShown = false
  /// Eight zeroed bytes each for natives that write a float through a pointer.
  private let screenX = UnsafeMutablePointer<UInt64>.allocate(capacity: 1)
  private let screenY = UnsafeMutablePointer<UInt64>.allocate(capacity: 1)

  private static func now() -> Double { ProcessInfo.processInfo.systemUptime }

  // MARK: - Start and stop

  /// Called once the play session exists. Registers with the server, opens the UDP
  /// socket and registers the ScriptHookV script (retried until ScriptHookV loads).
  func start(apiBase: String, token: String, lease: String, log: @escaping (String) -> Void) {
    lock.lock()
    generation &+= 1
    let gen = generation
    session = (apiBase, token, lease)
    self.log = log
    lock.unlock()
    guard let url = URL(string: apiBase + "/api/game-account/sync/register") else { return }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    if !token.isEmpty { req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    req.setValue(lease, forHTTPHeaderField: "X-Session-Lease")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try? JSONSerialization.data(withJSONObject: ["lease": lease])
    req.timeoutInterval = 15
    URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
      guard let self = self else { return }
      let code = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard code == 200, let data = data,
            let reply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        self.fail("register failed (\(code)) \(error?.localizedDescription ?? "")")
        return
      }
      if let world = reply["world"] as? [String: Any] { self.setWorld(world) }
      let host = reply["host"] as? String ?? ""
      let port = (reply["port"] as? NSNumber)?.intValue ?? 0
      let tok = UInt64(reply["token"] as? String ?? "") ?? 0
      guard !host.isEmpty, port > 0, tok != 0 else {
        self.fail("register reply incomplete")
        return
      }
      self.openSocket(host: host, port: port, token: tok, source: (reply["source"] as? NSNumber)?.intValue ?? 0,
                hz: (reply["hz"] as? NSNumber)?.doubleValue ?? 10, generation: gen)
    }.resume()
    registerScriptWhenReady(generation: gen, tries: 0)
  }

  /// The player's own look: from /play, after a save, or an editor preview.
  func setOwnLook(_ look: [String: Any]) {
    guard var l = Look.parse(look) else { return }
    lock.lock()
    lookStamp += 1
    l.stamp = lookStamp
    ownLook = l
    lock.unlock()
  }

  /// A saved look changed (server event `nusabay:look`); ours or another player's.
  func lookChanged(source: Int, look: [String: Any]) {
    lock.lock()
    let own = source != 0 && source == self.source
    lock.unlock()
    if own { setOwnLook(look); return }
    guard var l = Look.parse(look), let src = UInt16(exactly: source) else { return }
    lock.lock()
    lookStamp += 1
    l.stamp = lookStamp
    looks[src] = l
    lock.unlock()
  }

  /// Appearance editor camera: "face", "body" or "legs"; nil puts the game camera back.
  func editor(view: String?) {
    lock.lock(); editorView = view; lock.unlock()
  }

  func editorTurn(_ degrees: Double) {
    guard degrees.isFinite else { return }
    lock.lock(); editorTurnPending += max(-90, min(90, degrees)); lock.unlock()
  }

  /// "counts" (drawables per part for our model) or "textures" {part, drawable, prop}.
  func query(_ kind: String, _ args: [String: Any] = [:], reply: @escaping ([String: Any]) -> Void) {
    lock.lock()
    if queries.count < 32 { queries.append((kind, args, reply)) }
    lock.unlock()
  }

  /// Interaction points near us, [{id, at:[x,y,z]}], projected to the screen every few frames.
  func setPromptPoints(_ points: [[String: Any]]) {
    var out: [(id: String, x: Double, y: Double, z: Double)] = []
    for p in points.prefix(16) {
      guard let id = p["id"] as? String, let at = p["at"] as? [NSNumber], at.count == 3 else { continue }
      out.append((id, at[0].doubleValue, at[1].doubleValue, at[2].doubleValue))
    }
    lock.lock(); promptPoints = out; lock.unlock()
  }

  /// Server settings for GTA's own pedestrians, traffic and police, 0...1.
  func setWorld(_ world: [String: Any]) {
    func unit(_ key: String) -> Double? {
      guard let v = (world[key] as? NSNumber)?.doubleValue, v.isFinite else { return nil }
      return max(0, min(1, v))
    }
    lock.lock()
    if let v = unit("npcPeds") { npc.peds = v }
    if let v = unit("npcCars") { npc.cars = v }
    if let v = world["npcCops"] as? NSNumber { npc.cops = v.boolValue }
    lock.unlock()
  }

  func requestJump() {
    lock.lock(); jumpWanted = true; lock.unlock()
  }

  func stop() {
    lock.lock()
    generation &+= 1
    let wasRunning = running
    running = false
    let socket = fd
    fd = -1
    remotes = [:]
    corrections = []
    clearAll = true
    editorView = nil
    promptPoints = []
    let tok = token, addr = server
    lock.unlock()
    if wasRunning, socket >= 0 {
      var bye = Self.statePacket(type: Self.typeBye, token: tok, seq: 0, x: 0, y: 0, z: 0, heading: 0, speed: 0,
                                 state: 0, vehicle: 0, seat: -1, health: 0, armor: 0)
      Self.send(&bye, fd: socket, to: addr)
    }
    if socket >= 0 { close(socket) }
  }

  /// Game frames counted so far, or nil while the script is not running yet.
  func frameCount() -> UInt64? {
    lock.lock()
    defer { lock.unlock() }
    return frames > 0 ? frames : nil
  }

  func status() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    return ["running": running, "scriptRegistered": registered, "source": source, "nearby": remotes.count,
            "sent": stats.sent, "received": stats.received, "corrected": stats.corrected,
            "drawn": stats.drawn, "error": lastError]
  }

  private func fail(_ message: String) {
    lock.lock()
    lastError = message
    let log = self.log
    lock.unlock()
    log("world: " + message)
  }

  private func openSocket(host: String, port: Int, token: UInt64, source: Int, hz: Double, generation gen: UInt64) {
    var hints = addrinfo(ai_flags: 0, ai_family: AF_INET, ai_socktype: SOCK_DGRAM, ai_protocol: 0,
                         ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
    var info: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, String(port), &hints, &info) == 0, let first = info,
          let raw = first.pointee.ai_addr else {
      fail("cannot resolve \(host)")
      return
    }
    let addr = raw.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
    freeaddrinfo(info)
    let socket = Darwin.socket(AF_INET, SOCK_DGRAM, 0)
    guard socket >= 0 else {
      fail("no UDP socket")
      return
    }
    var tv = timeval(tv_sec: 0, tv_usec: 250_000)
    setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    var size: Int32 = 256 * 1024
    setsockopt(socket, SOL_SOCKET, SO_RCVBUF, &size, socklen_t(MemoryLayout<Int32>.size))

    lock.lock()
    guard generation == gen else {
      lock.unlock()
      close(socket)
      return
    }
    if fd >= 0 { close(fd) }
    fd = socket
    server = addr
    self.token = token
    self.source = source
    self.hz = max(2, min(20, hz))
    running = true
    lastError = ""
    let log = self.log
    lock.unlock()
    log("world: sync on \(host):\(port) as \(source), \(Int(self.hz)) Hz")
    let thread = Thread { [weak self] in self?.receive(fd: socket, generation: gen) }
    thread.name = "NusaWorldUDP"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  private func registerScriptWhenReady(generation gen: UInt64, tries: Int) {
    lock.lock()
    let current = generation == gen, done = registered
    lock.unlock()
    guard current, !done else { return }
    if bindScriptHook() {
      return
    }
    if tries == 30 { log("world: still waiting for ScriptHookV") }
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1) { [weak self] in
      self?.registerScriptWhenReady(generation: gen, tries: tries + 1)
    }
  }

  private static let scriptMain: ScriptFn = { NusaWorld.shared.runScript() }

  /// libgtacompat loads ScriptHookV.dylib with local symbols, so `dlopen(nil)` never
  /// sees them (build 24: "still waiting for ScriptHookV"). Open the loaded image by
  /// its own path instead; RTLD_NOLOAD returns it without loading a second copy.
  private func scriptHookHandle() -> UnsafeMutableRawPointer? {
    for i in 0..<_dyld_image_count() {
      guard let name = _dyld_get_image_name(i) else { continue }
      let path = String(cString: name)
      if path.hasSuffix("/ScriptHookV.dylib") {
        if let handle = dlopen(path, RTLD_NOW | RTLD_NOLOAD) { return handle }
      }
    }
    return nil
  }

  private func bindScriptHook() -> Bool {
    guard let handle = scriptHookHandle(),
          let register = dlsym(handle, "scriptRegister"),
          let initFn = dlsym(handle, "nativeInit"),
          let pushFn = dlsym(handle, "nativePush64"),
          let callFn = dlsym(handle, "nativeCall"),
          let waitFn = dlsym(handle, "scriptWait") else { return false }
    nativeInit = unsafeBitCast(initFn, to: PushFn.self)
    nativePush = unsafeBitCast(pushFn, to: PushFn.self)
    nativeCall = unsafeBitCast(callFn, to: CallFn.self)
    scriptWait = unsafeBitCast(waitFn, to: WaitFn.self)
    lock.lock()
    registered = true
    lock.unlock()
    // The module argument only identifies the script in ScriptHookV's table.
    unsafeBitCast(register, to: RegisterFn.self)(Unmanaged.passUnretained(self).toOpaque(), Self.scriptMain)
    log("world: script registered with ScriptHookV")
    return true
  }

  // MARK: - Network thread

  private func receive(fd socket: Int32, generation gen: UInt64) {
    var buf = [UInt8](repeating: 0, count: 2048)
    while true {
      lock.lock()
      let alive = generation == gen && running
      lock.unlock()
      if !alive { break }
      let n = buf.withUnsafeMutableBytes { recv(socket, $0.baseAddress, $0.count, 0) }
      if n <= 0 { continue }
      guard n >= 5, Array(buf[0..<4]) == Self.magic else { continue }
      if buf[4] == Self.typeSnapshot { snapshot(buf, n) }
      else if buf[4] == Self.typeCorrect, n >= 24 { correct(buf) }
    }
  }

  private func snapshot(_ b: [UInt8], _ n: Int) {
    let count = Int(b[12])
    guard n >= Self.snapHead + count * Self.snapItem else { return }
    let at = Self.now()
    lock.lock()
    defer { lock.unlock() }
    stats.received += 1
    for i in 0..<count {
      let o = Self.snapHead + i * Self.snapItem
      let src = Self.u16(b, o)
      let sample = Sample(
        at: at,
        x: Double(Self.f32(b, o + 2)), y: Double(Self.f32(b, o + 6)), z: Double(Self.f32(b, o + 10)),
        heading: Double(Int16(bitPattern: Self.u16(b, o + 14))) / 100,
        speed: Double(Self.u16(b, o + 16)) / 100,
        state: Self.u16(b, o + 18),
        model: Self.u32(b, o + 20),
        vehicle: Self.u32(b, o + 24),
        seat: Int8(bitPattern: b[o + 28]))
      guard sample.x.isFinite, sample.y.isFinite, sample.z.isFinite else { continue }
      var r = remotes[src] ?? Remote()
      r.samples.append(sample)
      if r.samples.count > 4 { r.samples.removeFirst(r.samples.count - 4) }
      r.seen = at
      remotes[src] = r
      if looks[src] == nil, !lookAsked.contains(src) {
        lookAsked.insert(src)
        fetchLook(src)
      }
    }
  }

  private func correct(_ b: [UInt8]) {
    let c = (at: Self.now(), x: Double(Self.f32(b, 8)), y: Double(Self.f32(b, 12)), z: Double(Self.f32(b, 16)),
             heading: Double(Self.f32(b, 20)))
    guard c.x.isFinite, c.y.isFinite, c.z.isFinite else { return }
    lock.lock()
    corrections.append(c)
    if corrections.count > 8 { corrections.removeFirst(corrections.count - 8) }
    lock.unlock()
  }

  /// Face and hair of a remote player, from the server's copy of their creator data.
  private func fetchLook(_ src: UInt16) {
    guard let s = session, let url = URL(string: s.apiBase + "/api/game-account/sync/look/\(src)") else { return }
    var req = URLRequest(url: url)
    if !s.token.isEmpty { req.setValue("Bearer " + s.token, forHTTPHeaderField: "Authorization") }
    req.setValue(s.lease, forHTTPHeaderField: "X-Session-Lease")
    req.timeoutInterval = 15
    URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
      guard let self = self else { return }
      guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
            let reply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        self.lock.lock(); self.lookAsked.remove(src); self.lock.unlock()
        return
      }
      let app = reply["appearance"] as? [String: Any] ?? [:]
      guard var look = Look.parse(reply["look"] as? [String: Any],
                                  creator: app["creator"] as? [String: Any] ?? app) else { return }
      self.lock.lock()
      self.lookStamp += 1
      look.stamp = self.lookStamp
      self.looks[src] = look
      self.lock.unlock()
    }.resume()
  }

  // MARK: - Script fiber

  private func runScript() {
    log("world: script running")
    while true {
      tick()
      scriptWait?(0)
    }
  }

  private func tick() {
    lock.lock()
    frames &+= 1
    let isRunning = running, wipe = clearAll
    clearAll = false
    let interval = 1.0 / hz
    let tok = token, socket = fd, addr = server
    let fix = corrections
    corrections = []
    let now = Self.now()
    var view: [UInt16: Remote] = [:]
    if isRunning {
      for (src, r) in remotes where now - r.seen < 2.5 { view[src] = r }
      remotes = remotes.filter { now - $0.value.seen < 10 }
    }
    let lookCopy = looks
    let jump = jumpWanted
    jumpWanted = false
    let life = npc
    let mine = ownLook
    let view = editorView
    let turn = editorTurnPending
    editorTurnPending = 0
    let asked = queries
    queries = []
    let points = promptPoints
    let sendPrompts = onPrompts
    lock.unlock()

    applyAmbient(life)

    // Works without the server: jump and the HUD's stamina, armour and air.
    let me = int(N.playerPedId)
    if me != 0 {
      ownPed(me, now: now, jump: jump && view == nil)
      if let mine = mine, mine.stamp != ownApplied.stamp || me != ownApplied.ped { dressSelf(me, mine, now: now) }
      editorCamera(me, view: view, turn: turn)
      for q in asked { answer(q, me: me) }
      if let send = sendPrompts { prompts(me, points: view == nil ? points : [], now: now, send: send) }
    }

    if wipe || !isRunning {
      if !drawn.isEmpty { for src in Array(drawn.keys) { remove(src) } }
      return
    }
    guard me != 0 else { return }

    // One refused sample can be jitter. Corrections that keep coming mean the server
    // holds us at the last spot it accepted, so we go back there.
    correctedAt.append(contentsOf: fix.map { $0.at })
    correctedAt.removeAll { now - $0 > 2 }
    if correctedAt.count >= 3, let last = fix.last {
      correctedAt = []
      call(N.setEntityCoordsNoOffset, I(me), F(last.x), F(last.y), F(last.z), 0, 0, 0)
      call(N.setEntityHeading, I(me), F(last.heading))
      lock.lock(); stats.corrected += 1; lock.unlock()
    }

    if socket >= 0, now - lastSend >= interval {
      lastSend = now
      sendOwnState(me: me, token: tok, fd: socket, to: addr)
    }

    var spawned = 0
    for (src, r) in view {
      guard let s = r.samples.last else { continue }
      var d = drawn[src] ?? Drawn()
      draw(src, &d, remote: r, latest: s, now: now, spawnBudget: &spawned, look: lookCopy[src])
      drawn[src] = d
    }
    for src in Array(drawn.keys) where view[src] == nil { remove(src) }
    lock.lock(); stats.drawn = drawn.count; lock.unlock()
    if !announced, !drawn.isEmpty {
      announced = true
      log("world: drawing \(drawn.count) nearby player(s)")
    }
  }

  // MARK: - Looks

  private func applyLook(_ ped: Int32, _ look: Look) {
    let p = I(ped)
    call(N.setPedHeadBlendData, p, I(look.mother), I(look.father), 0, I(look.mother), I(look.father), 0,
         F(look.mix), F(look.skin), F(0), 0)
    for (i, v) in look.face.enumerated() { call(N.setPedFaceFeature, p, I(i), F(v)) }
    if let style = look.hairStyle { call(N.setPedComponentVariation, p, 2, I(style), 0, 0) }
    call(N.setPedHairColor, p, I(look.hairColor), I(look.highlight))
    if let eyes = look.eyes { call(N.setPedEyeColor, p, I(eyes)) }
    for o in look.overlays {
      // 255 removes an overlay. Facial hair and brows take hair colours, blush and lipstick make-up ones.
      call(N.setPedHeadOverlay, p, I(o.id), I(o.index < 0 ? 255 : o.index), F(o.opacity))
      let palette = [1, 2, 10].contains(o.id) ? 1 : [5, 8].contains(o.id) ? 2 : 0
      if palette != 0 { call(N.setPedHeadOverlayColor, p, I(o.id), I(palette), I(o.color), I(o.color)) }
    }
    for c in look.components { call(N.setPedComponentVariation, p, I(c.id), I(c.drawable), I(c.texture), 0) }
    for pr in look.props {
      if pr.drawable < 0 { call(N.clearPedProp, p, I(pr.id)) }
      else { call(N.setPedPropIndex, p, I(pr.id), I(pr.drawable), I(pr.texture), 1) }
    }
  }

  /// Put our own look on; switch to the look's freemode model first when it differs.
  private func dressSelf(_ me: Int32, _ look: Look, now: Double) {
    let current = UInt32(truncatingIfNeeded: raw(N.getEntityModel, I(me)))
    if look.model != 0, current != look.model {
      if modelAskedAt == 0 { modelAskedAt = now }
      if now - modelAskedAt < 10 {
        call(N.requestModel, U(look.model))
        guard bool(N.hasModelLoaded, U(look.model)) else { return }
        call(N.setPlayerModel, I(int(N.playerId)), U(look.model))
        call(N.setModelAsNoLongerNeeded, U(look.model))
        log("world: own model changed")
        return   // the player ped is a new one now; dress it on the next frame
      }
      log("world: own model did not load in 10 s, dressing the current one")
    }
    modelAskedAt = 0
    applyLook(me, look)
    if ownApplied.stamp < 0 { log("world: own look applied") }
    ownApplied = (look.stamp, me)
  }

  /// Answers the editor: how many items each part has for our model.
  private func answer(_ q: (kind: String, args: [String: Any], reply: ([String: Any]) -> Void), me: Int32) {
    var out: [String: Any] = ["kind": q.kind]
    switch q.kind {
    case "counts":
      var comps: [String: Int] = [:], props: [String: Int] = [:], overlays: [String: Int] = [:]
      for c in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] {
        comps[String(c)] = Int(int(N.getNumberOfPedDrawableVariations, I(me), I(c)))
      }
      for pr in [0, 1, 2, 6, 7] { props[String(pr)] = Int(int(N.getNumberOfPedPropDrawableVariations, I(me), I(pr))) }
      for o in 0...12 { overlays[String(o)] = Int(int(N.getNumHeadOverlayValues, I(o))) }
      out["components"] = comps
      out["props"] = props
      out["overlays"] = overlays
      out["hairColors"] = Int(int(N.getNumHairColors))
      out["model"] = UInt32(truncatingIfNeeded: raw(N.getEntityModel, I(me))) == Self.joaat("mp_f_freemode_01")
        ? "mp_f_freemode_01" : "mp_m_freemode_01"
    case "textures":
      let part = (q.args["part"] as? NSNumber)?.intValue ?? 0
      let drawable = (q.args["drawable"] as? NSNumber)?.intValue ?? 0
      let prop = (q.args["prop"] as? NSNumber)?.boolValue ?? false
      out["part"] = part
      out["drawable"] = drawable
      out["prop"] = prop
      out["count"] = drawable < 0 ? 0 : Int(int(prop ? N.getNumberOfPedPropTextureVariations : N.getNumberOfPedTextureVariations,
                                              I(me), I(part), I(drawable)))
    default:
      out["error"] = "unknown"
    }
    let reply = q.reply
    DispatchQueue.main.async { reply(out) }
  }

  /// The editor's camera: placed once per view in front of the ped, so turning
  /// the ped shows its sides. The ped stands still while the editor is open.
  private func editorCamera(_ me: Int32, view: String?, turn: Double) {
    guard let view = view else {
      guard cam != 0 || frozen else { return }
      call(N.renderScriptCams, 0, 1, 400, 1, 0, 0)
      if cam != 0 { call(N.destroyCam, I(cam), 0); cam = 0 }
      if frozen { call(N.freezeEntityPosition, I(me), 0); frozen = false }
      camView = ""
      return
    }
    if !frozen { call(N.freezeEntityPosition, I(me), 1); frozen = true }
    if turn != 0 { call(N.setEntityHeading, I(me), F(float(N.getEntityHeading, I(me)) + turn)) }
    if cam == 0 {
      cam = int(N.createCam, UInt64(UInt(bitPattern: Self.cameraName)), 0)
      guard cam != 0 else { return }
    }
    guard view != camView else { return }
    let shot: (distance: Double, height: Double, fov: Double) =
      view == "face" ? (0.75, 0.62, 38) : view == "legs" ? (1.5, -0.55, 45) : (2.6, 0.1, 45)
    let at = vec(N.getOffsetFromEntityInWorldCoords, I(me), F(0), F(shot.distance), F(shot.height))
    // Aim a little to the ped's left so it stands left of centre, clear of the panel.
    let aim = vec(N.getOffsetFromEntityInWorldCoords, I(me), F(-shot.distance * 0.22), F(0), F(shot.height))
    guard at.x.isFinite, aim.x.isFinite else { return }
    call(N.setCamCoord, I(cam), F(at.x), F(at.y), F(at.z))
    call(N.pointCamAtCoord, I(cam), F(aim.x), F(aim.y), F(aim.z))
    call(N.setCamFov, I(cam), F(shot.fov))
    if camView.isEmpty {
      call(N.setCamActive, I(cam), 1)
      call(N.renderScriptCams, 1, 1, 400, 1, 0, 0)
    }
    camView = view
  }

  /// Where each nearby interaction point is on screen (0...1), about 20 times a second.
  private func prompts(_ me: Int32, points: [(id: String, x: Double, y: Double, z: Double)], now: Double,
                       send: @escaping ([[String: Any]]) -> Void) {
    guard now - lastPrompts >= 0.05 else { return }
    lastPrompts = now
    guard !points.isEmpty else {
      if promptsShown { promptsShown = false; DispatchQueue.main.async { send([]) } }
      return
    }
    let pos = vec(N.getEntityCoords, I(me), 1)
    guard pos.x.isFinite else { return }
    var out: [[String: Any]] = []
    for p in points {
      let dx = p.x - pos.x, dy = p.y - pos.y, dz = p.z - pos.z
      let distance = (dx * dx + dy * dy + dz * dz).squareRoot()
      guard distance < 12 else { continue }
      screenX.pointee = 0
      screenY.pointee = 0
      // The button floats a little above the point.
      guard bool(N.getScreenCoordFromWorldCoord, F(p.x), F(p.y), F(p.z + 0.9),
                 UInt64(UInt(bitPattern: screenX)), UInt64(UInt(bitPattern: screenY))) else { continue }
      let sx = Double(Float(bitPattern: UInt32(truncatingIfNeeded: screenX.pointee)))
      let sy = Double(Float(bitPattern: UInt32(truncatingIfNeeded: screenY.pointee)))
      guard sx.isFinite, sy.isFinite, sx >= 0, sx <= 1, sy >= 0, sy <= 1 else { continue }
      out.append(["id": p.id, "x": (sx * 1000).rounded() / 1000, "y": (sy * 1000).rounded() / 1000,
                  "distance": (distance * 10).rounded() / 10])
    }
    guard !out.isEmpty || promptsShown else { return }
    promptsShown = !out.isEmpty
    DispatchQueue.main.async { send(out) }
  }

  private func applyAmbient(_ life: (peds: Double, cars: Double, cops: Bool)) {
    call(N.setPedDensityThisFrame, F(life.peds))
    call(N.setScenarioPedDensityThisFrame, F(life.peds), F(life.peds))
    call(N.setVehicleDensityThisFrame, F(life.cars))
    call(N.setRandomVehicleDensityThisFrame, F(life.cars))
    call(N.setParkedVehicleDensityThisFrame, F(life.cars))
    if let was = npcApplied, was == life { return }
    let first = npcApplied == nil
    npcApplied = life
    call(N.setCreateRandomCops, life.cops ? 1 : 0)
    call(N.setGarbageTrucks, life.cars > 0 ? 1 : 0)
    call(N.setRandomBoats, life.cars > 0 ? 1 : 0)
    // Police and ambulance dispatch, services 1...15.
    for service in 1...15 { call(N.enableDispatchService, I(service), life.cops ? 1 : 0) }
    // Density only stops new ones; people already standing around are cleared once.
    let me = int(N.playerPedId)
    if life.peds == 0, me != 0 {
      let pos = vec(N.getEntityCoords, I(me), 1)
      if pos.x.isFinite { call(N.clearAreaOfPeds, F(pos.x), F(pos.y), F(pos.z), F(500), 0) }
    }
    log("world: ambient \(first ? "set" : "changed"): people \(life.peds), traffic \(life.cars), police \(life.cops ? "on" : "off")")
  }

  private func ownPed(_ me: Int32, now: Double, jump: Bool) {
    if jump, !bool(N.isPedInAnyVehicle, I(me), 0), !bool(N.isPedJumping, I(me)),
       !bool(N.isPedFalling, I(me)), !bool(N.isPedSwimming, I(me)), !bool(N.isPedDeadOrDying, I(me), 1) {
      call(N.taskJump, I(me), 0)
    }
    guard let report = onBody, now - lastBody >= 0.5 else { return }
    lastBody = now
    let player = int(N.playerId)
    // The native counts stamina used (0 when rested), as FiveM HUDs read it.
    let used = float(N.getPlayerSprintStaminaRemaining, I(player))
    let stamina = max(0, min(100, 100 - (used.isFinite ? used : 0)))
    let armor = max(0, min(100, Double(int(N.getPedArmour, I(me)))))
    var air: Double?
    if bool(N.isPedSwimmingUnderWater, I(me)) {
      let left = float(N.getPlayerUnderwaterTimeRemaining, I(player))
      if left.isFinite, left >= 0 {
        airTop = max(airTop, left, 1)
        air = left * 100 / airTop
      }
    }
    report(stamina, armor, air)
  }

  private func sendOwnState(me: Int32, token: UInt64, fd socket: Int32, to addr: sockaddr_in) {
    let pos = vec(N.getEntityCoords, I(me), 1)
    guard pos.x.isFinite, pos.y.isFinite, pos.z.isFinite else { return }
    var state: UInt16 = 0
    var vehicleModel: UInt32 = 0
    var seat: Int8 = -1
    if bool(N.isPedInAnyVehicle, I(me), 0) {
      state |= Bit.vehicle
      let car = int(N.getVehiclePedIsIn, I(me), 0)
      if car != 0 {
        vehicleModel = UInt32(truncatingIfNeeded: raw(N.getEntityModel, I(car)))
        seat = int(N.getPedInVehicleSeat, I(car), I(-1), 0) == me ? -1 : 0
      }
    }
    let player = int(N.playerId)
    if bool(N.isPedSprinting, I(me)) { state |= Bit.sprint }
    if bool(N.isPedDucking, I(me)) || bool(N.getPedStealthMovement, I(me)) { state |= Bit.crouch }
    if bool(N.isPlayerFreeAiming, I(player)) { state |= Bit.aim }
    if bool(N.isPedDeadOrDying, I(me), 1) { state |= Bit.dead }
    if bool(N.isPedSwimming, I(me)) { state |= Bit.swim }
    if bool(N.isPedFalling, I(me)) { state |= Bit.fall }
    if bool(N.isPedJumping, I(me)) { state |= Bit.jump }
    if (NusaVoiceTransport.shared.status()["txProx"] as? Bool) == true { state |= Bit.talk }
    let hp = Double(int(N.getEntityHealth, I(me))), top = Double(int(N.getEntityMaxHealth, I(me)))
    let health = top > 100 ? (hp - 100) * 100 / (top - 100) : hp
    seq &+= 1
    var packet = Self.statePacket(
      type: Self.typeState, token: token, seq: seq, x: pos.x, y: pos.y, z: pos.z,
      heading: float(N.getEntityHeading, I(me)), speed: float(N.getEntitySpeed, I(me)), state: state,
      vehicle: vehicleModel, seat: seat, health: UInt8(max(0, min(100, health))),
      armor: UInt8(max(0, min(100, int(N.getPedArmour, I(me))))))
    if Self.send(&packet, fd: socket, to: addr) {
      lock.lock(); stats.sent += 1; lock.unlock()
    }
  }

  /// Draw one remote player about 150 ms in the past, between two received samples.
  private func draw(_ src: UInt16, _ d: inout Drawn, remote r: Remote, latest s: Sample, now: Double,
                    spawnBudget: inout Int, look: Look?) {
    let p = position(r.samples, at: now - 0.15)
    let model = s.model != 0 ? s.model : Self.freemodeMale
    if d.ped != 0, !bool(N.doesEntityExist, I(d.ped)) { d = Drawn() }
    if d.ped != 0, d.model != model { remove(src); d = Drawn() }
    if d.ped == 0 {
      guard spawnBudget < 2 else { return }
      var use = model
      if !bool(N.isModelInCdimage, U(use)) || (d.asked != 0 && now - d.asked > 5) { use = Self.freemodeMale }
      call(N.requestModel, U(use))
      if d.asked == 0 { d.asked = now }
      guard bool(N.hasModelLoaded, U(use)) else { return }
      spawnBudget += 1
      let ped = int(N.createPed, 4, U(use), F(p.x), F(p.y), F(p.z), F(p.heading), 0, 0)
      call(N.setModelAsNoLongerNeeded, U(use))
      guard ped != 0 else { return }
      d.ped = ped
      d.model = model
      call(N.setEntityAsMissionEntity, I(ped), 1, 1)
      call(N.setBlockingOfNonTemporaryEvents, I(ped), 1)
      call(N.setEntityInvincible, I(ped), 1)
      call(N.setPedCanRagdoll, I(ped), 0)
      call(N.setPedDefaultComponentVariation, I(ped))
      let blip = int(N.addBlipForEntity, I(ped))
      if blip != 0 { call(N.setBlipScale, I(blip), F(0.7)); d.blip = blip }
    }
    if let look = look, d.styled != look.stamp {
      d.styled = look.stamp
      applyLook(d.ped, look)
    }

    let inCar = s.state & Bit.vehicle != 0 && s.vehicle != 0
    if inCar && s.seat == -1 {
      drive(&d, s: s, p: p)
      return
    }
    if d.vehicle != 0 { dropVehicle(&d) }
    // A passenger is drawn by the driver's car; hide the ped meanwhile.
    let hide = inCar
    if hide != d.hidden {
      d.hidden = hide
      call(N.setEntityVisible, I(d.ped), hide ? 0 : 1, 0)
      call(N.setEntityCollision, I(d.ped), hide ? 0 : 1, 0)
    }
    let at = vec(N.getEntityCoords, I(d.ped), 1)
    let gap = ((at.x - p.x) * (at.x - p.x) + (at.y - p.y) * (at.y - p.y) + (at.z - p.z) * (at.z - p.z)).squareRoot()
    if hide || gap > 6 || !gap.isFinite {
      call(N.setEntityCoordsNoOffset, I(d.ped), F(p.x), F(p.y), F(p.z), 0, 0, 0)
      call(N.setEntityHeading, I(d.ped), F(p.heading))
      return
    }
    guard now - d.lastTask > 0.2 else { return }
    d.lastTask = now
    if s.speed > 0.3 || gap > 1.0 {
      // Walk towards where the player will be half a second from now.
      let lead = 0.5
      let rad = p.heading * .pi / 180
      let tx = p.x - sin(rad) * s.speed * lead, ty = p.y + cos(rad) * s.speed * lead
      let pace = s.state & Bit.sprint != 0 || s.speed > 5 ? 3.0 : s.speed > 2.2 ? 2.0 : 1.0
      call(N.taskGoStraightToCoord, I(d.ped), F(tx), F(ty), F(p.z), F(pace), I(1000), F(p.heading), F(0.5))
    } else {
      call(N.taskStandStill, I(d.ped), I(400))
      call(N.setEntityHeading, I(d.ped), F(p.heading))
    }
  }

  private func drive(_ d: inout Drawn, s: Sample, p: (x: Double, y: Double, z: Double, heading: Double)) {
    if d.vehicle != 0, (d.vehicleModel != s.vehicle || !bool(N.doesEntityExist, I(d.vehicle))) { dropVehicle(&d) }
    if d.vehicle == 0 {
      guard bool(N.isModelInCdimage, U(s.vehicle)) else { return }
      call(N.requestModel, U(s.vehicle))
      guard bool(N.hasModelLoaded, U(s.vehicle)) else { return }
      let car = int(N.createVehicle, U(s.vehicle), F(p.x), F(p.y), F(p.z), F(p.heading), 0, 0, 0)
      call(N.setModelAsNoLongerNeeded, U(s.vehicle))
      guard car != 0 else { return }
      call(N.setEntityAsMissionEntity, I(car), 1, 1)
      call(N.setEntityInvincible, I(car), 1)
      if d.hidden {
        d.hidden = false
        call(N.setEntityVisible, I(d.ped), 1, 0)
        call(N.setEntityCollision, I(d.ped), 1, 0)
      }
      call(N.setPedIntoVehicle, I(d.ped), I(car), I(-1))
      d.vehicle = car
      d.vehicleModel = s.vehicle
    }
    call(N.setEntityCoordsNoOffset, I(d.vehicle), F(p.x), F(p.y), F(p.z), 0, 0, 0)
    call(N.setEntityHeading, I(d.vehicle), F(p.heading))
    let rad = p.heading * .pi / 180
    call(N.setEntityVelocity, I(d.vehicle), F(-sin(rad) * s.speed), F(cos(rad) * s.speed), F(0))
  }

  private func dropVehicle(_ d: inout Drawn) {
    if d.ped != 0 { call(N.clearPedTasksImmediately, I(d.ped)) }
    var car = d.vehicle
    if car != 0, bool(N.doesEntityExist, I(car)) {
      _ = withUnsafeMutablePointer(to: &car) { call(N.deleteVehicle, UInt64(UInt(bitPattern: $0))) }
    }
    d.vehicle = 0
    d.vehicleModel = 0
  }

  private func remove(_ src: UInt16) {
    guard var d = drawn.removeValue(forKey: src) else { return }
    dropVehicle(&d)
    var blip = d.blip
    if blip != 0 { _ = withUnsafeMutablePointer(to: &blip) { call(N.removeBlip, UInt64(UInt(bitPattern: $0))) } }
    var ped = d.ped
    if ped != 0, bool(N.doesEntityExist, I(ped)) {
      _ = withUnsafeMutablePointer(to: &ped) { call(N.deletePed, UInt64(UInt(bitPattern: $0))) }
    }
  }

  /// Position at `time`: between the two samples around it, or a short guess past the last one.
  private func position(_ list: [Sample], at time: Double) -> (x: Double, y: Double, z: Double, heading: Double) {
    guard let last = list.last else { return (0, 0, 0, 0) }
    if list.count >= 2 {
      for i in stride(from: list.count - 1, to: 0, by: -1) {
        let a = list[i - 1], b = list[i]
        if time >= a.at && time <= b.at && b.at > a.at {
          let t = (time - a.at) / (b.at - a.at)
          return (a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t,
                  Self.angle(a.heading, b.heading, t))
        }
      }
      let a = list[list.count - 2]
      let dt = last.at - a.at
      if time > last.at, dt > 0.01 {
        let ahead = min(time - last.at, 0.25) / dt
        return (last.x + (last.x - a.x) * ahead, last.y + (last.y - a.y) * ahead, last.z + (last.z - a.z) * ahead,
                last.heading)
      }
    }
    return (last.x, last.y, last.z, last.heading)
  }

  private static func angle(_ a: Double, _ b: Double, _ t: Double) -> Double {
    var delta = (b - a).truncatingRemainder(dividingBy: 360)
    if delta > 180 { delta -= 360 }
    if delta < -180 { delta += 360 }
    return a + delta * t
  }

  // MARK: - Native calls

  private func I(_ v: Int32) -> UInt64 { UInt64(bitPattern: Int64(v)) }
  private func I(_ v: Int) -> UInt64 { UInt64(bitPattern: Int64(v)) }
  private func U(_ v: UInt32) -> UInt64 { UInt64(v) }
  private func F(_ v: Double) -> UInt64 { UInt64(Float(v).bitPattern) }

  @discardableResult
  private func call(_ hash: UInt64, _ args: UInt64...) -> UnsafeMutablePointer<UInt64>? {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return nil }
    initFn(hash)
    for a in args { push(a) }
    return run()
  }

  private func raw(_ hash: UInt64, _ args: UInt64...) -> UInt64 {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return 0 }
    initFn(hash)
    for a in args { push(a) }
    return run()?.pointee ?? 0
  }

  private func int(_ hash: UInt64, _ args: UInt64...) -> Int32 {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return 0 }
    initFn(hash)
    for a in args { push(a) }
    return Int32(truncatingIfNeeded: run()?.pointee ?? 0)
  }

  private func bool(_ hash: UInt64, _ args: UInt64...) -> Bool {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return false }
    initFn(hash)
    for a in args { push(a) }
    return (run()?.pointee ?? 0) & 0xFF != 0
  }

  private func float(_ hash: UInt64, _ args: UInt64...) -> Double {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return 0 }
    initFn(hash)
    for a in args { push(a) }
    return Double(Float(bitPattern: UInt32(truncatingIfNeeded: run()?.pointee ?? 0)))
  }

  /// A Vector3 comes back as three 8-byte slots with the float in the low half.
  private func vec(_ hash: UInt64, _ args: UInt64...) -> (x: Double, y: Double, z: Double) {
    guard let initFn = nativeInit, let push = nativePush, let run = nativeCall else { return (.nan, .nan, .nan) }
    initFn(hash)
    for a in args { push(a) }
    guard let r = run() else { return (.nan, .nan, .nan) }
    func f(_ i: Int) -> Double { Double(Float(bitPattern: UInt32(truncatingIfNeeded: r[i]))) }
    return (f(0), f(1), f(2))
  }

  // MARK: - Bytes

  private static func statePacket(type: UInt8, token: UInt64, seq: UInt16, x: Double, y: Double, z: Double,
                                  heading: Double, speed: Double, state: UInt16, vehicle: UInt32, seat: Int8,
                                  health: UInt8, armor: UInt8) -> [UInt8] {
    var p = magic
    p.reserveCapacity(46)
    p.append(type)
    p.append(1)
    put16(&p, seq)
    put64(&p, token)
    for v in [x, y, z, heading, speed] { put32(&p, Float(v).bitPattern) }
    put16(&p, state)
    put32(&p, vehicle)
    p.append(UInt8(bitPattern: seat))
    p.append(health)
    p.append(armor)
    p.append(0)
    return p
  }

  @discardableResult
  private static func send(_ packet: inout [UInt8], fd socket: Int32, to addr: sockaddr_in) -> Bool {
    var target = addr
    let sent = packet.withUnsafeBytes { raw -> Int in
      withUnsafePointer(to: &target) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
          sendto(socket, raw.baseAddress, raw.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
    }
    return sent == packet.count
  }

  private static func put16(_ p: inout [UInt8], _ v: UInt16) { p.append(UInt8(v >> 8)); p.append(UInt8(v & 0xFF)) }
  private static func put32(_ p: inout [UInt8], _ v: UInt32) {
    for s in stride(from: 24, through: 0, by: -8) { p.append(UInt8((v >> UInt32(s)) & 0xFF)) }
  }
  private static func put64(_ p: inout [UInt8], _ v: UInt64) {
    for s in stride(from: 56, through: 0, by: -8) { p.append(UInt8((v >> UInt64(s)) & 0xFF)) }
  }
  private static func u16(_ b: [UInt8], _ o: Int) -> UInt16 { UInt16(b[o]) << 8 | UInt16(b[o + 1]) }
  private static func u32(_ b: [UInt8], _ o: Int) -> UInt32 {
    UInt32(b[o]) << 24 | UInt32(b[o + 1]) << 16 | UInt32(b[o + 2]) << 8 | UInt32(b[o + 3])
  }
  private static func f32(_ b: [UInt8], _ o: Int) -> Float { Float(bitPattern: u32(b, o)) }
}
