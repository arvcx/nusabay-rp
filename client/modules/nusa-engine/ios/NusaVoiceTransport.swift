import Foundation
import AVFoundation
import Darwin

/// Real-time voice transport for NusaBay Roleplay.
///
/// Captures the microphone with AVAudioEngine, converts to 16 kHz mono PCM,
/// encodes G.711 u-law and streams 20 ms frames over UDP to the NusaBay voice
/// relay. The relay only forwards proximity frames inside the speaker's
/// whisper/normal/shout range and radio frames to players tuned to the same
/// channel/MHz. Incoming frames are decoded and mixed with AVAudioPlayerNode so
/// voice stays isolated from the phone-call / game audio paths.
final class NusaVoiceTransport {
  static let shared = NusaVoiceTransport()

  private let audioQueue = DispatchQueue(label: "loc.nusabay.voice.audio", qos: .userInteractive)
  private let stateLock = NSLock()

  private var running = false
  private var generation: UInt64 = 0
  private var sourceId: UInt32 = 0
  private var token: UInt64 = 0
  private var seq: UInt16 = 0
  private var txProx = false
  private var txRadio = false

  private var engine: AVAudioEngine?
  private var tapInstalled = false
  private var players: [AVAudioPlayerNode] = []
  private var slotSource: [UInt32] = []
  private var lastHeard: [UInt32: TimeInterval] = [:]
  private var playbackFormat: AVAudioFormat?
  private var captureFormat: AVAudioFormat?
  private var captureConverter: AVAudioConverter?
  private var captureCapacity: AVAudioFrameCount = 320

  private var sockFd: Int32 = -1
  private var serverAddr = sockaddr_in()
  private var recvThread: Thread?
  private var keepalive: DispatchSourceTimer?

  private var sentFrames = 0
  private var recvFrames = 0
  private var lastError = ""
  private var hostLabel = ""
  private var portLabel = 0

  private static let poolSize = 24
  private static let magic: [UInt8] = [0x4E, 0x56, 0x58, 0x31] // "NVX1"

  private static let ulawTable: [Int16] = {
    (0..<256).map { i -> Int16 in
      let u = ~UInt8(i)
      let sign = (u & 0x80) != 0
      let exponent = Int((u >> 4) & 0x07)
      let mantissa = Int(u & 0x0F)
      var sample = ((mantissa << 3) + 0x84) << exponent
      sample -= 0x84
      return Int16(sign ? -sample : sample)
    }
  }()

  // MARK: - Public JS bridge

  func start(configJSON: String, resolve: @escaping (String) -> Void) {
    guard let data = configJSON.data(using: .utf8),
          let cfg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      resolve("{\"ok\":false,\"error\":\"Konfigurasi voice tidak valid\"}")
      return
    }
    let host = NusaVoiceTransport.cfgString(cfg, "host")
    let port = Int(NusaVoiceTransport.cfgString(cfg, "port", "49625")) ?? 49625
    let tokenRaw = NusaVoiceTransport.cfgString(cfg, "token", "0")
    let tokenHex = tokenRaw.hasPrefix("0x") ? String(tokenRaw.dropFirst(2)) : tokenRaw
    let token = UInt64(tokenRaw) ?? UInt64(tokenHex, radix: 16) ?? 0
    let source = UInt32(NusaVoiceTransport.cfgString(cfg, "source", "0")) ?? 0
    let sampleRate = Int(NusaVoiceTransport.cfgString(cfg, "sampleRate", "16000")) ?? 16000
    guard !host.isEmpty, port > 0, port <= 65535, token != 0 else {
      resolve("{\"ok\":false,\"error\":\"Konfigurasi voice tidak lengkap\"}")
      return
    }

    stateLock.lock()
    generation &+= 1
    let myGen = generation
    stateLock.unlock()

    let begin: (Bool) -> Void = { [weak self] granted in
      guard let self = self else { return }
      guard granted else {
        self.stateLock.lock(); self.lastError = "Izin mikrofon ditolak"; self.stateLock.unlock()
        resolve("{\"ok\":false,\"error\":\"Izin mikrofon ditolak\"}")
        return
      }
      self.audioQueue.async {
        self.stateLock.lock()
        let stillCurrent = self.generation == myGen
        self.stateLock.unlock()
        if !stillCurrent {
          resolve("{\"ok\":false,\"cancelled\":true}")
          return
        }
        let result = self.startLocked(host: host, port: port, token: token, source: source,
                                      sampleRate: sampleRate, generation: myGen)
        resolve(result)
      }
    }

    let askPermission: () -> Void = {
      AVAudioSession.sharedInstance().requestRecordPermission { granted in begin(granted) }
    }
    if Thread.isMainThread {
      askPermission()
    } else {
      DispatchQueue.main.async { askPermission() }
    }
  }

  func stop() {
    stateLock.lock()
    generation &+= 1
    stateLock.unlock()
    audioQueue.sync {
      self.teardownLocked()
    }
  }

  func setTx(prox: Bool, radio: Bool) {
    stateLock.lock()
    txProx = prox
    txRadio = radio
    stateLock.unlock()
  }

  func status() -> [String: Any] {
    stateLock.lock()
    defer { stateLock.unlock() }
    return [
      "running": running,
      "source": Int(sourceId),
      "host": hostLabel,
      "port": portLabel,
      "txProx": txProx,
      "txRadio": txRadio,
      "sentFrames": sentFrames,
      "recvFrames": recvFrames,
      "listening": players.count,
      "error": lastError,
    ]
  }

  // MARK: - Lifecycle (audioQueue)

  private func startLocked(host: String, port: Int, token: UInt64, source: UInt32,
                           sampleRate: Int, generation: UInt64) -> String {
    teardownLocked()

    guard let resolved = resolveHost(host, port) else {
      return errorJSON("Host voice tidak bisa di-resolve: \(host)")
    }
    let fd = socket(AF_INET, SOCK_DGRAM, 0)
    guard fd >= 0 else {
      return errorJSON("Socket voice gagal dibuat")
    }
    var tv = timeval(tv_sec: 0, tv_usec: 200_000)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    var bufSize: Int32 = 256 * 1024
    setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &bufSize, socklen_t(MemoryLayout<Int32>.size))
    setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &bufSize, socklen_t(MemoryLayout<Int32>.size))

    stateLock.lock()
    sockFd = fd
    serverAddr = resolved
    self.token = token
    sourceId = source
    self.seq = 0
    txProx = false
    txRadio = false
    hostLabel = host
    portLabel = port
    sentFrames = 0
    recvFrames = 0
    lastError = ""
    running = true
    stateLock.unlock()

    let receive = Thread { [weak self] in
      self?.receiveLoop(fd: fd, generation: generation)
    }
    receive.name = "NusaVoiceUDP"
    receive.qualityOfService = .userInteractive
    receive.start()
    recvThread = receive

    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .voiceChat,
                              options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers])
      try session.setActive(true, options: [])

      let eng = AVAudioEngine()
      let input = eng.inputNode
      let inFmt = input.outputFormat(forBus: 0)
      guard inFmt.sampleRate > 0, inFmt.channelCount > 0 else {
        throw NSError(domain: "NusaVoice", code: 11,
                      userInfo: [NSLocalizedDescriptionKey: "Format input mikrofon tidak tersedia"])
      }
      let sr = Double(sampleRate > 0 ? sampleRate : 16000)
      guard let outFmt = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sr,
                                       channels: 1, interleaved: true),
            let pFmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sr,
                                     channels: 1, interleaved: false),
            let converter = AVAudioConverter(from: inFmt, to: outFmt) else {
        throw NSError(domain: "NusaVoice", code: 12,
                      userInfo: [NSLocalizedDescriptionKey: "Converter audio gagal dibuat"])
      }
      captureFormat = outFmt
      playbackFormat = pFmt
      captureConverter = converter
      captureCapacity = AVAudioFrameCount(max(320, Int(sr * 0.03)))

      players = []
      slotSource = []
      for _ in 0..<NusaVoiceTransport.poolSize {
        let node = AVAudioPlayerNode()
        eng.attach(node)
        eng.connect(node, to: eng.mainMixerNode, format: pFmt)
        players.append(node)
        slotSource.append(0)
      }
      lastHeard = [:]
      engine = eng

      let frames = AVAudioFrameCount(max(320, Int(inFmt.sampleRate * 0.02)))
      input.installTap(onBus: 0, bufferSize: frames, format: inFmt) { [weak self] buffer, _ in
        self?.captureTap(buffer)
      }
      tapInstalled = true
      eng.prepare()
      try eng.start()

      let timer = DispatchSource.makeTimerSource(queue: audioQueue)
      timer.schedule(deadline: .now() + .milliseconds(300), repeating: .seconds(2), leeway: .milliseconds(100))
      timer.setEventHandler { [weak self] in self?.tick() }
      keepalive = timer
      timer.resume()
      sendPing()

      return "{\"ok\":true,\"source\":\(source),\"host\":\(jsonEscape(host)),\"port\":\(port)}"
    } catch {
      lastError = error.localizedDescription
      teardownLocked()
      return errorJSON(error.localizedDescription)
    }
  }

  private func teardownLocked() {
    keepalive?.cancel()
    keepalive = nil
    if let eng = engine {
      if tapInstalled {
        eng.inputNode.removeTap(onBus: 0)
        tapInstalled = false
      }
      eng.stop()
    }
    engine = nil
    players = []
    slotSource = []
    lastHeard = [:]
    playbackFormat = nil
    captureFormat = nil
    captureConverter = nil

    stateLock.lock()
    if sockFd >= 0 {
      close(sockFd)
      sockFd = -1
    }
    running = false
    txProx = false
    txRadio = false
    stateLock.unlock()
    recvThread = nil
  }

  private func tick() {
    let now = Date().timeIntervalSinceReferenceDate
    var stale: [UInt32] = []
    for (src, t) in lastHeard where now - t > 4.0 {
      stale.append(src)
    }
    for src in stale {
      lastHeard.removeValue(forKey: src)
      if let idx = slotSource.firstIndex(of: src) {
        players[idx].stop()
        slotSource[idx] = 0
      }
    }
    sendPing()
  }

  // MARK: - Capture (audio render thread)

  private func captureTap(_ buffer: AVAudioPCMBuffer) {
    stateLock.lock()
    let active = running
    let doProx = txProx
    let doRadio = txRadio
    stateLock.unlock()
    guard active, doProx || doRadio,
          let converter = captureConverter,
          let outFmt = captureFormat else { return }

    let inRate = buffer.format.sampleRate
    guard inRate > 0 else { return }
    let ratio = outFmt.sampleRate / inRate
    let cap = AVAudioFrameCount(max(Double(captureCapacity), Double(buffer.frameLength) * ratio + 64))
    guard let outBuf = AVAudioPCMBuffer(pcmFormat: outFmt, frameCapacity: cap) else { return }
    var supplied = false
    var convError: NSError?
    let status = converter.convert(to: outBuf, error: &convError) { _, outStatus in
      if supplied {
        outStatus.pointee = .noDataNow
        return nil
      }
      supplied = true
      outStatus.pointee = .haveData
      return buffer
    }
    guard status != .error, outBuf.frameLength > 0,
          let samples = outBuf.int16ChannelData?[0] else { return }
    let count = Int(outBuf.frameLength)
    guard count > 0, count <= 1024 else { return }
    var payload = [UInt8](repeating: 0, count: count)
    for i in 0..<count {
      payload[i] = NusaVoiceTransport.encodeUlaw(samples[i])
    }
    if doProx {
      sendPacket(type: 2, payload: payload)
    }
    if doRadio {
      sendPacket(type: 3, payload: payload)
    }
  }

  // MARK: - UDP send / receive

  private func sendPing() {
    sendPacket(type: 1, payload: [])
  }

  private func sendPacket(type: UInt8, payload: [UInt8]) {
    stateLock.lock()
    guard running, sockFd >= 0 else {
      stateLock.unlock()
      return
    }
    let fd = sockFd
    let addr = serverAddr
    let tok = token
    let s = seq
    seq &+= 1
    stateLock.unlock()

    var pkt = [UInt8]()
    pkt.reserveCapacity(16 + payload.count)
    pkt.append(contentsOf: NusaVoiceTransport.magic)
    pkt.append(type)
    pkt.append(0)
    pkt.append(UInt8((s >> 8) & 0xFF))
    pkt.append(UInt8(s & 0xFF))
    for shift in stride(from: 56, through: 0, by: -8) {
      pkt.append(UInt8((tok >> UInt64(shift)) & 0xFF))
    }
    pkt.append(contentsOf: payload)

    var target = addr
    let sent = pkt.withUnsafeBytes { raw -> Int in
      withUnsafePointer(to: &target) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
          sendto(fd, raw.baseAddress, raw.count, 0, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
    }
    if sent > 0 {
      stateLock.lock()
      sentFrames += 1
      stateLock.unlock()
    }
  }

  private func receiveLoop(fd: Int32, generation: UInt64) {
    var buf = [UInt8](repeating: 0, count: 1500)
    while isActive(generation: generation) {
      var from = sockaddr_in()
      var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
      let n = buf.withUnsafeMutableBytes { raw -> Int in
        withUnsafeMutablePointer(to: &from) { ptr in
          ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
            recvfrom(fd, raw.baseAddress, raw.count, 0, sa, &fromLen)
          }
        }
      }
      if n <= 0 {
        if !isActive(generation: generation) { break }
        if errno == EAGAIN || errno == EWOULDBLOCK {
          continue
        }
        if errno == EBADF || errno == EINVAL {
          break
        }
        continue
      }
      if n >= 16 && buf[0] == 0x4E && buf[1] == 0x56 && buf[2] == 0x58 && buf[3] == 0x31 && buf[4] == 0x11 {
        let kind = buf[5]
        let src = (UInt32(buf[8]) << 24) | (UInt32(buf[9]) << 16) | (UInt32(buf[10]) << 8) | UInt32(buf[11])
        let gain = buf[12]
        let payload = Array(buf[16..<n])
        audioQueue.async { [weak self] in
          guard let self = self else { return }
          self.stateLock.lock()
          let active = self.running && self.generation == generation
          self.stateLock.unlock()
          if active {
            self.enqueuePlayback(kind: kind, source: src, gain: gain, payload: payload, generation: generation)
          }
        }
      }
    }
  }

  private func isActive(generation: UInt64) -> Bool {
    stateLock.lock()
    let ok = running && self.generation == generation
    stateLock.unlock()
    return ok
  }

  // MARK: - Playback (audioQueue)

  private func enqueuePlayback(kind: UInt8, source: UInt32, gain: UInt8,
                               payload: [UInt8], generation: UInt64) {
    guard let eng = engine, eng.isRunning, !payload.isEmpty, payload.count <= 1024,
          let pFmt = playbackFormat else { return }
    guard let idx: Int = {
      if let existing = slotSource.firstIndex(of: source) { return existing }
      if let free = slotSource.firstIndex(of: 0) { return free }
      return nil
    }() else { return }
    if slotSource[idx] != source {
      slotSource[idx] = source
      players[idx].stop()
    }
    let node = players[idx]
    lastHeard[source] = Date().timeIntervalSinceReferenceDate
    node.volume = max(0.05, Float(gain) / 255.0)
    guard let buf = AVAudioPCMBuffer(pcmFormat: pFmt, frameCapacity: AVAudioFrameCount(payload.count)) else { return }
    buf.frameLength = AVAudioFrameCount(payload.count)
    guard let chan = buf.floatChannelData?[0] else { return }
    for i in 0..<payload.count {
      chan[i] = Float(NusaVoiceTransport.ulawTable[Int(payload[i])]) / 32768.0
    }
    if !node.isPlaying {
      node.play()
    }
    node.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
    stateLock.lock()
    recvFrames += 1
    stateLock.unlock()
  }

  // MARK: - Helpers

  private func resolveHost(_ host: String, _ port: Int) -> sockaddr_in? {
    var hints = addrinfo()
    hints.ai_family = AF_INET
    hints.ai_socktype = SOCK_DGRAM
    hints.ai_protocol = IPPROTO_UDP
    var res: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, String(port), &hints, &res) == 0, let first = res else { return nil }
    defer { freeaddrinfo(first) }
    guard let sa = first.pointee.ai_addr else { return nil }
    return sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
  }

  private static func encodeUlaw(_ sample: Int16) -> UInt8 {
    var s = Int(sample)
    let sign: UInt8 = s < 0 ? 0x80 : 0
    if s < 0 { s = -s }
    if s > 32635 { s = 32635 }
    s += 0x84
    var exponent = 7
    var mask = 0x4000
    while exponent > 0 && (s & mask) == 0 {
      exponent -= 1
      mask >>= 1
    }
    let mantissa = (s >> (exponent + 3)) & 0x0F
    let byte = UInt8((exponent << 4) | mantissa)
    return ~(byte | sign)
  }

  private static func cfgString(_ cfg: [String: Any], _ key: String, _ fallback: String = "") -> String {
    guard let value = cfg[key] else { return fallback }
    if let str = value as? String { return str }
    return String(describing: value)
  }

  private func jsonEscape(_ value: String) -> String {
    return value
      .replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "\"", with: "\\\"")
      .replacingOccurrences(of: "\n", with: " ")
  }

  private func errorJSON(_ message: String) -> String {
    return "{\"ok\":false,\"error\":\"\(jsonEscape(message))\"}"
  }
}
