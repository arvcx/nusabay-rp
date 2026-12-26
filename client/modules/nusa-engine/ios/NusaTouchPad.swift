import Foundation
import ObjectiveC
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The engine's own touch pad (`TCOverlay` in libgtacompat), seen from outside.
///
/// It already has a control editor that saves position, size and visibility per
/// button, so this only reads what it is doing, opens that editor, and adds crouch on
/// a double tap of the movement stick.
final class NusaTouchPad: NSObject, UIGestureRecognizerDelegate {
  struct Scene: Equatable {
    /// GTA's pause menu, its graphics page or its brightness page.
    var menu = false
    /// The engine's control editor.
    var editing = false
  }

  /// Values of `TCOverlay._context` (table `kLayouts`, libgtacompat 0x3720b8).
  private static let onFoot: Int32 = 1
  private static let menus: Set<Int32> = [7, 9, 12]

  private(set) weak var view: UIView?
  private let context: Int
  private let editing: Int

  init?(in root: UIView, onCrouch: @escaping () -> Void, onJump: @escaping () -> Void) {
    guard let pad = root.subviews.last(where: { NSStringFromClass(type(of: $0)) == "TCOverlay" }),
          let context = NusaTouchPad.offset("_context", in: pad), let editing = NusaTouchPad.offset("_editing", in: pad) else { return nil }
    self.view = pad
    self.context = context
    self.editing = editing
    super.init()
    let taps = StickDoubleTap(target: nil, action: nil)
    taps.isOnStick = { [weak self] in self?.isStick($0) ?? false }
    taps.onDoubleTap = onCrouch
    // Watches only: the pad still receives every touch at once.
    taps.cancelsTouchesInView = false
    taps.delaysTouchesBegan = false
    taps.delaysTouchesEnded = false
    taps.delegate = self
    pad.addGestureRecognizer(taps)
    // Two taps on the sprint button: jump. The first tap still sprints as usual.
    let jumps = StickDoubleTap(target: nil, action: nil)
    jumps.isOnStick = { [weak self] in self?.isSprint($0) ?? false }
    jumps.onDoubleTap = onJump
    jumps.cancelsTouchesInView = false
    jumps.delaysTouchesBegan = false
    jumps.delaysTouchesEnded = false
    jumps.delegate = self
    pad.addGestureRecognizer(jumps)
  }

  var scene: Scene {
    guard let pad = view else { return Scene() }
    let editing = read(pad, self.editing, as: UInt8.self) != 0
    return Scene(menu: !editing && NusaTouchPad.menus.contains(read(pad, context, as: Int32.self)), editing: editing)
  }

  func beginEditing() {
    let begin = NSSelectorFromString("beginEditing")
    guard let pad = view, !scene.editing, pad.responds(to: begin) else { return }
    _ = pad.perform(begin)
  }

  /// Draws the pad again after its NSUserDefaults values changed.
  func reload() {
    let refresh = NSSelectorFromString("refresh")
    guard let pad = view, !scene.editing, pad.responds(to: refresh) else { return }
    _ = pad.perform(refresh)
  }

  /// The double tap replaces the crouch button. Done once, so a player who brings the
  /// button back in the control editor keeps it.
  static func hideCrouchButtonOnce() {
    let store = UserDefaults.standard, done = "nusaCrouchDoubleTap.v1"
    guard !store.bool(forKey: done) else { return }
    store.set(true, forKey: "touchhide.Crouch")
    store.set(true, forKey: done)
  }

  /// Engine buttons the NusaBay HUD replaces: its own menu, mic and chat. The key is
  /// `touchhide.<label>`, the label being TCDef +8 (libgtacompat `UserHidden` 0x1d6280;
  /// rows at 0x374f98 Mic, 0x374fe0 Chat, 0x375028 Aksi, 0x375070 Emote, and Pause).
  /// Done once, so a player can bring one back in the control editor.
  static func hideReplacedButtonsOnce() {
    let store = UserDefaults.standard, done = "nusaHudButtons.v1"
    guard !store.bool(forKey: done) else { return }
    for label in ["Pause", "Mic", "Chat", "Aksi", "Emote"] { store.set(true, forKey: "touchhide." + label) }
    store.set(true, forKey: done)
  }

  /// The pad's keyboard button (`TCOverlay` +0x210, accessibility label "Keyboard") is
  /// not in the button table, so the editor cannot hide it. The HUD has its own chat
  /// box, so it stays hidden whenever the engine shows it.
  func hideKeyboardButton() {
    guard let pad = view else { return }
    for case let button as UIButton in pad.subviews where button.accessibilityLabel == "Keyboard" && !button.isHidden {
      button.isHidden = true
    }
  }

  func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

  // MARK: - TCOverlay

  private func isStick(_ point: CGPoint) -> Bool {
    guard let pad = view, read(pad, editing, as: UInt8.self) == 0,
          read(pad, context, as: Int32.self) == NusaTouchPad.onFoot else { return false }
    typealias ZoneFn = @convention(c) (AnyObject, Selector) -> CGRect
    typealias ButtonFn = @convention(c) (AnyObject, Selector, CGPoint) -> UnsafeRawPointer?
    let zone = NSSelectorFromString("stickZone"), button = NSSelectorFromString("buttonAt:")
    guard let zoneImp = class_getMethodImplementation(type(of: pad), zone), pad.responds(to: zone),
          let buttonImp = class_getMethodImplementation(type(of: pad), button), pad.responds(to: button) else { return false }
    guard unsafeBitCast(zoneImp, to: ZoneFn.self)(pad, zone).contains(point) else { return false }
    return unsafeBitCast(buttonImp, to: ButtonFn.self)(pad, button, point) == nil
  }

  /// The button under `point` is the sprint one: its `def` (a TCDef, id at +0) is "run",
  /// table row libgtacompat 0x3750b8.
  private func isSprint(_ point: CGPoint) -> Bool {
    guard let pad = view, read(pad, editing, as: UInt8.self) == 0,
          read(pad, context, as: Int32.self) == NusaTouchPad.onFoot else { return false }
    typealias ButtonFn = @convention(c) (AnyObject, Selector, CGPoint) -> Unmanaged<AnyObject>?
    typealias DefFn = @convention(c) (AnyObject, Selector) -> UnsafeRawPointer?
    let button = NSSelectorFromString("buttonAt:"), def = NSSelectorFromString("def")
    guard pad.responds(to: button), let buttonImp = class_getMethodImplementation(type(of: pad), button),
          let hit = unsafeBitCast(buttonImp, to: ButtonFn.self)(pad, button, point)?.takeUnretainedValue(),
          hit.responds(to: def), let defImp = class_getMethodImplementation(type(of: hit), def),
          let row = unsafeBitCast(defImp, to: DefFn.self)(hit, def),
          let id = row.load(as: UnsafePointer<CChar>?.self) else { return false }
    return strcmp(id, "run") == 0
  }

  private static func offset(_ name: String, in object: AnyObject) -> Int? {
    class_getInstanceVariable(type(of: object), name).map { ivar_getOffset($0) }
  }

  private func read<T>(_ object: AnyObject, _ offset: Int, as type: T.Type) -> T {
    UnsafeRawPointer(Unmanaged.passUnretained(object).toOpaque()).load(fromByteOffset: offset, as: type)
  }
}

/// Two short taps on the stick, close in time and place. It never claims a touch, so
/// walking and looking around with other fingers are unaffected.
private final class StickDoubleTap: UIGestureRecognizer {
  var isOnStick: ((CGPoint) -> Bool)?
  var onDoubleTap: (() -> Void)?

  private var current: (touch: UITouch, at: CGPoint, time: TimeInterval)?
  private var lastTap: (at: CGPoint, time: TimeInterval)?

  private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches where current == nil {
      let point = touch.location(in: view)
      guard isOnStick?(point) == true else { continue }
      if let tap = lastTap, touch.timestamp - tap.time < 0.3, distance(tap.at, point) < 60 {
        lastTap = nil
        onDoubleTap?()
      } else {
        current = (touch, point, touch.timestamp)
      }
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if let c = current, touches.contains(c.touch) {
      let point = c.touch.location(in: view)
      let short = c.touch.timestamp - c.time < 0.25 && distance(c.at, point) < 12
      lastTap = short ? (point, c.touch.timestamp) : nil
      current = nil
    }
    finish(event)
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    if let c = current, touches.contains(c.touch) { current = nil }
    finish(event)
  }

  /// UIKit hands out new touches to a failed recognizer only after every finger is up.
  private func finish(_ event: UIEvent) {
    let down = (event.touches(for: self) ?? []).contains { $0.phase != .ended && $0.phase != .cancelled }
    if !down { state = .failed }
  }
}
