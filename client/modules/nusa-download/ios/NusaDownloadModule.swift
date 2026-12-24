import ExpoModulesCore
import Foundation

public final class NusaDownloadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NusaDownload")
    Events("onDownload")

    OnCreate {
      let manager = NusaDownloadManager.shared
      manager.eventSink = { [weak self] event, payload in
        self?.sendEvent(event, payload)
      }
      manager.ensureSession()
    }

    AsyncFunction("startDownloads") { (payload: String) -> [String: Any?] in
      NusaDownloadManager.shared.start(payload: payload)
    }

    AsyncFunction("resumeDownloads") { (payload: String) -> [String: Any?] in
      NusaDownloadManager.shared.resume(payload: payload)
    }

    AsyncFunction("pauseDownloads") { (payload: String) -> [String: Any?] in
      NusaDownloadManager.shared.pause(payload: payload)
    }

    AsyncFunction("getDownloads") { () -> [String: Any?] in
      NusaDownloadManager.shared.list()
    }

    AsyncFunction("clearDownloads") { (payload: String) -> [String: Any?] in
      NusaDownloadManager.shared.clear(payload: payload)
    }

    Function("updateLiveActivity") { (payload: String) in
      NusaDownloadManager.shared.updateLiveActivity(payload: payload)
    }
  }
}
