import Foundation
import ObjectiveC
import UIKit
import WebKit

/// Replaces native engine texts and links with the ones in
/// `roleplay-loading/native-texts.json`, streamed with the server resource pack.
///
/// Keys are the exact original text, values the replacement. An empty value hides the
/// text, a value equal to its key leaves it alone, and `%d` carries the number over.
enum NusaTextOverrides {
  /// Used for every key the server table does not mention.
  static let defaults: [String: String] = [
    "Selamat datang di 5IVEIND. Ada %d warga di kota.": "Selamat datang di NusaBay. Ada %d warga di kota.",
    // Reposted on every join retry (up to 8 s apart), so it looks stuck on screen.
    "Dalam perjalanan menuju kota…": "",
    "Otoritas sesi berubah. Mencoba kembali ke dunia RP resmi.": "Sesi kota berubah. Mencoba masuk kembali…",
    "Sesi belum menjawab. Mencoba kembali ke dunia RP resmi.": "Kota belum menjawab. Mencoba masuk kembali…",
    "https://discord.gg/gtavindonesia": "https://discord.gg/hkQ7gGzcyA",
    "https://www.tiktok.com/@5iveind_rp?_r=1&_t=ZS-9CAr2fbIwy5": "https://discord.gg/hkQ7gGzcyA",
  ]

  private static let lock = NSLock()
  private static var current = Table(entries: [:])
  private static var hooksInstalled = false

  /// `raw` is a `[original: replacement]` dictionary; nil reads the streamed file.
  /// Calling again swaps the table, the hooks are only installed once.
  static func apply(_ raw: Any?, log: @escaping (String) -> Void) {
    let server = (raw as? [String: Any]) ?? loadFromLive()
    var merged = defaults
    var accepted = 0
    for (key, value) in server ?? [:] {
      guard !key.isEmpty, !key.hasPrefix("_"), let text = value as? String else { continue }
      merged[key] = text
      accepted += 1
    }
    let table = Table(entries: merged)

    lock.lock()
    current = table
    let install = !hooksInstalled
    hooksInstalled = true
    lock.unlock()

    if install {
      NusaTextHooks.install(log: log)
    }
    let source = server == nil ? "defaults only" : "server entries=\(accepted)"
    log("texts: \(source) active texts=\(table.texts.count) templates=\(table.templates.count) links=\(table.links.count)")
  }

  /// Reads `<Application Support>/5rp3/live/roleplay-loading/native-texts.json`.
  static func loadFromLive() -> [String: Any]? {
    guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      return nil
    }
    let file = support.appendingPathComponent("5rp3/live/roleplay-loading/native-texts.json")
    guard let data = try? Data(contentsOf: file) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  /// nil means "leave the text as it is".
  fileprivate static func replacement(forText text: NSString) -> NSString? {
    return snapshot().replacement(for: text)
  }

  fileprivate static func replacement(forLink link: String) -> String? {
    return snapshot().links[link]
  }

  private static func snapshot() -> Table {
    lock.lock()
    defer { lock.unlock() }
    return current
  }

  /// Immutable once built, so readers on any thread only need the pointer.
  private final class Table {
    let texts: NSDictionary
    let templates: [Template]
    let links: [String: String]
    private let minLength: Int
    private let maxLength: Int

    init(entries: [String: String]) {
      let texts = NSMutableDictionary()
      var templates: [Template] = []
      var links: [String: String] = [:]
      var minLength = Int.max
      var maxLength = 0

      for (key, value) in entries where key != value {
        if key.hasPrefix("https://") || key.hasPrefix("http://") {
          if value.isEmpty || (value.hasPrefix("https://") && URL(string: value) != nil) {
            links[key] = value
          }
          continue
        }
        // The binaries mix "…" and "...", so both spellings of a key match.
        let ellipsis = key.replacingOccurrences(of: "...", with: "…")
        let dots = key.replacingOccurrences(of: "…", with: "...")
        for variant in Set([key, ellipsis, dots]) {
          if let template = Template(key: variant, value: value) {
            templates.append(template)
          } else {
            let length = (variant as NSString).length
            texts.setObject(value as NSString, forKey: variant as NSString)
            minLength = min(minLength, length)
            maxLength = max(maxLength, length)
          }
        }
      }

      self.texts = texts
      self.templates = templates
      self.links = links
      self.minLength = minLength
      self.maxLength = maxLength
    }

    func replacement(for text: NSString) -> NSString? {
      let length = text.length
      if length >= minLength, length <= maxLength,
         let hit = texts.object(forKey: text) as? NSString {
        return hit
      }
      for template in templates {
        if let filled = template.fill(from: text) { return filled }
      }
      return nil
    }
  }

  private struct Template {
    let prefix: NSString
    let suffix: NSString
    let value: String

    init?(key: String, value: String) {
      let parts = key.components(separatedBy: "%d")
      guard parts.count == 2 else { return nil }
      prefix = parts[0] as NSString
      suffix = parts[1] as NSString
      self.value = value
    }

    func fill(from text: NSString) -> NSString? {
      let digits = text.length - prefix.length - suffix.length
      guard digits > 0, digits <= 11,
            text.hasPrefix(prefix as String), text.hasSuffix(suffix as String) else { return nil }
      let number = text.substring(with: NSRange(location: prefix.length, length: digits))
      guard Int(number) != nil else { return nil }
      return value.replacingOccurrences(of: "%d", with: number) as NSString
    }
  }
}

/// Every place the engine hands one of these texts or links to iOS. Replacements call
/// the captured original directly, so a hook can never re-enter itself.
private enum NusaTextHooks {
  // Blocks travel as raw pointers: ARC must not retain a block that lives on the stack.
  typealias SetTextFn = @convention(c) (AnyObject, Selector, NSString?) -> Void
  typealias CallJavaScriptFn = @convention(c) (
    AnyObject, Selector, AnyObject?, AnyObject?, AnyObject?, AnyObject?, UnsafeRawPointer?
  ) -> Void
  typealias OpenURLFn = @convention(c) (AnyObject, Selector, NSURL?, AnyObject?, UnsafeRawPointer?) -> Void
  typealias OpenCompletion = @convention(block) (Bool) -> Void

  static var originalSetText: IMP?
  static var originalCallJavaScript: IMP?
  static var originalOpenURL: IMP?

  static func install(log: (String) -> Void) {
    let label = installLabel()
    let web = installWebNotice()
    let link = installOpenURL()
    log("texts: hooks label=\(label) webNotice=\(web) openURL=\(link)")
  }

  /// `FIInfoBanner`, the toast used while the engine's own HUD page is not up.
  private static func installLabel() -> Bool {
    guard let method = class_getInstanceMethod(UILabel.self, NSSelectorFromString("setText:")) else { return false }
    originalSetText = method_getImplementation(method)
    let hook: SetTextFn = { object, selector, text in
      guard let original = NusaTextHooks.originalSetText else { return }
      let setText = unsafeBitCast(original, to: SetTextFn.self)
      guard let value = text, let replacement = NusaTextOverrides.replacement(forText: value) else {
        setText(object, selector, text)
        return
      }
      setText(object, selector, replacement)
      if replacement.length == 0 {
        NusaTextHooks.hideBanner(around: object)
      }
    }
    method_setImplementation(method, unsafeBitCast(hook, to: IMP.self))
    return true
  }

  /// The banner sets its text before adding the label, so look for the box a turn later.
  private static func hideBanner(around object: AnyObject) {
    DispatchQueue.main.async {
      guard let label = object as? UILabel,
            (label.text ?? "").isEmpty,
            let column = label.superview as? UIStackView,
            let row = column.superview as? UIStackView,
            let box = row.superview,
            !box.isUserInteractionEnabled,
            box.layer.cornerRadius == 6 else { return }
      box.isHidden = true
    }
  }

  /// `FIWebSend(hud, "notice", {text, session})`, the toast drawn by `city.js`.
  private static func installWebNotice() -> Bool {
    let name = "callAsyncJavaScript:arguments:inFrame:inContentWorld:completionHandler:"
    guard let method = class_getInstanceMethod(WKWebView.self, NSSelectorFromString(name)) else { return false }
    originalCallJavaScript = method_getImplementation(method)
    let hook: CallJavaScriptFn = { object, selector, script, arguments, frame, world, completion in
      guard let original = NusaTextHooks.originalCallJavaScript else { return }
      let call = unsafeBitCast(original, to: CallJavaScriptFn.self)
      guard let info = arguments as? NSDictionary,
            let event = info.object(forKey: "name") as? NSString, event.isEqual(to: "notice"),
            let data = info.object(forKey: "data") as? NSDictionary,
            let text = data.object(forKey: "text") as? NSString,
            let replacement = NusaTextOverrides.replacement(forText: text),
            let newData = data.mutableCopy() as? NSMutableDictionary,
            let newInfo = info.mutableCopy() as? NSMutableDictionary else {
        call(object, selector, script, arguments, frame, world, completion)
        return
      }
      // The engine passes no completion for notices, so a hidden one can be dropped.
      if replacement.length == 0 && completion == nil { return }
      newData.setObject(replacement, forKey: "text" as NSString)
      newInfo.setObject(newData, forKey: "data" as NSString)
      call(object, selector, script, newInfo, frame, world, completion)
    }
    method_setImplementation(method, unsafeBitCast(hook, to: IMP.self))
    return true
  }

  /// Discord and TikTok buttons of the pause menu (`fiveind::pauseLink`).
  private static func installOpenURL() -> Bool {
    let name = "openURL:options:completionHandler:"
    guard let method = class_getInstanceMethod(UIApplication.self, NSSelectorFromString(name)) else { return false }
    originalOpenURL = method_getImplementation(method)
    let hook: OpenURLFn = { object, selector, url, options, completion in
      guard let original = NusaTextHooks.originalOpenURL else { return }
      let open = unsafeBitCast(original, to: OpenURLFn.self)
      guard let link = url?.absoluteString,
            let replacement = NusaTextOverrides.replacement(forLink: link) else {
        open(object, selector, url, options, completion)
        return
      }
      if let target = NSURL(string: replacement), !replacement.isEmpty {
        open(object, selector, target, options, completion)
      } else if let reply = completion {
        // The pause page waits for this reply; without it the button hangs.
        unsafeBitCast(reply, to: OpenCompletion.self)(false)
      }
    }
    method_setImplementation(method, unsafeBitCast(hook, to: IMP.self))
    return true
  }
}
