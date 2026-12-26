import CryptoKit
import Foundation

/// Custom objects per district, fetched only when the player comes near.
///
/// The server lists zones (centre, radius, size, content hash). A zone is downloaded once
/// per version and kept on the phone; the engine then draws each object only while the
/// player is within about 300 m of it. Nothing far away is fetched or drawn.
final class NusaZones: NSObject, URLSessionDataDelegate {
  private struct Zone {
    let id: String
    let label: String
    let x: Double
    let y: Double
    let radius: Double
    let bytes: Int
    let rev: String
    var retryAt = Date.distantPast
  }

  /// Fetch this far outside a zone, so it is ready before anything would be drawn.
  private static let ahead = 600.0
  private static let maxBytes = 512 * 1024

  private let request: (String) -> URLRequest?
  private let report: ([String: Any]) -> Void
  private let log: (String) -> Void
  private let folder: URL
  private var waiting: [Zone] = []
  private var listState = 0            // 0 not asked, 1 asking, 2 have it
  private var listRetryAt = Date.distantPast
  private var current: (zone: Zone, data: Data, reported: Date)?
  private lazy var http: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.timeoutIntervalForRequest = 15
    return URLSession(configuration: c, delegate: self, delegateQueue: .main)
  }()

  init(folder: URL, request: @escaping (String) -> URLRequest?, report: @escaping ([String: Any]) -> Void, log: @escaping (String) -> Void) {
    self.folder = folder
    self.request = request
    self.report = report
    self.log = log
    super.init()
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  /// Main thread, about once a second.
  func player(x: Double, y: Double) {
    let now = Date()
    if listState == 0, now >= listRetryAt { fetchList() }
    guard current == nil,
          let i = waiting.firstIndex(where: { hypot($0.x - x, $0.y - y) < $0.radius + NusaZones.ahead && now >= $0.retryAt }) else { return }
    let zone = waiting[i]
    if let data = try? Data(contentsOf: file(zone)), load(data, zone) {
      waiting.remove(at: i)
      return
    }
    guard let req = request("zones/" + zone.id) else { return }
    current = (zone, Data(), now)
    report(progress(zone, 0))
    http.dataTask(with: req).resume()
  }

  private func fetchList() {
    guard let req = request("zones") else { return }
    listState = 1
    http.dataTask(with: req) { [weak self] data, response, _ in
      guard let self = self else { return }
      guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
            let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            let list = body["zones"] as? [[String: Any]] else {
        self.listState = 0
        self.listRetryAt = Date().addingTimeInterval(60)
        return
      }
      self.listState = 2
      self.waiting = list.prefix(200).compactMap { item in
        let safe = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-_")
        guard let id = item["id"] as? String, !id.isEmpty, id.count <= 40, id.unicodeScalars.allSatisfy({ safe.contains($0) }),
              let rev = item["rev"] as? String, rev.count == 64, rev.unicodeScalars.allSatisfy({ safe.contains($0) }),
              let x = item["x"] as? NSNumber, let y = item["y"] as? NSNumber, let radius = item["radius"] as? NSNumber,
              let bytes = (item["bytes"] as? NSNumber)?.intValue, bytes > 0, bytes <= NusaZones.maxBytes else { return nil }
        return Zone(id: id, label: item["label"] as? String ?? id, x: x.doubleValue, y: y.doubleValue,
                    radius: min(5000, max(0, radius.doubleValue)), bytes: bytes, rev: rev)
      }
      self.dropOldFiles()
      self.log("zones: \(self.waiting.count) listed")
    }.resume()
  }

  private func file(_ zone: Zone) -> URL { folder.appendingPathComponent("\(zone.id)-\(zone.rev).txt") }

  private func dropOldFiles() {
    let keep = Set(waiting.map { file($0).lastPathComponent })
    for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where name.hasSuffix(".txt") && !keep.contains(name) {
      try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
    }
  }

  /// Only an exact copy of what the server listed reaches the engine's parser.
  private func load(_ data: Data, _ zone: Zone) -> Bool {
    let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    guard hash == zone.rev, let text = String(data: data, encoding: .utf8) else { return false }
    let lines = text.split(separator: "\n").filter { ($0.hasPrefix("O\t") || $0.hasPrefix("H\t")) && $0.utf8.count < 511 }
    NusaGame.place(lines.joined(separator: "\n") + "\n")
    log("zones: \(zone.id) placed, \(lines.count) object(s)")
    return true
  }

  private func progress(_ zone: Zone, _ received: Int) -> [String: Any] {
    ["label": zone.label, "received": received, "total": zone.bytes]
  }

  // MARK: - Download

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard var c = current else { return }
    c.data.append(data)
    if c.data.count > NusaZones.maxBytes { dataTask.cancel() }
    if Date().timeIntervalSince(c.reported) > 0.2 {
      c.reported = Date()
      report(progress(c.zone, c.data.count))
    }
    current = c
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let c = current else { return }
    current = nil
    let good = error == nil && (task.response as? HTTPURLResponse)?.statusCode == 200 && load(c.data, c.zone)
    guard let i = waiting.firstIndex(where: { $0.id == c.zone.id }) else { return }
    if good {
      try? c.data.write(to: file(c.zone), options: .atomic)
      waiting.remove(at: i)
      report(["label": c.zone.label, "done": true])
    } else {
      waiting[i].retryAt = Date().addingTimeInterval(45)
      log("zones: \(c.zone.id) failed: \(error?.localizedDescription ?? "status or content")")
      report(["label": c.zone.label, "error": true])
    }
  }
}
