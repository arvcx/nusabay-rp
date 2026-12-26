import Foundation
import Darwin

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
  }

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
    var styled = false
  }

  private struct Look {
    var mother: Int, father: Int
    var resemblance: Double, skin: Double
    var hair: Int, highlight: Int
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
  private var session: (apiBase: String, token: String, lease: String)?
  private var stats = (sent: 0, received: 0, corrected: 0, drawn: 0)
  /// Script ticks; ScriptHookV runs the script once per game frame.
  private var frames: UInt64 = 0
  private var lastError = ""
  private var log: (String) -> Void = { _ in }

  // Script fiber state; only touched from the script.
  private var drawn: [UInt16: Drawn] = [:]
  private var seq: UInt16 = 0
  private var lastSend = 0.0
  private var clearAll = false
  private var announced = false
  private var correctedAt: [Double] = []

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

  private func bindScriptHook() -> Bool {
    guard let handle = dlopen(nil, RTLD_NOW),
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
      let c = app["creator"] as? [String: Any] ?? app
      func num(_ key: String) -> Double { (c[key] as? NSNumber)?.doubleValue ?? 0 }
      let look = Look(mother: Int(num("mother")), father: Int(num("father")),
                      resemblance: num("resemblance"), skin: num("skinTone"),
                      hair: Int(num("hairColour")), highlight: Int(num("hairHighlight")))
      self.lock.lock()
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
    lock.unlock()

    if wipe || !isRunning {
      if !drawn.isEmpty { for src in Array(drawn.keys) { remove(src) } }
      return
    }
    let me = int(N.playerPedId)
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
    if !d.styled, let look = look {
      d.styled = true
      call(N.setPedHeadBlendData, I(d.ped), I(look.mother), I(look.father), 0, I(look.mother), I(look.father), 0,
           F(look.resemblance), F(look.skin), F(0), 0)
      call(N.setPedHairColor, I(d.ped), I(look.hair), I(look.highlight))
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
