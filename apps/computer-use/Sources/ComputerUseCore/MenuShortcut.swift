import CoreGraphics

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
        // The written modifiers, not the flags of the parsed combo: `plus` adds Shift there, which a menu does not list.
        guard let flags = try? KeyCombo.flags(of: parts.modifiers, in: combo), flags.contains(.maskCommand),
            !flags.contains(.maskSecondaryFn)
        else {
            return nil
        }
        let names: [(CGEventFlags, String)] = [
            (.maskControl, "ctrl"), (.maskAlternate, "option"), (.maskShift, "shift"), (.maskCommand, "cmd"),
        ]
        return (names.filter { flags.contains($0.0) }.map(\.1) + [key]).joined(separator: "+")
    }
}
