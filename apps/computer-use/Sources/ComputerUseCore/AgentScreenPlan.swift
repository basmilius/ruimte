import CoreGraphics
import Foundation

/// A window that went to the agents' screen and where it stood before. On disk from before it moves, so a helper that
/// comes after a crash can put it back.
public struct MovedWindow: Codable, Equatable, Sendable {
    public let pid: Int32
    public let number: UInt32
    /// Tells the process from a later one with the same pid.
    public let launchedAt: Date?
    public let frame: CGRect

    public init(pid: Int32, number: UInt32, launchedAt: Date?, frame: CGRect) {
        self.pid = pid
        self.number = number
        self.launchedAt = launchedAt
        self.frame = frame
    }

    public func isFrom(launchedAt other: Date?) -> Bool {
        switch (launchedAt, other) {
        case let (mine?, theirs?):
            return abs(mine.timeIntervalSince(theirs)) < 1
        case (nil, nil):
            return true
        default:
            return false
        }
    }

    /// Nothing for a file that is missing or damaged.
    public static func load(from path: String) -> [MovedWindow] {
        guard let data = FileManager.default.contents(atPath: path) else {
            return []
        }
        return (try? JSONDecoder().decode([MovedWindow].self, from: data)) ?? []
    }

    public static func save(_ windows: [MovedWindow], to path: String) throws {
        guard !windows.isEmpty else {
            if FileManager.default.fileExists(atPath: path) {
                try FileManager.default.removeItem(atPath: path)
            }
            return
        }
        try JSONEncoder().encode(windows).write(to: URL(fileURLWithPath: path), options: .atomic)
    }
}

/// Where the agents' screen and the windows on it go. Every rectangle is global with y down.
public enum AgentScreenPlan {
    public static let size = CGSize(width: 1920, height: 1080)

    /// Off the bottom right corner of the rightmost screen: the two touch in one point, so the pointer never slides onto it.
    public static func origin(beside screens: [CGRect]) -> CGPoint? {
        screens.max { ($0.maxX, $0.maxY) < ($1.maxX, $1.maxY) }.map { CGPoint(x: $0.maxX, y: $0.maxY) }
    }

    /// The window made to fit, in the corner where it covers the least of the others. An app such as Chromium stops
    /// drawing once nothing of its window shows.
    public static func place(_ size: CGSize, among others: [CGRect], on screen: CGRect) -> CGRect {
        let size = CGSize(width: min(size.width, screen.width), height: min(size.height, screen.height))
        let left = screen.minX
        let right = screen.maxX - size.width
        let top = screen.minY
        let bottom = screen.maxY - size.height
        let corners = [(left, top), (right, bottom), (right, top), (left, bottom)].map { CGRect(origin: CGPoint(x: $0, y: $1), size: size) }
        let covered = corners.map { corner in
            others.reduce(0) { sum, other in
                let shared = corner.intersection(other)
                return sum + (shared.isNull ? 0 : shared.width * shared.height)
            }
        }
        let least = covered.min() ?? 0
        return zip(corners, covered).first { $1 == least }?.0 ?? CGRect(origin: screen.origin, size: size)
    }

    /// Where a window goes back to: its old place, or the first screen when the one it stood on is gone.
    public static func home(for frame: CGRect, on screens: [CGRect]) -> CGRect {
        let center = CGPoint(x: frame.midX, y: frame.midY)
        guard !screens.contains(where: { $0.contains(center) }), let main = screens.first else {
            return frame
        }
        let size = CGSize(width: min(frame.width, main.width), height: min(frame.height, main.height))
        return CGRect(x: main.midX - size.width / 2, y: main.midY - size.height / 2, width: size.width, height: size.height)
    }
}
