import Foundation

/// A key combination with Command as a menu shows it, so a combo can be matched to the menu item it stands for.
/// Keys posted to an app behind the person's work reach its views but never its menu's key equivalents, so such a
/// combo is pressed as its menu item instead.
public enum MenuShortcut {
    /// `ctrl+option+shift+cmd+<key>` in that order with a lowercase key, as `Menus` lists a shortcut; nil for a
    /// combo without Command or whose key prints nothing.
    public static func canonical(_ combo: String) -> String? {
        let parts = KeyCombo.split(combo)
        guard let key = KeyCombo.character(of: parts.key) else {
            return nil
        }
        var modifiers = Set<String>()
        for part in parts.modifiers {
            switch part {
            case "cmd", "command":
                modifiers.insert("cmd")
            case "shift":
                modifiers.insert("shift")
            case "alt", "option", "opt":
                modifiers.insert("option")
            case "ctrl", "control":
                modifiers.insert("ctrl")
            default:
                return nil
            }
        }
        guard modifiers.contains("cmd") else {
            return nil
        }
        return (["ctrl", "option", "shift", "cmd"].filter(modifiers.contains) + [key]).joined(separator: "+")
    }
}
