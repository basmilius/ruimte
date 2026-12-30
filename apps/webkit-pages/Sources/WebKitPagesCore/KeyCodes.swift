/// The place of a key on a Mac keyboard, by the name the web gives that place.
public enum KeyCodes {
    private static let codes: [String: UInt16] = [
        "KeyA": 0, "KeyS": 1, "KeyD": 2, "KeyF": 3, "KeyH": 4, "KeyG": 5, "KeyZ": 6, "KeyX": 7, "KeyC": 8, "KeyV": 9, "KeyB": 11, "KeyQ": 12,
        "KeyW": 13, "KeyE": 14, "KeyR": 15, "KeyY": 16, "KeyT": 17, "KeyO": 31, "KeyU": 32, "KeyI": 34, "KeyP": 35, "KeyL": 37, "KeyJ": 38,
        "KeyK": 40, "KeyN": 45, "KeyM": 46,
        "Digit1": 18, "Digit2": 19, "Digit3": 20, "Digit4": 21, "Digit6": 22, "Digit5": 23, "Digit9": 25, "Digit7": 26, "Digit8": 28, "Digit0": 29,
        "Equal": 24, "Minus": 27, "BracketRight": 30, "BracketLeft": 33, "Quote": 39, "Semicolon": 41, "Backslash": 42, "Comma": 43, "Slash": 44,
        "Period": 47, "Backquote": 50,
        "Enter": 36, "Tab": 48, "Space": 49, "Backspace": 51, "Escape": 53, "MetaLeft": 55, "ShiftLeft": 56, "AltLeft": 58, "ControlLeft": 59,
        "Insert": 114, "Home": 115, "PageUp": 116, "Delete": 117, "End": 119, "PageDown": 121,
        "ArrowLeft": 123, "ArrowRight": 124, "ArrowDown": 125, "ArrowUp": 126,
        "F1": 122, "F2": 120, "F3": 99, "F4": 118, "F5": 96, "F6": 97, "F7": 98, "F8": 100, "F9": 101, "F10": 109, "F11": 103, "F12": 111,
        "F13": 105, "F14": 107, "F15": 113, "F16": 106, "F17": 64, "F18": 79, "F19": 80, "F20": 90,
    ]

    /// AppKit writes a key that types nothing as a character of its own.
    private static let characters: [String: String] = [
        "Enter": "\r", "Tab": "\t", "Escape": "\u{1b}", "Backspace": "\u{7f}", "Delete": "\u{f728}", "Insert": "\u{f727}", "Home": "\u{f729}",
        "End": "\u{f72b}", "PageUp": "\u{f72c}", "PageDown": "\u{f72d}", "ArrowUp": "\u{f700}", "ArrowDown": "\u{f701}", "ArrowLeft": "\u{f702}",
        "ArrowRight": "\u{f703}",
    ]

    public static func code(_ name: String) -> UInt16? {
        codes[name]
    }

    /// What the event of a key carries as its characters.
    public static func text(of key: String) -> String {
        if key.count > 1, key.hasPrefix("F"), let number = UInt32(key.dropFirst()), (1...35).contains(number) {
            return String(UnicodeScalar(0xf703 + number)!)
        }
        return characters[key] ?? key
    }

    public static func isModifier(_ key: String) -> Bool {
        ["Shift", "Control", "Alt", "Meta"].contains(key)
    }
}
