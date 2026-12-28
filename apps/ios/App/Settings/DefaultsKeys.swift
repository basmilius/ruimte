import SwiftUI

/// A `UserDefaults` entry with the value it reads as before a person sets it, so every screen that shows or changes
/// the setting agrees on both.
struct DefaultsKey<Value: Sendable>: Sendable {
    let name: String
    let fallback: Value
}

extension AppStorage {
    init(_ key: DefaultsKey<Value>) where Value == String {
        self.init(wrappedValue: key.fallback, key.name)
    }

    init(_ key: DefaultsKey<Value>) where Value == Bool {
        self.init(wrappedValue: key.fallback, key.name)
    }

    init(_ key: DefaultsKey<Value>) where Value == Double {
        self.init(wrappedValue: key.fallback, key.name)
    }

    init(_ key: DefaultsKey<Value>) where Value: RawRepresentable, Value.RawValue == String {
        self.init(wrappedValue: key.fallback, key.name)
    }
}

/// The raw values are stored on every install, so they never change.
enum AppAppearance: String, CaseIterable {
    case system, light, dark

    var label: String {
        switch self {
        case .system: String(localized: "System")
        case .light: String(localized: "Light")
        case .dark: String(localized: "Dark")
        }
    }

    /// Nil follows the system.
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

/// The settings more than one screen reads. A name here is stored on every install, so it never changes.
enum Settings {
    static let appearance = DefaultsKey(name: "ruimte.ios.appearance", fallback: AppAppearance.system)
    static let terminalFontSize = DefaultsKey(name: "ruimte.ios.terminalFontSize", fallback: 14.0)
    static let terminalKeyBarHidden = DefaultsKey(name: "ruimte.ios.terminalKeyBarHidden", fallback: false)
    static let showHiddenFiles = DefaultsKey(name: "ruimte.ios.showHiddenFiles", fallback: false)
    /// `stacked` or `split`, how a diff lays out its old and new lines.
    static let diffLayout = DefaultsKey(name: "ruimte.ios.diffLayout", fallback: "stacked")
    /// What a diff opens with; its own menu still turns it for that diff.
    static let showWhitespace = DefaultsKey(name: "ruimte.ios.showWhitespace", fallback: true)
    static let chatStreaming = DefaultsKey(name: "ruimte.chat.streaming", fallback: ChatStreamingMode.words)
    /// A map of the whole canvas in its corner, off until a person turns it on, as on the desktop.
    static let canvasMinimap = DefaultsKey(name: "ruimte.ios.canvasMinimap", fallback: false)
}

/// A machine's last project list, kept so the home screen draws before the machine answers.
enum ProjectsCache {
    static func key(machineID: String) -> String { "ruimte.ios.projects.\(machineID)" }

    /// Names the machine the list came from, so a machine that was replaced does not show the old one's projects.
    static func publicKeyKey(machineID: String) -> String { key(machineID: machineID) + ".publicKey" }
}
