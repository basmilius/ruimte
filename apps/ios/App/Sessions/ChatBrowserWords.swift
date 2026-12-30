import Foundation

/// The words of a run of `browser_run`, as `browser-runs` in the desktop's locales.
enum BrowserWords {
    static func icon(_ verb: BrowserVerb) -> String {
        switch verb {
        case .click, .hover: "mouse-pointer-2"
        case .fill: "text-cursor-input"
        case .press: "keyboard"
        case .select: "list-checks"
        case .scroll: "move-vertical"
        case .go, .open, .run, .kept: "globe"
        case .back: "arrow-left"
        case .reload: "rotate-cw"
        case .wait: "hourglass"
        case .eval: "square-terminal"
        case .look: "eye"
        case .shot: "camera"
        case .close: "x"
        }
    }

    /// `chrome@390x844` as a person reads it.
    static func page(_ name: String) -> String {
        let parts = name.split(separator: "@", maxSplits: 1).map(String.init)
        let browser =
            switch parts.first {
            case "chrome": "Chrome"
            case "firefox": "Firefox"
            case "webkit": "WebKit"
            default: parts.first ?? name
            }
        return parts.count > 1 ? "\(browser) \(parts[1].replacingOccurrences(of: "x", with: "×"))" : browser
    }

    /// What the browser does, did, or could not do. The reason of a failure stands apart, in `reason`.
    static func line(_ line: BrowserLine) -> String {
        let words =
            switch line.state {
            case .running: now(line.verb, line.object)
            case .done: done(line.verb, line.object)
            case .failed: failed(line.verb, line.object)
            }
        return line.page.map { "\(page($0)): \(words)" } ?? words
    }

    private static func now(_ verb: BrowserVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Opening \(object)")
            case .click: return String(localized: "Clicking \"\(object)\"")
            case .fill: return String(localized: "Filling \(object)")
            case .select: return String(localized: "Picking an option in \(object)")
            case .hover: return String(localized: "Pointing at \"\(object)\"")
            case .go: return String(localized: "Going to \(object)")
            case .wait: return String(localized: "Waiting for \"\(object)\"")
            default: break
            }
        }
        return switch verb {
        case .open: String(localized: "Opening a page")
        case .run: String(localized: "Working in the browser")
        case .click: String(localized: "Clicking")
        case .fill: String(localized: "Filling in a field")
        case .press: String(localized: "Pressing keys")
        case .select: String(localized: "Picking an option")
        case .hover: String(localized: "Pointing at something")
        case .scroll: String(localized: "Scrolling")
        case .go: String(localized: "Going to a page")
        case .back: String(localized: "Going back")
        case .reload: String(localized: "Reloading")
        case .wait: String(localized: "Waiting on the page")
        case .eval: String(localized: "Running a script")
        case .look: String(localized: "Reading the page")
        case .shot: String(localized: "Taking a screenshot")
        case .close: String(localized: "Closing the browser")
        case .kept: kept
        }
    }

    private static func done(_ verb: BrowserVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Opened \(object)")
            case .click: return String(localized: "Clicked \"\(object)\"")
            case .fill: return String(localized: "Filled \(object)")
            case .select: return String(localized: "Picked an option in \(object)")
            case .hover: return String(localized: "Pointed at \"\(object)\"")
            case .go: return String(localized: "Went to \(object)")
            case .wait: return String(localized: "Waited for \"\(object)\"")
            default: break
            }
        }
        return switch verb {
        case .open: String(localized: "Opened a page")
        case .run: String(localized: "Worked in the browser")
        case .click: String(localized: "Clicked")
        case .fill: String(localized: "Filled in a field")
        case .press: String(localized: "Pressed keys")
        case .select: String(localized: "Picked an option")
        case .hover: String(localized: "Pointed at something")
        case .scroll: String(localized: "Scrolled")
        case .go: String(localized: "Went to a page")
        case .back: String(localized: "Went back")
        case .reload: String(localized: "Reloaded")
        case .wait: String(localized: "Waited on the page")
        case .eval: String(localized: "Ran a script")
        case .look: String(localized: "Read the page")
        case .shot: String(localized: "Took a screenshot")
        case .close: String(localized: "Closed the browser")
        case .kept: kept
        }
    }

    private static func failed(_ verb: BrowserVerb, _ object: String?) -> String {
        if let object {
            switch verb {
            case .open: return String(localized: "Couldn't open \(object)")
            case .click: return String(localized: "Couldn't click \"\(object)\"")
            case .fill: return String(localized: "Couldn't fill \(object)")
            case .select: return String(localized: "Couldn't pick an option in \(object)")
            case .hover: return String(localized: "Couldn't point at \"\(object)\"")
            case .go: return String(localized: "Couldn't go to \(object)")
            case .wait: return String(localized: "Stopped waiting for \"\(object)\"")
            default: break
            }
        }
        return switch verb {
        case .open: String(localized: "Couldn't open the page")
        case .run: String(localized: "Couldn't use the browser")
        case .click: String(localized: "Couldn't click")
        case .fill: String(localized: "Couldn't fill in a field")
        case .press: String(localized: "Couldn't press keys")
        case .select: String(localized: "Couldn't pick an option")
        case .hover: String(localized: "Couldn't point at something")
        case .scroll: String(localized: "Couldn't scroll")
        case .go: String(localized: "Couldn't go to the page")
        case .back: String(localized: "Couldn't go back")
        case .reload: String(localized: "Couldn't reload")
        case .wait: String(localized: "Couldn't wait any longer")
        case .eval: String(localized: "Couldn't run the script")
        case .look: String(localized: "Couldn't read the page")
        case .shot: String(localized: "Couldn't take a screenshot")
        case .close: String(localized: "Couldn't close the browser")
        case .kept: kept
        }
    }

    private static var kept: String { String(localized: "Left the browser open, since not every step worked") }

    static func reason(_ code: String?) -> String {
        switch code {
        case "not-found": String(localized: "It is not on the page.")
        case "ambiguous": String(localized: "The page has more than one.")
        case "hidden": String(localized: "It is not visible.")
        case "disabled": String(localized: "It is turned off.")
        case "moving": String(localized: "It keeps moving.")
        case "outside": String(localized: "It is out of reach.")
        case "covered": String(localized: "Something covers it.")
        case "timeout": String(localized: "It took too long.")
        case "load-failed": String(localized: "The page did not load.")
        case "no-page": String(localized: "There is no page at that address.")
        case "declined": String(localized: "You did not allow public addresses.")
        case "ruimte-port": String(localized: "Ruimte uses that port itself.")
        case "crashed": String(localized: "The browser quit.")
        case "no-uploads": String(localized: "It takes a file.")
        case "no-option": String(localized: "The list has no such option.")
        case "script-failed": String(localized: "The script failed.")
        case "bad-step": String(localized: "The agent wrote a wrong step.")
        case "browsers-off": String(localized: "Browsers for agents are turned off.")
        case "too-many-sessions": String(localized: "The agent has too many browsers open.")
        case "too-many-pages": String(localized: "Too many pages are open.")
        default: String(localized: "It didn't work.")
        }
    }
}
