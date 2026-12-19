import ComputerUseCore
import Foundation
import Testing

struct GuardedSequenceTests {
    private let ticket = SequenceTicket(sessionID: "one", windowID: "main", token: "original", elements: [1, 2, 3, 4, 5, 6])

    private func request(token: String = "original", session: String = "one") -> Request {
        var request = Request(command: "sequence-step")
        request.timeout = 45
        request.deadlineMs = 45_000
        request.sequenceToken = token
        request.sessionID = session
        return request
    }

    @Test func aTicketBelongsToOneSessionAndWindowAndCannotBeReplayed() {
        #expect(ticket.matches(request(), windowID: "main", nowMs: 1))
        #expect(!ticket.matches(request(), windowID: "sibling", nowMs: 1))
        #expect(!ticket.matches(request(session: "next"), windowID: "main", nowMs: 1))
        let rotated = ticket.after(1, token: "next", confirmed: true)
        #expect(!rotated.matches(request(), windowID: "main", nowMs: 1))
        #expect(rotated.matches(request(token: "next"), windowID: "main", nowMs: 1))
        #expect(!rotated.allows(1, value: "repeat"))
        #expect(rotated.allows(2, value: "second"))
    }

    @Test func aFailedWriteOrTheFifthWriteLeavesOnlyAFinalRead() {
        let failed = ticket.after(1, token: "read", confirmed: false)
        #expect(!failed.allows(2, value: "next"))
        #expect(failed.matches(request(token: "read"), windowID: "main", nowMs: 1))
        let spent = (1...5).reduce(ticket) { $0.after($1, token: "next-\($1)", confirmed: true) }
        #expect(!spent.allows(6, value: "more"))
    }

    @Test func aSequenceCannotRaiseTheAppRequestPicturesOrOverrunTheBudget() {
        var input = request()
        #expect(!ticket.matches(input, windowID: "main", nowMs: 45_000))
        input.front = true
        #expect(!ticket.matches(input, windowID: "main", nowMs: 1))
        input.front = false
        input.screenshot = true
        #expect(!ticket.matches(input, windowID: "main", nowMs: 1))
        input.screenshot = false
        for timeout in [0, -1, 46, Double.infinity] {
            input.timeout = timeout
            #expect(!ticket.matches(input, windowID: "main", nowMs: 1))
        }
        #expect(!ticket.allows(9, value: "not in state"))
        #expect(!ticket.allows(1, value: "one\ntwo"))
        #expect(!ticket.allows(1, value: "one\u{85}two"))
        #expect(!ticket.allows(1, value: String(repeating: "🍎", count: 251)))
        #expect(ticket.allows(1, value: String(repeating: "🍎", count: 250)))
        #expect(ticket.allows(1, value: ""))
    }

    private func field(value: String? = "", role: String = "AXTextField", subrole: String? = nil, enabled: Bool = true, x: CGFloat = 0) -> SequenceField? {
        SequenceField(
            signature: ElementSignature(role: role, label: "City", identifier: "location"),
            subrole: subrole, value: value, enabled: enabled,
            frame: CGRect(x: x, y: 0, width: 100, height: 24), visible: CGRect(x: 0, y: 0, width: 200, height: 100),
            maxText: 10
        )
    }

    @Test func onlyCompleteVisibleTextFieldsAreEligibleAndChangesAreDetected() {
        #expect(field() != nil)
        #expect(field(value: nil) == nil)
        #expect(field(value: "elevenchars") == nil)
        #expect(field(value: "  cropped") == nil)
        #expect(field(role: "AXButton") == nil)
        #expect(field(subrole: "AXSecureTextField") == nil)
        #expect(field(enabled: false) == nil)
        #expect(field(x: 300) == nil)
        #expect(field(x: 5) != field())
        #expect(field(value: "A") != field(value: "B"))
    }
}
