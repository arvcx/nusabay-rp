import Foundation
import UIKit
import ObjectiveC
import WebKit

/// Global UI theming for everything that runs inside the NusaBay process.
///
/// `libgtacompat` is `dlopen`ed into the same process as the RN app, so a method
/// swizzle installed here also reaches the native trainer menu, notice banners,
/// the pause menu and every `WKWebView` the engine creates.
///
/// Three layers, each independently switchable from a theme document served by
/// the server (`GET /api/store/admin/ui/theme`):
///
/// 1. **Colour remap** — `+[UIColor blackColor]`, `+[UIColor systemBackgroundColor]`
///    and `-[UIView setBackgroundColor:]` are routed through a remap table, so the
///    default near-black panels pick up our ink/slate palette.
/// 2. **WebView CSS** — a `WKUserScript` is injected at document start into every
///    web view, so in-game HUD/phone/admin pages inherit the theme variables.
/// 3. **HTML override** — `loadHTMLString:baseURL:` can be redirected to a local
///    document, letting us replace the two HTML pages embedded in the dylib
///    (`Grab · NusaBay`, `Instagram`) without patching bytes.
///
/// The theme is deliberately data-driven: change the JSON on the server and the
/// next launch looks different, with no new IPA.
enum NusaUITheme {

  // MARK: - Theme document

  struct Theme {
    var enabled = false
    /// Colour remap keyed by a canonical name, e.g. `"black" -> "#0B1015"`.
    var colors: [String: String] = [:]
    /// CSS appended to every web view.
    var css: String = ""
    /// JS evaluated at document start in every web view.
    var js: String = ""
    /// Replace the embedded HTML of a page, keyed by a marker found in the
    /// original document (e.g. `"Grab · NusaBay"`).
    var htmlOverrides: [String: String] = [:]

    static let disabled = Theme()

    /// Drops any rule that styles only `html` / `body`. Every engine web view is an
    /// overlay on top of the game (HUD, radio, hotbar, loading); painting their root
    /// with an opaque colour turns the HUD into a full-screen slab and hides the whole
    /// world, which is exactly the black screen with only the touch buttons showing.
    static func sanitizeCss(_ css: String) -> String {
      guard !css.isEmpty,
            let rule = try? NSRegularExpression(
              pattern: "(?<![\\w.#\\-])(?:html|body)(?:\\s*,\\s*(?:html|body))*\\s*\\{[^}]*\\}",
              options: [.caseInsensitive]
            ) else { return css }
      let range = NSRange(css.startIndex..., in: css)
      return rule.stringByReplacingMatches(in: css, options: [], range: range, withTemplate: "")
    }

    static func parse(_ raw: Any?) -> Theme {
      guard let dict = raw as? [String: Any] else { return .disabled }
      var theme = Theme()
      if let b = dict["enabled"] as? Bool {
        theme.enabled = b
      } else if let n = dict["enabled"] as? NSNumber {
        theme.enabled = n.boolValue
      } else {
        theme.enabled = false
      }
      if let colors = dict["colors"] as? [String: Any] {
        for (key, value) in colors {
          if let s = value as? String, !s.isEmpty {
            theme.colors[key.lowercased()] = s
          }
        }
      }
      theme.css = sanitizeCss((dict["css"] as? String) ?? "")
      theme.js = (dict["js"] as? String) ?? ""
      if let overrides = dict["htmlOverrides"] as? [String: Any] {
        for (key, value) in overrides {
          if let s = value as? String, !s.isEmpty {
            theme.htmlOverrides[key] = s
          }
        }
      }
      return theme
    }
  }

  // MARK: - State

  private static let lock = NSLock()
  private static var theme: Theme = .disabled
  private static var installed = false
  /// Associated-object key marking a web view that already received our scripts.
  /// Uses a stable heap address: taking `&` of a Swift static var yields a
  /// temporary pointer that does not stay valid, which breaks associated objects.
  fileprivate static let scriptsKeyPointer: UnsafeRawPointer = {
    let p = UnsafeMutablePointer<UInt8>.allocate(capacity: 1)
    p.initialize(to: 0)
    return UnsafeRawPointer(p)
  }()
  /// Same idea for the link bridge: marks a content controller that already has the handler.
  fileprivate static let linkKeyPointer: UnsafeRawPointer = {
    let p = UnsafeMutablePointer<UInt8>.allocate(capacity: 1)
    p.initialize(to: 0)
    return UnsafeRawPointer(p)
  }()

  /// Apply a theme document and install the swizzles on first use.
  ///
  /// Safe to call repeatedly; only the first call installs hooks.
  static func apply(_ raw: Any?, log: (String) -> Void) {
    let parsed = Theme.parse(raw)
    lock.lock()
    theme = parsed
    let needsInstall = parsed.enabled && !installed
    if needsInstall { installed = true }
    lock.unlock()

    guard parsed.enabled else {
      log("theme: disabled")
      return
    }
    log("theme: enabled colors=\(parsed.colors.count) css=\(parsed.css.count)B js=\(parsed.js.count)B html=\(parsed.htmlOverrides.count)")
    if needsInstall {
      installSwizzles(log: log)
    }
  }

  private static func currentTheme() -> Theme {
    lock.lock()
    defer { lock.unlock() }
    return theme
  }

  // MARK: - Colour remap

  /// Resolve a remap key to a colour. Supports `#rrggbb`, `#rrggbbaa` and
  /// `"r,g,b"` / `"r,g,b,a"` (0-255).
  static func color(for key: String) -> UIColor? {
    let theme = currentTheme()
    guard theme.enabled, let spec = theme.colors[key.lowercased()] else { return nil }
    return parseColor(spec)
  }

  static func parseColor(_ spec: String) -> UIColor? {
    let trimmed = spec.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("#") {
      var hex = String(trimmed.dropFirst())
      if hex.count == 3 {
        hex = hex.map { "\($0)\($0)" }.joined()
      }
      guard hex.count == 6 || hex.count == 8,
            let value = UInt64(hex, radix: 16) else { return nil }
      let r, g, b, a: CGFloat
      if hex.count == 8 {
        r = CGFloat((value >> 24) & 0xFF) / 255
        g = CGFloat((value >> 16) & 0xFF) / 255
        b = CGFloat((value >> 8) & 0xFF) / 255
        a = CGFloat(value & 0xFF) / 255
      } else {
        r = CGFloat((value >> 16) & 0xFF) / 255
        g = CGFloat((value >> 8) & 0xFF) / 255
        b = CGFloat(value & 0xFF) / 255
        a = 1
      }
      return UIColor(red: r, green: g, blue: b, alpha: a)
    }
    let parts = trimmed.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
    guard parts.count == 3 || parts.count == 4 else { return nil }
    let r = CGFloat(parts[0]) / 255
    let g = CGFloat(parts[1]) / 255
    let b = CGFloat(parts[2]) / 255
    let a = parts.count == 4 ? CGFloat(parts[3]) / 255 : 1
    return UIColor(red: r, green: g, blue: b, alpha: a)
  }

  // MARK: - Swizzling

  private static func installSwizzles(log: (String) -> Void) {
    // Class methods on UIColor, matched by name so the Swift property spelling
    // (`UIColor.blackColor` vs `+[UIColor blackColor]`) cannot break the selector.
    swizzleClassMethod(cls: UIColor.self, original: "blackColor", swizzled: "nusa_blackColor")
    swizzleClassMethod(cls: UIColor.self, original: "systemBackgroundColor", swizzled: "nusa_systemBackgroundColor")
    swizzleClassMethod(cls: UIColor.self, original: "secondarySystemBackgroundColor", swizzled: "nusa_secondarySystemBackgroundColor")
    swizzleClassMethod(cls: UIColor.self, original: "labelColor", swizzled: "nusa_labelColor")

    // Instance methods: view background + web view document loading.
    swizzleInstanceMethod(cls: UIView.self, original: "setBackgroundColor:", swizzled: "nusa_setBackgroundColor:")
    swizzleInstanceMethod(cls: WKWebView.self, original: "loadHTMLString:baseURL:", swizzled: "nusa_loadHTMLString:baseURL:")
    swizzleInstanceMethod(cls: WKWebView.self, original: "loadRequest:", swizzled: "nusa_loadRequest:")
    // The engine may load its bundled pages from disk instead of a string/request.
    swizzleInstanceMethod(cls: WKWebView.self, original: "loadFileURL:allowingReadAccessToURL:", swizzled: "nusa_loadFileURL:allowingReadAccessToURL:")

    // `UIButtonConfiguration` (used by the spawn picker and trainer buttons) paints
    // through `setBaseBackgroundColor:` / `setBaseForegroundColor:`, not
    // `setBackgroundColor:`.  The class is abstract; the concrete subclass lives
    // in UIKit, so try the known names and hook whichever exists.
    for name in ["UIButtonConfiguration", "_UIButtonConfiguration"] {
      if let cls = NSClassFromString(name) {
        UIConfigurationHook.install(on: cls, log: log)
        break
      }
    }

    log("theme: swizzles installed (UIColor x4, UIView x1, WKWebView x3)")
  }

  private static func swizzleClassMethod(cls: AnyClass, original: String, swizzled: String) {
    guard let originalMethod = class_getClassMethod(cls, NSSelectorFromString(original)),
          let swizzledMethod = class_getClassMethod(cls, NSSelectorFromString(swizzled)) else {
      return
    }
    method_exchangeImplementations(originalMethod, swizzledMethod)
  }

  private static func swizzleInstanceMethod(cls: AnyClass, original: String, swizzled: String) {
    guard let originalMethod = class_getInstanceMethod(cls, NSSelectorFromString(original)),
          let swizzledMethod = class_getInstanceMethod(cls, NSSelectorFromString(swizzled)) else {
      return
    }
    method_exchangeImplementations(originalMethod, swizzledMethod)
  }

  // MARK: - WebView injection

  /// Build the `WKUserScript`s that carry our CSS/JS into a web view.
  static func userScripts() -> [WKUserScript] {
    let theme = currentTheme()
    guard theme.enabled else { return [] }
    var scripts: [WKUserScript] = []
    if !theme.css.isEmpty {
      let escaped = theme.css
        .replacingOccurrences(of: "\\", with: "\\\\")
        .replacingOccurrences(of: "`", with: "\\`")
        .replacingOccurrences(of: "${", with: "\\${")
      let source = """
      (function(){try{var s=document.createElement('style');s.id='nusabay-theme';s.textContent=`\(escaped)`;(document.head||document.documentElement).appendChild(s);}catch(e){}})();
      """
      scripts.append(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    if !theme.js.isEmpty {
      scripts.append(WKUserScript(source: theme.js, injectionTime: .atDocumentEnd, forMainFrameOnly: false))
    }
    return scripts
  }

  /// Return replacement HTML when the original document matches an override key.
  static func htmlOverride(for original: String) -> String? {
    let theme = currentTheme()
    guard theme.enabled, !theme.htmlOverrides.isEmpty else { return nil }
    for (marker, replacement) in theme.htmlOverrides where original.contains(marker) {
      return replacement
    }
    return nil
  }
}

// MARK: - UIColor hooks

extension UIColor {
  @objc class func nusa_blackColor() -> UIColor {
    if let c = NusaUITheme.color(for: "black") { return c }
    return UIColor.nusa_blackColor()
  }

  @objc class func nusa_systemBackgroundColor() -> UIColor {
    if let c = NusaUITheme.color(for: "systembackground") { return c }
    return UIColor.nusa_systemBackgroundColor()
  }

  @objc class func nusa_secondarySystemBackgroundColor() -> UIColor {
    if let c = NusaUITheme.color(for: "secondarysystembackground") { return c }
    return UIColor.nusa_secondarySystemBackgroundColor()
  }

  @objc class func nusa_labelColor() -> UIColor {
    if let c = NusaUITheme.color(for: "label") { return c }
    return UIColor.nusa_labelColor()
  }
}

// MARK: - UIView hooks

extension UIView {
  @objc func nusa_setBackgroundColor(_ color: UIColor?) {
    if let color, let mapped = NusaUITheme.color(for: color.nusaThemeKey) {
      nusa_setBackgroundColor(mapped)
      return
    }
    nusa_setBackgroundColor(color)
  }
}

private extension UIColor {
  /// Canonical key for a colour, so the remap table can name it.
  var nusaThemeKey: String {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    guard getRed(&r, green: &g, blue: &b, alpha: &a) else { return "" }
    // Only fully opaque colours are remapped. `clearColor` reads as RGB 0,0,0 with
    // alpha 0; without this check every transparent overlay (HUD, web view
    // containers) was repainted as an opaque slab and covered the whole game.
    if a < 0.99 { return "" }
    let ri = Int((r * 255).rounded())
    let gi = Int((g * 255).rounded())
    let bi = Int((b * 255).rounded())
    if ri == 0 && gi == 0 && bi == 0 { return "black" }
    return String(format: "#%02x%02x%02x", ri, gi, bi)
  }
}

// MARK: - UIButtonConfiguration hooks

/// The spawn picker and trainer build their buttons with `UIButtonConfiguration`
/// (`tintedButtonConfiguration` -> `setBaseBackgroundColor:` /
/// `setBaseForegroundColor:`).  Routing those two through the remap table is what
/// lets a theme recolour the picker's 2x2 button grid without touching the dylib.
///
/// These are installed with `method_setImplementation` rather than
/// `method_exchangeImplementations`: the concrete `UIButtonConfiguration` subclass
/// is internal to UIKit, and exchanging implementations would otherwise resolve
/// the replacement selector on a *superclass*, corrupting it for every caller.
private enum UIConfigurationHook {
  /// Original implementations, captured before replacement.
  static var originalBackground: IMP?
  static var originalForeground: IMP?

  static func install(on cls: AnyClass, log: (String) -> Void) {
    installBackground(on: cls)
    installForeground(on: cls)
    log("theme: UIButtonConfiguration hooked (\(NSStringFromClass(cls)))")
  }

  private static func installBackground(on cls: AnyClass) {
    guard originalBackground == nil,
          let method = class_getInstanceMethod(cls, NSSelectorFromString("setBaseBackgroundColor:")) else {
      return
    }
    originalBackground = method_getImplementation(method)
    typealias Fn = @convention(c) (AnyObject, Selector, UIColor?) -> Void
    let replacement: @convention(c) (AnyObject, Selector, UIColor?) -> Void = { obj, sel, color in
      let effective = color.flatMap { NusaUITheme.color(for: $0.nusaThemeKey) } ?? color
      if let original = UIConfigurationHook.originalBackground {
        unsafeBitCast(original, to: Fn.self)(obj, sel, effective)
      }
    }
    method_setImplementation(method, unsafeBitCast(replacement, to: IMP.self))
  }

  private static func installForeground(on cls: AnyClass) {
    guard originalForeground == nil,
          let method = class_getInstanceMethod(cls, NSSelectorFromString("setBaseForegroundColor:")) else {
      return
    }
    originalForeground = method_getImplementation(method)
    typealias Fn = @convention(c) (AnyObject, Selector, UIColor?) -> Void
    let replacement: @convention(c) (AnyObject, Selector, UIColor?) -> Void = { obj, sel, color in
      let effective = color.flatMap { NusaUITheme.color(for: $0.nusaThemeKey) } ?? color
      if let original = UIConfigurationHook.originalForeground {
        unsafeBitCast(original, to: Fn.self)(obj, sel, effective)
      }
    }
    method_setImplementation(method, unsafeBitCast(replacement, to: IMP.self))
  }
}

// MARK: - WKWebView hooks

extension WKWebView {
  @objc func nusa_loadHTMLString(_ string: String, baseURL: URL?) -> WKNavigation? {
    let effective = NusaUITheme.htmlOverride(for: string) ?? string
    let wrapped = NusaUITheme.wrapWithTheme(effective)
    injectThemeScripts()
    installLinkBridge()
    return nusa_loadHTMLString(wrapped, baseURL: baseURL)
  }

  @objc func nusa_loadRequest(_ request: URLRequest) -> WKNavigation? {
    injectThemeScripts()
    installLinkBridge()
    return nusa_loadRequest(request)
  }

  @objc func nusa_loadFileURL(_ url: URL, allowingReadAccessToURL readAccessURL: URL) -> WKNavigation? {
    injectThemeScripts()
    installLinkBridge()
    return nusa_loadFileURL(url, allowingReadAccessToURL: readAccessURL)
  }

  /// Adds `window.webkit.messageHandlers.nusabayLink` so a page (the loading screen's
  /// help buttons) can ask native code to open an allow-listed link. Idempotent.
  private func installLinkBridge() {
    // Mark the controller, not the web view: web views can share one controller, and
    // WebKit raises an exception when the same handler name is added to it twice.
    let controller = configuration.userContentController
    if objc_getAssociatedObject(controller, NusaUITheme.linkKeyPointer) != nil { return }
    objc_setAssociatedObject(controller, NusaUITheme.linkKeyPointer, true, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    controller.add(NusaLinkHandler.shared, name: NusaLinkHandler.name)
  }

  private func injectThemeScripts() {
    let scripts = NusaUITheme.userScripts()
    guard !scripts.isEmpty else { return }
    // Idempotent: a web view can be told to load many times, and adding the same
    // user script repeatedly would run our CSS/JS once per navigation history.
    if objc_getAssociatedObject(self, NusaUITheme.scriptsKeyPointer) != nil { return }
    objc_setAssociatedObject(self, NusaUITheme.scriptsKeyPointer, true, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    for script in scripts {
      configuration.userContentController.addUserScript(script)
    }
  }
}

// MARK: - Document wrapping

extension NusaUITheme {
  /// Insert our CSS `<link>`-less style block into a document we are about to load.
  static func wrapWithTheme(_ html: String) -> String {
    let theme = currentTheme()
    guard theme.enabled, !theme.css.isEmpty else { return html }
    let style = "<style id=\"nusabay-theme\">\(theme.css)</style>"
    if let head = html.range(of: "</head>", options: .caseInsensitive) {
      var copy = html
      copy.insert(contentsOf: style, at: head.lowerBound)
      return copy
    }
    return style + html
  }
}

// MARK: - Link bridge

/// Opens a fixed, native-owned link on behalf of a web page. The page only names a
/// target; the URL never comes from the page, so a compromised page cannot open an
/// arbitrary address. Keep the invite in sync with `DISCORD_INVITE_URL` in server.py.
final class NusaLinkHandler: NSObject, WKScriptMessageHandler {
  static let shared = NusaLinkHandler()
  static let name = "nusabayLink"
  private static let targets: [String: String] = [
    "discord": "https://discord.gg/hkQ7gGzcyA",
    "ticket": "https://discord.gg/hkQ7gGzcyA",
  ]

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any],
          (body["action"] as? String) == "open",
          let target = body["target"] as? String,
          let raw = NusaLinkHandler.targets[target],
          let url = URL(string: raw) else { return }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }
  }
}
