import CoreGraphics
import Foundation

public struct KeyCombo: Sendable {
    public let keyCode: CGKeyCode
    public let flags: CGEventFlags
    public let name: String

    public init(keyCode: CGKeyCode, flags: CGEventFlags, name: String) {
        self.keyCode = keyCode
        self.flags = flags
        self.name = name
    }

    /// ANSI virtual key codes. A letter goes by its position on a US keyboard, not by the active layout.
    private static let keys: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12,
        "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23,
        "=": 24, "equal": 24, "9": 25, "7": 26, "-": 27, "minus": 27, "8": 28, "0": 29, "]": 30,
        "rightbracket": 30, "o": 31, "u": 32, "[": 33, "leftbracket": 33, "i": 34, "p": 35, "l": 37,
        "j": 38, "'": 39, "quote": 39, "k": 40, ";": 41, "semicolon": 41, "\\": 42, "backslash": 42,
        ",": 43, "comma": 43, "/": 44, "slash": 44, "n": 45, "m": 46, ".": 47, "period": 47, "`": 50,
        "grave": 50, "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
        "escape": 53, "esc": 53, "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116,
        "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126, "f1": 122, "f2": 120,
        "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103,
        "f12": 111, "help": 114,
    ]

    /// Hardware sends these with the fn and keypad bits set, and some apps only react when they are.
    private static let navigationKeys: Set<String> = ["left", "right", "up", "down"]
    private static let functionKeys: Set<String> = ["home", "end", "pageup", "pagedown", "forwarddelete", "help"]

    /// Select all, cut, copy, paste, undo and redo: AppKit sends them to the focused view of the key window, and an app
    /// behind the person's work has none, so there they do nothing, by key or by menu.
    public var editsFocusedText: Bool {
        guard flags.contains(.maskCommand), !flags.contains(.maskControl), !flags.contains(.maskAlternate) else {
            return false
        }
        let shifted = flags.contains(.maskShift)
        switch keyCode {
        case 0, 7, 8, 9:
            return !shifted
        case 6:
            return true
        default:
            return false
        }
    }

    /// The lowercase parts of a combo, with a `+` that is the key itself as `plus`. The key is empty when there is none.
    static func split(_ text: String) -> (modifiers: [String], key: String) {
        let normalized = text.trimmingCharacters(in: .whitespaces).lowercased()
        if normalized == "+" {
            return ([], "plus")
        }
        var parts = normalized.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
        if normalized.hasSuffix("++") {
            parts.removeLast(2)
            return (parts == [""] ? [] : parts, "plus")
        }
        let key = parts.removeLast()
        return (parts, key)
    }

    /// The character a key prints, so `comma` and `,` are the same; nil for a key such as `return`.
    static func character(of key: String) -> String? {
        if key == "plus" {
            return "+"
        }
        guard let code = keys[key] else {
            return nil
        }
        return keys.first { $0.value == code && $0.key.count == 1 }?.key
    }

    static func flags(of modifiers: [String], in text: String) throws -> CGEventFlags {
        var flags: CGEventFlags = []
        for modifier in modifiers {
            switch modifier {
            case "cmd", "command":
                flags.insert(.maskCommand)
            case "shift":
                flags.insert(.maskShift)
            case "alt", "option", "opt":
                flags.insert(.maskAlternate)
            case "ctrl", "control":
                flags.insert(.maskControl)
            case "fn":
                flags.insert(.maskSecondaryFn)
            default:
                throw AgentError("unknown modifier \"\(modifier)\" in \"\(text)\"; use cmd, shift, option, ctrl or fn")
            }
        }
        return flags
    }

    public static func parse(_ text: String) throws -> KeyCombo {
        let (modifiers, keyName) = split(text)
        guard !keyName.isEmpty else {
            throw AgentError("\"\(text)\" has no key; write it like cmd+n, shift+tab or return")
        }

        var flags = try flags(of: modifiers, in: text)

        let code: CGKeyCode
        if keyName == "plus" {
            code = 24
            flags.insert(.maskShift)
        } else if let known = keys[keyName] {
            code = known
        } else {
            throw AgentError("unknown key \"\(keyName)\" in \"\(text)\"; use a letter, digit, return, escape, tab, space, delete, arrows, home/end, pageup/pagedown or f1-f12")
        }
        if navigationKeys.contains(keyName) {
            flags.formUnion([.maskNumericPad, .maskSecondaryFn])
        } else if functionKeys.contains(keyName) {
            flags.insert(.maskSecondaryFn)
        }
        return KeyCombo(keyCode: code, flags: flags, name: text)
    }
}

/// The most one `type` or `key` sends. The keys go one at a time while every other call for an app waits behind
/// them, and the daemon gives a call only so long to answer; it holds its agents to the same numbers
/// (`packages/actions/src/limits.ts`).
public enum TypingLimit {
    public static let characters = 500
    public static let combos = 50

    public static func check(text: String) throws {
        guard text.count <= characters else {
            throw AgentError("type takes at most \(characters) characters at a time and got \(text.count); type the rest in another call")
        }
    }

    public static func check(combos: [String]) throws {
        guard combos.count <= Self.combos else {
            throw AgentError("key takes at most \(Self.combos) combos at a time and got \(combos.count); press the rest in another call")
        }
    }
}
