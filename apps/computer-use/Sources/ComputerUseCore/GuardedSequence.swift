import Foundation

/// A ticket is consumed before calling the app. A failed or interrupted write never leaves a reusable ticket.
public struct SequenceTicket: Sendable {
    public let token: String
    private let sessionID: String
    private let windowID: String
    private let remaining: Set<Int>
    private let count: Int

    public init(sessionID: String, windowID: String, token: String, elements: Set<Int>) {
        self.sessionID = sessionID
        self.windowID = windowID
        self.token = token
        self.remaining = elements
        self.count = 0
    }

    private init(previous: Self, element: Int, token: String, confirmed: Bool) {
        self.sessionID = previous.sessionID
        self.windowID = previous.windowID
        self.token = token
        self.count = previous.count + 1
        self.remaining = confirmed && count < 5 ? previous.remaining.subtracting([element]) : []
    }

    public func matches(_ request: Request, windowID: String, nowMs: Double) -> Bool {
        guard let timeout = request.timeout, timeout.isFinite, timeout > 0, timeout <= 45,
              let deadline = request.deadlineMs, deadline.isFinite, deadline > nowMs else {
            return false
        }
        return !sessionID.isEmpty && sessionID == request.sessionID && self.windowID == windowID
            && token == request.sequenceToken && request.front != true && request.screenshot != true
    }

    public func allows(_ element: Int, value: String) -> Bool {
        remaining.contains(element) && value.utf16.count <= 500
            && !value.unicodeScalars.contains { $0.properties.generalCategory == .control }
    }

    /// The last ticket can still authorize a final read when there are no more writes.
    public func after(_ element: Int, token: String, confirmed: Bool) -> Self {
        Self(previous: self, element: element, token: token, confirmed: confirmed)
    }
}

/// A field is only eligible if the agent saw its complete initial value. Empty and unreadable are distinct.
public struct SequenceField: Equatable, Sendable {
    private let signature: ElementSignature
    private let subrole: String?
    private let value: String
    public let frame: CGRect

    public init?(signature: ElementSignature, subrole: String?, value: String?, enabled: Bool, frame: CGRect?, visible: CGRect, maxText: Int) {
        guard signature.role == "AXTextField" || signature.role == "AXTextArea",
              subrole == nil || subrole == "AXUnknown" || subrole == "AXSearchField",
              enabled, let value, value.count <= maxText, value.isEmpty || VisibleText.clean(value) == value,
              let frame, !Clipping.isOffscreen(frame, within: visible) else {
            return nil
        }
        self.signature = signature
        self.subrole = subrole
        self.value = value
        self.frame = frame
    }
}
