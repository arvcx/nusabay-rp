import Foundation
import Darwin

/// Reads the player's live state straight from GTA5Engine globals.
///
/// Native only reports state to the server from inside a finished network session,
/// which our launch flow does not reach, so we read the same globals its own
/// `CGame::Update` state logger uses. Offsets are relative to the engine image base
/// (VA minus 0x100000000) and were taken from the shipped GTA5Engine.dylib.
///
/// Every read goes through `vm_read_overwrite`: a wrong or stale pointer yields nil
/// instead of a crash. Nothing is ever written.
enum NusaEngineProbe {
  struct Sample {
    var x: Double
    var y: Double
    var z: Double
    /// Degrees, 0..<360.
    var heading: Double
    /// Raw engine health. A freemode ped has 200 and is dead at 100.
    var health: Double
    var maxHealth: Double
    var inVehicle: Bool
    var clock: (h: Int, m: Int)?
  }

  private enum Offset {
    static let position: UInt = 0x2ce64d0      // CPlayerInfo::ms_cachedMainPlayerPos, 3 x Float32
    static let health: UInt = 0x2e55b5c        // Float32, then max health at +4
    static let player: UInt = 0x2cdf150        // *(p) + 8 -> local ped
    static let clock: UInt = 0x29e56e0         // Int32 hour, minute, second
    static let pedHeading: UInt = 0x580        // Float32 radians
    static let pedFlags: UInt = 0x146b         // bit 0x40: in a vehicle
    static let pedVehicle: UInt = 0x1570
  }

  static func sample(engineBase base: UInt) -> Sample? {
    guard base != 0,
          let pos = floats(base + Offset.position, 3),
          let hp = floats(base + Offset.health, 2),
          pos.allSatisfy({ $0.isFinite && abs($0) < 20_000 }),
          hp[1] > 0, hp[1] <= 1000, hp[0] >= 0, hp[0] <= 1000 else { return nil }
    // Before the world loads the placeholder ped stands at the map origin.
    guard abs(pos[0]) > 5 || abs(pos[1]) > 5 else { return nil }
    guard let holder = pointer(base + Offset.player), let ped = pointer(holder + 8) else { return nil }

    var heading = 0.0
    if let r = floats(ped + Offset.pedHeading, 1)?.first, r.isFinite {
      heading = (Double(r) * 180 / .pi).truncatingRemainder(dividingBy: 360)
      if heading < 0 { heading += 360 }
    }
    let flag = bytes(ped + Offset.pedFlags, 1)?.first ?? 0
    let inVehicle = flag & 0x40 != 0 && pointer(ped + Offset.pedVehicle) != nil

    var clock: (h: Int, m: Int)?
    if let raw = bytes(base + Offset.clock, 8) {
      let h = Int(Int32(bitPattern: word(raw, 0))), m = Int(Int32(bitPattern: word(raw, 4)))
      if (0..<24).contains(h), (0..<60).contains(m) { clock = (h, m) }
    }
    return Sample(x: Double(pos[0]), y: Double(pos[1]), z: Double(pos[2]), heading: heading,
                  health: Double(hp[0]), maxHealth: Double(hp[1]), inVehicle: inVehicle, clock: clock)
  }

  // MARK: - Guarded memory access

  static func bytes(_ address: UInt, _ count: Int) -> [UInt8]? {
    guard address > 0x10000 else { return nil }
    var out = [UInt8](repeating: 0, count: count)
    var got: vm_size_t = 0
    let result: kern_return_t = out.withUnsafeMutableBytes { raw in
      guard let target = raw.baseAddress else { return KERN_FAILURE }
      return vm_read_overwrite(mach_task_self_, vm_address_t(address), vm_size_t(count),
                               vm_address_t(UInt(bitPattern: target)), &got)
    }
    return result == KERN_SUCCESS && got == vm_size_t(count) ? out : nil
  }

  private static func word(_ raw: [UInt8], _ at: Int) -> UInt32 {
    UInt32(raw[at]) | UInt32(raw[at + 1]) << 8 | UInt32(raw[at + 2]) << 16 | UInt32(raw[at + 3]) << 24
  }

  static func words(_ address: UInt, _ count: Int) -> [UInt32]? {
    guard let raw = bytes(address, count * 4) else { return nil }
    return (0..<count).map { word(raw, $0 * 4) }
  }

  private static func floats(_ address: UInt, _ count: Int) -> [Float]? {
    guard let raw = bytes(address, count * 4) else { return nil }
    return (0..<count).map { Float(bitPattern: word(raw, $0 * 4)) }
  }

  static func pointer(_ address: UInt) -> UInt? {
    guard let raw = bytes(address, 8) else { return nil }
    let value = UInt(word(raw, 0)) | UInt(word(raw, 4)) << 32
    return value > 0x10000 && value & 7 == 0 ? value : nil
  }
}
