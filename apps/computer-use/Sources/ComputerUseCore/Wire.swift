import Foundation

/// One command to the helper. The reply is `{"ok": true, "result": {...}}` or `{"ok": false, "error": "..."}`.
public struct Request: Codable, Sendable {
    /// The content of `$RUIMTE_HOME/local.key`; a request without it is refused before anything else is read.
    public var secret: String?
    public var command: String
    public var app: String?
    /// Whose session this is about, opaque here. Without it a command shares one session with every other such caller,
    /// and a presence, press or `clear-stop` is about all of them.
    public var agent: String?
    /// The name of its chat and the color of its project as `#rrggbb`, which tell it apart from others at work.
    public var name: String?
    public var color: String?
    /// A daemon assigns a new ID when the holder, turn, or grant changes.
    public var sessionID: String?
    /// From the doctor call that started this operation, before any wait for approval.
    public var desktopToken: String?
    /// One use, for the next guarded step or its final reading.
    public var sequenceToken: String?
    /// The daemon's deadline in Unix milliseconds, including time spent waiting for the socket and the main actor.
    public var deadlineMs: Double?
    public var element: Int?
    public var x: Double?
    public var y: Double?
    public var count: Int?
    public var text: String?
    public var value: String?
    public var combos: [String]?
    public var prompt: Bool?
    public var maxDepth: Int?
    public var maxElements: Int?
    public var screenshot: Bool?
    public var maxText: Int?
    public var button: String?
    public var direction: String?
    public var pages: Double?
    /// A menu index or a path such as "File > Save".
    public var path: String?
    /// Wait for the UI to settle after the action and answer with a fresh state.
    public var withState: Bool?
    /// Bring the app to the front and use the real pointer and keyboard; without it the call works behind the person's work.
    public var front: Bool?
    /// For `state`: only the elements whose title, value, description or identifier holds this, and what they sit in.
    public var find: String?
    /// For `state`: only the subtree of this element from the last state.
    public var within: Int?
    /// For `drag`: where it ends, an element from the last state or a pixel of its screenshot.
    public var toElement: Int?
    public var toX: Double?
    public var toY: Double?
    /// For `wait`: the text that has to leave the tree.
    public var gone: String?
    /// For `wait`: how long to wait for the condition, in seconds.
    public var timeout: Double?
    /// The `presence` state: one of `PhantomState.presenceStates`.
    public var state: String?
    /// The step line of the menu bar item for a `presence` state.
    public var step: String?
    /// For a `presence` state: show it for a moment, then end the session the way `done` does.
    public var ends: Bool?
    /// For `doctor` with `prompt`: ask macOS for this one grant only (`accessibility` or `screenRecording`) and
    /// leave opening System Settings to the caller.
    public var grant: String?
    /// For `view` and `film`: how many pixels wide the picture may be. For `view`: the stamp of the one the caller already has.
    public var width: Double?
    public var since: String?
    /// For `film` and `film-key`: the caller's own name for the film.
    public var film: String?
    /// For `open`: an app this call starts goes to the agents' screen.
    public var agentScreen: Bool?

    public init(command: String) {
        self.command = command
    }

    /// Nil for a request that says nothing about who sent it, so the agent keeps the tag it had.
    public var tag: AgentTag? {
        guard name != nil || color != nil else {
            return nil
        }
        return AgentTag(name: name.flatMap { $0.isEmpty ? nil : $0 }, color: color.flatMap(ProjectColor.init(hex:)) ?? .standard)
    }

    public func checkDeadline(nowMs: Double) throws {
        guard let deadlineMs else { return }
        guard deadlineMs.isFinite, nowMs < deadlineMs else {
            throw AgentError("the request expired. Read a fresh state before continuing. Do not retry an interrupted action", code: "timeout")
        }
    }
}

/// Only the secret, so a request is authenticated before the rest of it is trusted to decode.
public struct Credential: Decodable, Sendable {
    public var secret: String?
}

public struct AgentError: Error, Sendable {
    public let message: String
    /// A stable name for a refusal a caller branches on; the message is for people and may be reworded.
    public let code: String?

    public init(_ message: String, code: String? = nil) {
        self.message = message
        self.code = code
    }

    public static let stopped = AgentError("stopped by the person (⌥⎋ or the stop button). Run `cu state <app>` to continue.", code: "stopped")
    public static let paused = AgentError("the person paused the session; wait until they resume", code: "paused")
    public static let takenOver = AgentError("the person took over; wait until they resume", code: "taken-over")
    public static let desktopUnavailable = AgentError(
        "the Mac is locked or the desktop is unavailable. Wait for the person, then read a fresh state",
        code: "desktop-unavailable"
    )
    public static let desktopChanged = AgentError(
        "the desktop session changed. Read a fresh state of this app before continuing. Do not retry an interrupted action",
        code: "desktop-changed"
    )

    public static func notAnswering(_ app: String) -> AgentError {
        AgentError("\(app) does not answer right now, so nothing was read or sent. Wait a few seconds, then read a fresh state")
    }

    /// The person did not take over, but the session is held the same way, so it keeps the code a caller waits on.
    public static func keptInFront(_ refusal: String) -> AgentError {
        AgentError("\(refusal), so the session is held as after a take-over; wait until the person resumes", code: "taken-over")
    }

    /// A call in the background that only the front can do; `reason` is the sentence that says why, without its period.
    public static func needsFront(_ reason: String) -> AgentError {
        AgentError(
            "\(reason). Call again with front: that brings the app forward and interrupts the person, so do it only when there is no other way or the person agreed",
            code: "needs-front"
        )
    }
}
