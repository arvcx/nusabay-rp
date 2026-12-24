import Foundation
import ActivityKit

public struct DownloadActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var title: String
    public var subtitle: String
    public var detail: String
    public var bytesDone: Double
    public var bytesTotal: Double
    public var percent: Int
    public var phase: String
    public var updatedAt: Date

    public init(
      title: String,
      subtitle: String,
      detail: String,
      bytesDone: Double,
      bytesTotal: Double,
      percent: Int,
      phase: String,
      updatedAt: Date
    ) {
      self.title = title
      self.subtitle = subtitle
      self.detail = detail
      self.bytesDone = bytesDone
      self.bytesTotal = bytesTotal
      self.percent = percent
      self.phase = phase
      self.updatedAt = updatedAt
    }
  }

  public var id: String
  public var startedAt: Date
  public var totalLabel: String

  public init(id: String, startedAt: Date, totalLabel: String) {
    self.id = id
    self.startedAt = startedAt
    self.totalLabel = totalLabel
  }
}
