import Foundation

/// Who an agent is to the person: the name of its chat and the color of its project.
public struct AgentTag: Equatable, Sendable {
    public var name: String?
    public var color: ProjectColor

    public init(name: String? = nil, color: ProjectColor = .standard) {
        self.name = name
        self.color = color
    }

    /// The names of several agents side by side: a second one with a name another already has gets a number behind it.
    public static func names(of tags: [AgentTag], unnamed: String) -> [String] {
        var seen: [String: Int] = [:]
        return tags.map { tag in
            let name = tag.name ?? unnamed
            let count = (seen[name] ?? 0) + 1
            seen[name] = count
            return count == 1 ? name : "\(name) \(count)"
        }
    }
}

/// The color a person gave a project. The words on it follow the rule of the client's `accent-contrast.ts`, and both
/// sides test the same table.
public struct ProjectColor: Equatable, Sendable {
    /// The color of a project that never got one, `DEFAULT_PROJECT_COLOR` in the contracts.
    public static let standard = ProjectColor(rgb: 0x7C74FF)
    private static let lightInk = ProjectColor(rgb: 0xFFFFFF)
    private static let darkInk = ProjectColor(rgb: 0x18181B)

    public let rgb: UInt32

    public init(rgb: UInt32) {
        self.rgb = rgb
    }

    /// Reads `#rrggbb`; anything else is no color.
    public init?(hex: String) {
        guard hex.count == 7, hex.hasPrefix("#"), hex.dropFirst().allSatisfy(\.isHexDigit), let rgb = UInt32(hex.dropFirst(), radix: 16) else {
            return nil
        }
        self.rgb = rgb
    }

    /// White or nearly black, whichever stands out more.
    public var ink: ProjectColor {
        contrast(with: Self.lightInk) >= contrast(with: Self.darkInk) ? Self.lightInk : Self.darkInk
    }

    /// The WCAG contrast ratio, from 1 to 21.
    public func contrast(with other: ProjectColor) -> Double {
        let lighter = max(luminance, other.luminance)
        let darker = min(luminance, other.luminance)
        return (lighter + 0.05) / (darker + 0.05)
    }

    private var luminance: Double {
        func linear(_ shift: UInt32) -> Double {
            let value = Double((rgb >> shift) & 0xFF) / 255
            return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0)
    }
}
