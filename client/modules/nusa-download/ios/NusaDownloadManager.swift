import Foundation
import UIKit
import ActivityKit

struct NusaDownloadJob: Codable {
  var id: String
  var url: String
  var destination: String
  var headers: [String: String]
  var expectedBytes: Int64
  var bytesTotal: Int64
  var bytesDone: Int64
  var status: String
  var error: String
  var title: String
  var detail: String
  var createdAt: Double
  var updatedAt: Double
  var retryCount: Int

  var partPath: String { destination + ".nusabay.part" }

  func resumePath(_ support: URL) -> URL {
    let safe = id.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
    return support.appendingPathComponent("resume_\(safe).data")
  }
}

final class NusaDownloadManager: NSObject, URLSessionDelegate, URLSessionDownloadDelegate {
  static let shared = NusaDownloadManager()
  static let sessionIdentifier = "com.nusabay.client.downloads"

  private let lock = NSRecursiveLock()
  private var session: URLSession!
  private var jobs: [NusaDownloadJob] = []
  private var activeTaskJob: [Int: String] = [:]
  private var activeTasks: [Int: URLSessionDownloadTask] = [:]
  private var startingJobs: Set<String> = []
  private var progressStamps: [String: TimeInterval] = [:]
  private var lastPersist: TimeInterval = 0
  private var maxConcurrent = 6
  private var completionHandlers: [String: () -> Void] = [:]
  private var lastTick: TimeInterval = 0

  var eventSink: ((String, [String: Any?]) -> Void)?

  private var liveTitle = "NusaBay Download"
  private var liveSubtitle = "Menyiapkan download..."
  private var livePhase = "downloading"
  private var liveOverrideDetail = ""
  private var liveStartedAt = Date()
  private var lastLiveUpdate: TimeInterval = 0
  private var sessionReady = false

  private var supportDir: URL {
    let fm = FileManager.default
    let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? fm.temporaryDirectory
    let dir = base.appendingPathComponent("NusaBay", isDirectory: true)
    if !fm.fileExists(atPath: dir.path) {
      try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  private var stateFile: URL { supportDir.appendingPathComponent("downloads.json") }

  override init() {
    super.init()
    loadJobs()
  }

  // MARK: - Session

  func ensureSession() {
    lock.lock()
    defer { lock.unlock() }
    if session == nil {
      let config = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
      config.sessionSendsLaunchEvents = true
      config.isDiscretionary = false
      config.shouldUseExtendedBackgroundIdleMode = true
      config.timeoutIntervalForRequest = 60
      config.timeoutIntervalForResource = 60 * 60 * 24 * 3
      config.httpMaximumConnectionsPerHost = 8
      let queue = OperationQueue()
      queue.maxConcurrentOperationCount = 1
      queue.name = "nusabay.download.session"
      session = URLSession(configuration: config, delegate: self, delegateQueue: queue)
      sessionReady = true
    }
    let s = session!
    s.getAllTasks { [weak self] tasks in
      guard let self else { return }
      self.lock.lock()
      for t in tasks {
        if let id = t.taskDescription, !id.isEmpty {
          self.activeTaskJob[t.taskIdentifier] = id
          if let d = t as? URLSessionDownloadTask { self.activeTasks[t.taskIdentifier] = d }
        }
      }
      let hasWork = self.jobs.contains { $0.status == "queued" }
      self.lock.unlock()
      if hasWork { self.pump() }
    }
  }

  private func handleBackgroundEvents(completion: @escaping () -> Void) {
    let key = Self.sessionIdentifier
    lock.lock()
    completionHandlers[key] = completion
    lock.unlock()
    ensureSession()
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
      self?.finishEvents(key)
    }
  }

  private func finishEvents(_ key: String) {
    lock.lock()
    let handler = completionHandlers.removeValue(forKey: key)
    lock.unlock()
    if let handler { DispatchQueue.main.async { handler() } }
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    if let id = session.configuration.identifier {
      finishEvents(id)
    }
  }

  // MARK: - Persistence

  private func loadJobs() {
    guard let data = try? Data(contentsOf: stateFile),
          let decoded = try? JSONDecoder().decode([NusaDownloadJob].self, from: data) else { return }
    jobs = decoded.map { j in
      var copy = j
      if copy.status == "downloading" { copy.status = "queued" }
      return copy
    }
    if let idx = jobs.lastIndex(where: { $0.status == "downloading" || $0.status == "queued" || $0.status == "paused" }) {
      liveTitle = jobs[idx].title.isEmpty ? "NusaBay Download" : jobs[idx].title
    }
  }

  private func persist(force: Bool = false) {
    let now = Date().timeIntervalSince1970
    if !force && now - lastPersist < 0.8 { return }
    lastPersist = now
    let snapshot: [NusaDownloadJob]
    lock.lock()
    snapshot = jobs
    lock.unlock()
    do {
      let data = try JSONEncoder().encode(snapshot)
      try data.write(to: stateFile, options: .atomic)
    } catch {
      nlog("persist error \(error.localizedDescription)")
    }
  }

  private func nlog(_ text: String) {
    NSLog("[NusaDownload] %@", text)
  }

  // MARK: - Public API

  func start(payload: String) -> [String: Any?] {
    var incoming: [[String: Any]] = []
    if let data = payload.data(using: .utf8),
       let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      if let t = root["title"] as? String, !t.isEmpty { liveTitle = t }
      if let s = root["subtitle"] as? String { liveSubtitle = s }
      if let phase = root["phase"] as? String, !phase.isEmpty { livePhase = phase }
      incoming = (root["jobs"] as? [[String: Any]]) ?? []
    }
    ensureSession()
    lock.lock()
    var changed = false
    for raw in incoming {
      guard let id = raw["id"] as? String, !id.isEmpty,
            let url = raw["url"] as? String, !url.isEmpty,
            let dest = raw["destination"] as? String, !dest.isEmpty else { continue }
      let expected = asInt64(raw["expectedBytes"])
      let headers = (raw["headers"] as? [String: String]) ?? [:]
      let title = (raw["title"] as? String) ?? liveTitle
      let detail = (raw["detail"] as? String) ?? ""
      if let idx = jobs.firstIndex(where: { $0.id == id }) {
        var j = jobs[idx]
        if j.url != url || j.destination != dest {
          try? FileManager.default.removeItem(atPath: j.partPath)
          try? FileManager.default.removeItem(at: j.resumePath(supportDir))
          j.url = url
          j.destination = dest
          j.bytesDone = 0
          j.bytesTotal = expected
          j.status = "queued"
          j.error = ""
          j.retryCount = 0
        }
        j.expectedBytes = expected
        j.headers = headers
        j.title = title
        j.detail = detail
        j.updatedAt = Date().timeIntervalSince1970
        if j.status == "paused" || j.status == "error" || j.status == "queued" {
          j.status = "queued"
          j.error = ""
        }
        if j.status == "done" {
          let size = fileSize(j.destination)
          if expected > 0 && size != expected {
            j.status = "queued"
            j.bytesDone = 0
            j.error = ""
          }
        }
        jobs[idx] = j
        changed = true
      } else {
        let now = Date().timeIntervalSince1970
        let destSize = fileSize(dest)
        if expected > 0 && destSize == expected {
          jobs.append(NusaDownloadJob(
            id: id, url: url, destination: dest, headers: headers, expectedBytes: expected,
            bytesTotal: expected, bytesDone: expected, status: "done", error: "", title: title,
            detail: detail, createdAt: now, updatedAt: now, retryCount: 0
          ))
        } else {
          if destSize > 0 && expected > 0 && destSize != expected {
            try? FileManager.default.removeItem(atPath: dest)
          }
          jobs.append(NusaDownloadJob(
            id: id, url: url, destination: dest, headers: headers, expectedBytes: expected,
            bytesTotal: expected, bytesDone: fileSize(dest + ".nusabay.part"), status: "queued", error: "",
            title: title, detail: detail, createdAt: now, updatedAt: now, retryCount: 0
          ))
        }
        changed = true
      }
    }
    if livePhase == "done" || livePhase.isEmpty { livePhase = "downloading" }
    if liveOverrideDetail.isEmpty || livePhase == "downloading" { livePhase = "downloading" }
    lock.unlock()
    if changed { persist(force: true) }
    pump()
    updateLive(force: true)
    let all = snapshotJobs()
    for j in all where incoming.contains(where: { ($0["id"] as? String) == j.id }) {
      emit(j)
    }
    return ["ok": true, "jobs": all.map(publicJob)]
  }

  func resume(payload: String) -> [String: Any?] {
    ensureSession()
    lock.lock()
    var changed = false
    for i in jobs.indices {
      if jobs[i].status == "paused" || jobs[i].status == "error" {
        jobs[i].status = "queued"
        jobs[i].error = ""
        jobs[i].retryCount = 0
        jobs[i].updatedAt = Date().timeIntervalSince1970
        changed = true
      }
    }
    if livePhase == "done" || livePhase == "error" { livePhase = "downloading" }
    lock.unlock()
    if changed { persist(force: true) }
    pump()
    updateLive(force: true)
    return ["ok": true, "jobs": snapshotJobs().map(publicJob)]
  }

  func pause(payload: String) -> [String: Any?] {
    let ids = parseIds(payload)
    lock.lock()
    let targets = jobs.filter { ids.isEmpty || ids.contains($0.id) }
    var tasks: [URLSessionDownloadTask] = []
    for var j in targets {
      if j.status == "queued" {
        j.status = "paused"
        j.updatedAt = Date().timeIntervalSince1970
        if let idx = jobs.firstIndex(where: { $0.id == j.id }) { jobs[idx] = j }
        persist(force: true)
        continue
      }
      if j.status == "downloading" {
        j.status = "paused"
        j.updatedAt = Date().timeIntervalSince1970
        if let idx = jobs.firstIndex(where: { $0.id == j.id }) { jobs[idx] = j }
        for (tid, jid) in activeTaskJob where jid == j.id {
          if let t = activeTasks[tid] { tasks.append(t) }
        }
      }
    }
    lock.unlock()
    for task in tasks {
      task.cancel(byProducingResumeData: { [weak self] data in
        guard let self else { return }
        let jid = task.taskDescription ?? ""
        if let data, !data.isEmpty {
          let support = self.supportDir
          if let j = self.job(jid) {
            try? data.write(to: j.resumePath(support), options: .atomic)
          }
        }
        self.persist(force: true)
        self.updateLive(force: true)
      })
    }
    let snap = snapshotJobs()
    if !tasks.isEmpty { persist(force: true) }
    updateLive(force: true)
    return ["ok": true, "jobs": snap.map(publicJob)]
  }

  func list() -> [String: Any?] {
    ["ok": true, "jobs": snapshotJobs().map(publicJob)]
  }

  func clear(payload: String) -> [String: Any?] {
    let ids = parseIds(payload)
    lock.lock()
    let targets = jobs.filter { ids.isEmpty || ids.contains($0.id) || $0.status == "done" || $0.status == "error" }
    for j in targets {
      for (tid, jid) in activeTaskJob where jid == j.id {
        activeTasks[tid]?.cancel()
        activeTasks.removeValue(forKey: tid)
      }
      try? FileManager.default.removeItem(at: j.resumePath(supportDir))
      if ids.contains(j.id) {
        jobs.removeAll { $0.id == j.id }
      }
    }
    if ids.isEmpty {
      jobs.removeAll { $0.status == "done" || $0.status == "error" }
    }
    lock.unlock()
    persist(force: true)
    updateLive(force: true)
    return ["ok": true, "jobs": snapshotJobs().map(publicJob)]
  }

  func updateLiveActivity(payload: String) {
    if let data = payload.data(using: .utf8),
       let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      if let t = root["title"] as? String, !t.isEmpty { liveTitle = t }
      if let s = root["subtitle"] as? String { liveSubtitle = s }
      if let phase = root["phase"] as? String { livePhase = phase }
      if let detail = root["detail"] as? String { liveOverrideDetail = detail }
      if let pct = root["percent"] as? Double { livePercentOverride = max(0, min(100, Int(pct))) }
      if let pct = root["percent"] as? Int { livePercentOverride = max(0, min(100, pct)) }
      if livePhase == "preparing" || livePhase == "extracting" || livePhase == "done" || livePhase == "paused" {
        // keep override
      } else {
        liveOverrideDetail = ""
        livePercentOverride = nil
      }
    }
    updateLive(force: true)
  }

  private var livePercentOverride: Int?

  // MARK: - Pump

  private func pump() {
    ensureSession()
    lock.lock()
    var activeCount = Set(activeTaskJob.values).count + startingJobs.count
    let queued = jobs.filter { $0.status == "queued" && !startingJobs.contains($0.id) && !activeTaskJob.values.contains($0.id) }
    var toStart: [NusaDownloadJob] = []
    for j in queued {
      if activeCount >= maxConcurrent { break }
      startingJobs.insert(j.id)
      activeCount += 1
      toStart.append(j)
    }
    lock.unlock()
    for j in toStart { begin(j) }
  }

  private func begin(_ job: NusaDownloadJob) {
    let s = session!
    let fm = FileManager.default
    let destURL = URL(fileURLWithPath: job.destination)
    let dir = destURL.deletingLastPathComponent()
    try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let support = supportDir
    let resumeURL = job.resumePath(support)
    var task: URLSessionDownloadTask
    var startOffset: Int64 = 0
    if let data = try? Data(contentsOf: resumeURL), !data.isEmpty {
      task = s.downloadTask(withResumeData: data)
      startOffset = job.bytesDone
      nlog("resumeData \(job.id) bytes=\(job.bytesDone)")
    } else {
      var req = URLRequest(url: URL(string: job.url)!)
      req.httpMethod = "GET"
      req.cachePolicy = .reloadIgnoringLocalCacheData
      for (k, v) in job.headers { req.setValue(v, forHTTPHeaderField: k) }
      let partSize = fileSize(job.partPath)
      if partSize > 0 && (job.expectedBytes <= 0 || partSize < job.expectedBytes) {
        req.setValue("bytes=\(partSize)-", forHTTPHeaderField: "Range")
        startOffset = partSize
        nlog("range resume \(job.id) from=\(partSize)")
      } else if partSize > 0 && job.expectedBytes > 0 && partSize == job.expectedBytes {
        try? fm.removeItem(atPath: job.destination)
        if fm.fileExists(atPath: job.partPath) {
          try? fm.moveItem(atPath: job.partPath, toPath: job.destination)
        }
        completeLocally(job)
        return
      }
      task = s.downloadTask(with: req)
    }
    task.taskDescription = job.id
    lock.lock()
    startingJobs.remove(job.id)
    activeTaskJob[task.taskIdentifier] = job.id
    activeTasks[task.taskIdentifier] = task
    if let idx = jobs.firstIndex(where: { $0.id == job.id }) {
      jobs[idx].status = "downloading"
      jobs[idx].bytesDone = max(jobs[idx].bytesDone, startOffset)
      if jobs[idx].bytesTotal <= 0 { jobs[idx].bytesTotal = jobs[idx].expectedBytes }
      jobs[idx].updatedAt = Date().timeIntervalSince1970
    }
    lock.unlock()
    persist(force: true)
    updateLive(force: true)
    task.resume()
  }

  private func completeLocally(_ job: NusaDownloadJob) {
    lock.lock()
    if let idx = jobs.firstIndex(where: { $0.id == job.id }) {
      let size = fileSize(jobs[idx].destination)
      jobs[idx].status = "done"
      jobs[idx].error = ""
      jobs[idx].bytesDone = size
      jobs[idx].bytesTotal = size
      jobs[idx].updatedAt = Date().timeIntervalSince1970
      let doneJob = jobs[idx]
      lock.unlock()
      try? FileManager.default.removeItem(at: doneJob.resumePath(supportDir))
      persist(force: true)
      emit(doneJob)
      updateLive(force: true)
      pump()
    } else {
      lock.unlock()
    }
  }

  // MARK: - URLSession delegate

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
    guard let id = downloadTask.taskDescription, !id.isEmpty else { return }
    let response = downloadTask.response as? HTTPURLResponse
    var offset: Int64 = 0
    var total: Int64 = 0
    if let resp = response {
      if resp.statusCode == 206,
         let cr = resp.value(forHTTPHeaderField: "Content-Range"),
         let parsed = parseContentRange(cr) {
        offset = parsed.start
        total = parsed.total
      } else if totalBytesExpectedToWrite > 0 {
        total = totalBytesExpectedToWrite
      }
    } else if totalBytesExpectedToWrite > 0 {
      total = totalBytesExpectedToWrite
    }
    let done = offset + totalBytesWritten
    let now = Date().timeIntervalSince1970
    lock.lock()
    activeTaskJob[downloadTask.taskIdentifier] = id
    activeTasks[downloadTask.taskIdentifier] = downloadTask
    guard let idx = jobs.firstIndex(where: { $0.id == id }) else {
      lock.unlock()
      return
    }
    if jobs[idx].status != "downloading" { jobs[idx].status = "downloading" }
    jobs[idx].bytesDone = max(jobs[idx].bytesDone, done)
    if total > 0 { jobs[idx].bytesTotal = total }
    else if jobs[idx].bytesTotal <= 0 { jobs[idx].bytesTotal = jobs[idx].expectedBytes }
    jobs[idx].updatedAt = now
    let job = jobs[idx]
    let last = progressStamps[id] ?? 0
    let emitNow = now - last >= 0.4
    if emitNow { progressStamps[id] = now }
    lock.unlock()
    if emitNow {
      emit(job)
      persist()
      updateLive()
    }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    guard let id = downloadTask.taskDescription, !id.isEmpty else { return }
    let fm = FileManager.default
    let response = downloadTask.response as? HTTPURLResponse
    var offset: Int64 = 0
    if let resp = response, resp.statusCode == 206,
       let cr = resp.value(forHTTPHeaderField: "Content-Range"),
       let parsed = parseContentRange(cr) {
      offset = parsed.start
    }
    guard let job = self.job(id) else { return }
    let part = job.partPath
    let dest = job.destination
    do {
      let destURL = URL(fileURLWithPath: dest)
      try fm.createDirectory(at: destURL.deletingLastPathComponent(), withIntermediateDirectories: true)
      let tmpSize = fileSize(location.path)
      if offset > 0 && fm.fileExists(atPath: part) {
        let fh = try FileHandle(forWritingTo: URL(fileURLWithPath: part))
        defer { try? fh.close() }
        try fh.seekToEnd()
        let src = try FileHandle(forReadingFrom: location)
        while true {
          let chunk = try src.read(upToCount: 1024 * 1024) ?? Data()
          if chunk.isEmpty { break }
          try fh.write(contentsOf: chunk)
        }
        try? src.close()
      } else {
        if fm.fileExists(atPath: part) { try fm.removeItem(atPath: part) }
        try fm.moveItem(at: location, to: URL(fileURLWithPath: part))
      }
      let partSize = fileSize(part)
      let totalSize = partSize + offset
      let expected = job.expectedBytes > 0 ? job.expectedBytes : (job.bytesTotal > 0 ? job.bytesTotal : totalSize)
      if expected > 0 && totalSize < expected {
        // Keep the part file: retry will request Range from partSize and continue.
        lock.lock()
        if let idx = jobs.firstIndex(where: { $0.id == id }) {
          jobs[idx].bytesDone = totalSize
          jobs[idx].bytesTotal = expected
          jobs[idx].status = "queued"
          jobs[idx].error = "Download terputus, melanjutkan..."
          jobs[idx].retryCount += 1
          jobs[idx].updatedAt = Date().timeIntervalSince1970
        }
        lock.unlock()
        persist(force: true)
        DispatchQueue.global().asyncAfter(deadline: .now() + 1.0) { [weak self] in self?.pump() }
        return
      }
      if fm.fileExists(atPath: dest) { try fm.removeItem(at: URL(fileURLWithPath: dest)) }
      if partSize > 0 || fm.fileExists(atPath: part) {
        try fm.moveItem(at: URL(fileURLWithPath: part), to: destURL)
      } else {
        try fm.copyItem(at: location, to: destURL)
      }
      try? fm.removeItem(at: job.resumePath(supportDir))
      lock.lock()
      if let idx = jobs.firstIndex(where: { $0.id == id }) {
        let finalSize = fileSize(dest)
        jobs[idx].status = "done"
        jobs[idx].error = ""
        jobs[idx].bytesDone = finalSize
        jobs[idx].bytesTotal = finalSize
        jobs[idx].updatedAt = Date().timeIntervalSince1970
      }
      lock.unlock()
      persist(force: true)
      if let doneJob = self.job(id) { emit(doneJob) }
      updateLive(force: true)
    } catch {
      nlog("finish error \(id): \(error.localizedDescription)")
      lock.lock()
      if let idx = jobs.firstIndex(where: { $0.id == id }) {
        jobs[idx].status = "error"
        jobs[idx].error = "Gagal menyimpan file: \(error.localizedDescription)"
        jobs[idx].updatedAt = Date().timeIntervalSince1970
      }
      lock.unlock()
      persist(force: true)
      if let j = self.job(id) { emit(j) }
      updateLive(force: true)
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let id = task.taskDescription ?? ""
    lock.lock()
    activeTaskJob.removeValue(forKey: task.taskIdentifier)
    activeTasks.removeValue(forKey: task.taskIdentifier)
    lock.unlock()
    guard let current = self.job(id) else { pump(); return }
    if let error {
      let ns = error as NSError
      if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled {
        if current.status == "paused" { pump(); return }
      }
      if let data = ns.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, !data.isEmpty {
        try? data.write(to: current.resumePath(supportDir), options: .atomic)
      }
      var shouldRetry = false
      lock.lock()
      if let idx = jobs.firstIndex(where: { $0.id == id }) {
        if jobs[idx].status == "paused" {
          lock.unlock()
          persist(force: true)
          return
        }
        if jobs[idx].status != "done" {
          jobs[idx].retryCount += 1
          jobs[idx].error = "Koneksi terputus, melanjutkan..."
          if jobs[idx].retryCount <= 4 {
            jobs[idx].status = "queued"
            shouldRetry = true
          } else {
            jobs[idx].status = "error"
            jobs[idx].error = ns.localizedDescription
          }
          jobs[idx].updatedAt = Date().timeIntervalSince1970
        }
      }
      lock.unlock()
      persist(force: true)
      if shouldRetry {
        emit(self.job(id) ?? current)
        updateLive(force: true)
        DispatchQueue.global().asyncAfter(deadline: .now() + min(6.0, Double(current.retryCount + 1) * 1.5)) { [weak self] in
          self?.pump()
        }
        return
      }
    }
    if self.job(id)?.status == "done" {
      pump()
      return
    }
    if let fresh = self.job(id), fresh.status == "queued" {
      pump()
      return
    }
    emit(self.job(id) ?? current)
    updateLive(force: true)
    pump()
  }

  // MARK: - Helpers

  private func job(_ id: String) -> NusaDownloadJob? {
    lock.lock()
    defer { lock.unlock() }
    return jobs.first(where: { $0.id == id })
  }

  private func snapshotJobs() -> [NusaDownloadJob] {
    lock.lock()
    defer { lock.unlock() }
    return jobs
  }

  private func emit(_ job: NusaDownloadJob) {
    eventSink?("onDownload", ["type": "job", "job": publicJob(job)])
  }

  private func publicJob(_ j: NusaDownloadJob) -> [String: Any?] {
    [
      "id": j.id,
      "url": j.url,
      "destination": j.destination,
      "expectedBytes": j.expectedBytes,
      "bytesTotal": j.bytesTotal,
      "bytesDone": j.bytesDone,
      "status": j.status,
      "error": j.error,
      "title": j.title,
      "detail": j.detail,
      "updatedAt": j.updatedAt,
      "retryCount": j.retryCount,
    ]
  }

  private func parseIds(_ payload: String) -> Set<String> {
    var out: Set<String> = []
    if let data = payload.data(using: .utf8),
       let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      if let arr = root["ids"] as? [String] { out = Set(arr) }
      if let one = root["id"] as? String, !one.isEmpty { out = [one] }
    } else if !payload.isEmpty, payload != "null", payload != "{}" {
      out = [payload]
    }
    return out
  }

  private func asInt64(_ value: Any?) -> Int64 {
    if let n = value as? NSNumber { return n.int64Value }
    if let s = value as? String, let n = Int64(s) { return n }
    if let d = value as? Double { return Int64(d) }
    return 0
  }

  private func fileSize(_ path: String) -> Int64 {
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
          let n = attrs[.size] as? NSNumber else { return 0 }
    return n.int64Value
  }

  private func parseContentRange(_ value: String) -> (start: Int64, end: Int64, total: Int64)? {
    // bytes 100-199/1000
    let parts = value.replacingOccurrences(of: "bytes ", with: "").split(separator: "/")
    guard parts.count == 2, let total = Int64(parts[1]) else { return nil }
    let range = parts[0].split(separator: "-")
    guard range.count == 2, let start = Int64(range[0]), let end = Int64(range[1]) else { return nil }
    return (start, end, total)
  }

  private func aggregate() -> (done: Int64, total: Int64, active: Int, phase: String, detail: String, percent: Int) {
    lock.lock()
    let snap = jobs
    lock.unlock()
    let activeJobs = snap.filter { $0.status == "downloading" || $0.status == "queued" }
    let pausedJobs = snap.filter { $0.status == "paused" }
    let doneJobs = snap.filter { $0.status == "done" }
    let relevant = snap.filter { $0.status != "error" || $0.bytesDone > 0 }
    var total: Int64 = 0
    var done: Int64 = 0
    for j in relevant {
      let t = j.bytesTotal > 0 ? j.bytesTotal : j.expectedBytes
      total += t
      done += min(j.bytesDone, t > 0 ? t : j.bytesDone)
    }
    let active = activeJobs.count
    var phase = livePhase
    if livePhase == "preparing" || livePhase == "extracting" || livePhase == "paused" || livePhase == "done" || livePhase == "error" {
      phase = livePhase
    } else if active == 0 && !pausedJobs.isEmpty {
      phase = "paused"
    } else if active == 0 && !snap.isEmpty && doneJobs.count == snap.filter({ $0.status != "error" }).count {
      phase = "done"
    } else if active == 0 && snap.contains(where: { $0.status == "error" }) {
      phase = "error"
    } else {
      phase = "downloading"
    }
    let current = activeJobs.first ?? pausedJobs.first ?? doneJobs.last ?? snap.last
    let detail = liveOverrideDetail.isEmpty ? (current?.detail.isEmpty == false ? current!.detail : (current?.title ?? "")) : liveOverrideDetail
    var percent = 0
    if let override = livePercentOverride, phase != "downloading" { percent = override }
    else if total > 0 { percent = max(0, min(100, Int((Double(done) / Double(total)) * 100.0))) }
    else if phase == "done" { percent = 100 }
    return (done, total, active, phase, detail, percent)
  }

  private func updateLive(force: Bool = false) {
    let now = Date().timeIntervalSince1970
    if !force && now - lastLiveUpdate < 0.9 { return }
    lastLiveUpdate = now
    let agg = aggregate()
    if agg.active > 0 && livePhase != "preparing" && livePhase != "extracting" {
      livePhase = "downloading"
    }
    guard #available(iOS 16.1, *) else { return }
    let state = DownloadActivityAttributes.ContentState(
      title: liveTitle,
      subtitle: liveSubtitle,
      detail: agg.detail,
      bytesDone: Double(agg.done),
      bytesTotal: Double(agg.total),
      percent: agg.percent,
      phase: agg.phase,
      updatedAt: Date()
    )
    let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(180))
    let phase = agg.phase
    Task { @MainActor in
      if let existing = Activity<DownloadActivityAttributes>.activities.first {
        await existing.update(content)
        if phase == "done" {
          await existing.end(content, dismissalPolicy: .after(Date().addingTimeInterval(4)))
        } else if phase == "error" || phase == "paused" {
          // keep visible; user can resume from app
        }
      } else if phase == "downloading" || phase == "preparing" || phase == "paused" {
        if liveStartedAt.timeIntervalSinceNow < -3600 { liveStartedAt = Date() }
        let attrs = DownloadActivityAttributes(id: "nusabay-download", startedAt: liveStartedAt, totalLabel: liveTitle)
        do {
          _ = try Activity.request(attributes: attrs, content: content, pushType: nil)
        } catch {
          let ns = error as NSError
          if ns.code != 1 { self.nlog("live activity request error \(ns.localizedDescription)") }
        }
      }
    }
  }
}
