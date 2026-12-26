import Foundation
import LucideSwift

/// Lucide icons by the name a project stores, such as `triangle-alert`.
@MainActor enum LucideNames {
    private static let icons: [String: LucideIconName] = {
        var icons = Dictionary(
            LucideIconName.allCases.map { ($0.rawValue.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        icons["package"] = .packageIcon
        return icons
    }()

    static func icon(named name: String) -> LucideIconName? {
        icons[name.replacingOccurrences(of: "-", with: "").lowercased()]
    }
}
