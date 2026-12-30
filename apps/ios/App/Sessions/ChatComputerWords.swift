import Foundation

/// The words of a run of Computer Use, as `computer:card` in the desktop's locales.
enum ComputerWords {
    static func icon(_ verb: ComputerVerb) -> String {
        switch verb {
        case .look, .read: "eye"
        case .apps: "layout-grid"
        case .open: "app-window"
        case .click: "mouse-pointer-2"
        case .type, .setValue: "text-cursor-input"
        case .key: "keyboard"
        case .scroll: "move-vertical"
        case .drag: "move"
        case .menu: "square-menu"
        case .wait: "hourglass"
        case .fill: "list-checks"
        }
    }

    /// What one action does while it runs, what it did, or what it could not do.
    static func line(_ action: ComputerAction) -> String {
        let object = action.verb.aims ? action.object : nil
        return switch action.state {
        case .running: now(action.verb, object)
        case .done: done(action.verb, object)
        case .held, .failed: failed(action.verb, object)
        }
    }

    private static func now(_ verb: ComputerVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Opening \(object)")
            case .click: return String(localized: "Clicking \(object)")
            case .type: return String(localized: "Typing in \(object)")
            case .key: return String(localized: "Pressing \(object)")
            case .setValue: return String(localized: "Filling in \(object)")
            case .drag: return String(localized: "Dragging \(object)")
            case .menu: return String(localized: "Choosing \(object)")
            case .read: return String(localized: "Reading \(object)")
            case .look, .apps, .scroll, .wait, .fill: break
            }
        }
        return switch verb {
        case .look: String(localized: "Reading the window")
        case .apps: String(localized: "Listing the apps")
        case .open: String(localized: "Opening an app")
        case .click: String(localized: "Clicking")
        case .type: String(localized: "Typing")
        case .key: String(localized: "Pressing keys")
        case .setValue: String(localized: "Filling in a field")
        case .scroll: String(localized: "Scrolling")
        case .drag: String(localized: "Dragging")
        case .menu: String(localized: "Reading the menus")
        case .read: String(localized: "Reading an element")
        case .wait: String(localized: "Waiting for the app")
        case .fill: String(localized: "Filling in a form")
        }
    }

    private static func done(_ verb: ComputerVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Opened \(object)")
            case .click: return String(localized: "Clicked \(object)")
            case .type: return String(localized: "Typed in \(object)")
            case .key: return String(localized: "Pressed \(object)")
            case .setValue: return String(localized: "Filled in \(object)")
            case .drag: return String(localized: "Dragged \(object)")
            case .menu: return String(localized: "Chose \(object)")
            case .read: return String(localized: "Read \(object)")
            case .look, .apps, .scroll, .wait, .fill: break
            }
        }
        return switch verb {
        case .look: String(localized: "Read the window")
        case .apps: String(localized: "Listed the apps")
        case .open: String(localized: "Opened an app")
        case .click: String(localized: "Clicked")
        case .type: String(localized: "Typed text")
        case .key: String(localized: "Pressed keys")
        case .setValue: String(localized: "Filled in a field")
        case .scroll: String(localized: "Scrolled")
        case .drag: String(localized: "Dragged")
        case .menu: String(localized: "Read the menus")
        case .read: String(localized: "Read an element")
        case .wait: String(localized: "Waited for the app")
        case .fill: String(localized: "Filled in a form")
        }
    }

    private static func failed(_ verb: ComputerVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Could not open \(object)")
            case .click: return String(localized: "Could not click \(object)")
            case .type: return String(localized: "Could not type in \(object)")
            case .key: return String(localized: "Could not press \(object)")
            case .setValue: return String(localized: "Could not fill in \(object)")
            case .drag: return String(localized: "Could not drag \(object)")
            case .menu: return String(localized: "Could not choose \(object)")
            case .read: return String(localized: "Could not read \(object)")
            case .look, .apps, .scroll, .wait, .fill: break
            }
        }
        return switch verb {
        case .look: String(localized: "Could not read the window")
        case .apps: String(localized: "Could not list the apps")
        case .open: String(localized: "Could not open the app")
        case .click: String(localized: "Could not click")
        case .type: String(localized: "Could not type")
        case .key: String(localized: "Could not press keys")
        case .setValue: String(localized: "Could not fill in a field")
        case .scroll: String(localized: "Could not scroll")
        case .drag: String(localized: "Could not drag")
        case .menu: String(localized: "Could not use the menus")
        case .read: String(localized: "Could not read an element")
        case .wait: String(localized: "Waited for the app")
        case .fill: String(localized: "Could not fill in the form")
        }
    }

    /// Why an action was held or failed; every refusal without words of its own only says that it did not work.
    static func reason(_ code: String?) -> String {
        switch code {
        case "awaiting-approval": String(localized: "Your permission was needed")
        case "busy": String(localized: "Another agent had the app")
        case "paused": String(localized: "You had paused the agent")
        case "taken-over": String(localized: "You had control")
        case "stopped": String(localized: "You stopped the agent")
        case "stale-state": String(localized: "The window had changed")
        case "desktop-unavailable": String(localized: "The Mac was locked")
        case "desktop-changed": String(localized: "The Mac was locked in the meantime")
        case "timeout": String(localized: "It took too long")
        case "declined": String(localized: "You did not allow this app")
        case "needs-front": String(localized: "This only works with the app in front")
        case "terminal": String(localized: "An agent cannot use a terminal app")
        case "unknown-app": String(localized: "The app was not open")
        case "app-refused": String(localized: "The app did not accept it")
        default: String(localized: "It did not work")
        }
    }

    static func used(_ apps: [ComputerApp]) -> String {
        guard let first = apps.first?.name else { return String(localized: "Used Computer Use") }
        guard apps.count > 1 else { return String(localized: "Used \(first)") }
        guard apps.count > 2 else { return String(localized: "Used \(first) and \(apps[1].name)") }
        return String(localized: "Used \(first) and \(apps.count - 1) other apps")
    }
}
