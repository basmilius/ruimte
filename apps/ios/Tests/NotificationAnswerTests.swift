import RuimtePulsar
import RuimteTransport
import SwiftUI
import UserNotifications
import XCTest

@testable import Ruimte

@MainActor final class NotificationAnswerTests: XCTestCase {
    private func turn(_ target: PushAlertContentTarget = .chat) -> PushAlertContent {
        PushAlertContent(kind: .turn, target: target, nodeId: "chat", title: "Tests", body: "Done", expiresAt: 100)
    }

    /// Double Tap on an Apple Watch runs the first action that is not destructive, of those that do not open the app.
    func testDoubleTapOnAnApprovalDenies() throws {
        let categories = Dictionary(uniqueKeysWithValues: NotificationActions.categories().map { ($0.identifier, $0) })
        let approval = try XCTUnwrap(categories[NotificationCategory.approval])
        XCTAssertEqual(approval.actions.map(\.identifier), ["ruimte.open", "ruimte.deny", "ruimte.allow"])
        let remember = try XCTUnwrap(categories[NotificationCategory.approvalRemember])
        XCTAssertEqual(
            remember.actions.map(\.identifier),
            ["ruimte.open", "ruimte.deny", "ruimte.allow", "ruimte.allow-always"])
        for category in [approval, remember] {
            let first = category.actions.first { $0.options.isDisjoint(with: [.destructive, .foreground]) }
            XCTAssertEqual(first?.identifier, "ruimte.deny")
        }
        let reply = try XCTUnwrap(categories[NotificationCategory.turn]?.actions)
        XCTAssertEqual(reply.map(\.identifier), [NotificationCategory.reply])
        XCTAssertTrue(reply.first is UNTextInputNotificationAction)
    }

    func testAPushSoundsAsTheEventItNamesElseAsItsKind() {
        func event(_ kind: PushAlertContentKind, _ named: PushAlertContentEvent? = nil, resetsAt: Int64? = nil)
            -> NotificationSounds.Event
        {
            NotificationSounds.event(
                PushAlertContent(
                    kind: kind, target: .chat, nodeId: "chat", title: "Tests", body: "Done", expiresAt: 100,
                    resetsAt: resetsAt, event: named))
        }
        XCTAssertEqual(event(.turn, .error), .error)
        XCTAssertEqual(event(.attention, .question), .question)
        XCTAssertEqual(event(.attention, .error), .error)
        XCTAssertEqual(event(.attention, .limit), .limit)
        XCTAssertEqual(event(.turn), .finished)
        XCTAssertEqual(event(.approval), .question)
        XCTAssertEqual(event(.attention), .alert)
        XCTAssertEqual(event(.attention, resetsAt: 200), .limit)
    }

    func testAResponseReadsAsWhatThePersonDid() {
        XCTAssertEqual(NotificationResponse(action: UNNotificationDefaultActionIdentifier, text: nil), .open)
        XCTAssertEqual(NotificationResponse(action: "ruimte.open", text: nil), .open)
        XCTAssertEqual(NotificationResponse(action: "ruimte.allow-always", text: nil), .decision(.allowAlways))
        XCTAssertEqual(NotificationResponse(action: "ruimte.reply", text: "  Go on "), .reply("Go on"))
        XCTAssertNil(NotificationResponse(action: "ruimte.reply", text: "  "))
        XCTAssertNil(NotificationResponse(action: UNNotificationDismissActionIdentifier, text: nil))
    }

    func testANotificationIsSeenOnlyOnceItsAnswerLanded() async {
        var events: [String] = []
        func deliver(_ send: @escaping @MainActor (NotificationAnswerAttempt) async throws -> Void) async {
            await NotificationAnswerDelivery(
                send: { attempt in
                    events.append("send")
                    try await send(attempt)
                },
                landed: { events.append("seen") }, failed: { events.append("\($0)") }
            ).run()
        }
        await deliver { _ in }
        await deliver { _ in throw MachineClientError.timeout("connect") }
        await deliver { attempt in
            attempt.sent = true
            throw MachineClientError.disconnected
        }
        await deliver { _ in throw PushCryptoError.replay }
        XCTAssertEqual(events, ["send", "seen", "send", "unsent", "send", "uncertain", "send"])
    }

    func testAFailureSaysWhyTheAnswerDidNotLand() {
        XCTAssertEqual(NotificationAnswerProblem(PushCryptoError.expired, sent: false), .expired)
        XCTAssertEqual(
            NotificationAnswerProblem(
                MachineClientError.server(code: "request-not-found", message: ""), sent: true), .answered)
        XCTAssertEqual(
            NotificationAnswerProblem(MachineClientError.server(code: "chat-busy", message: ""), sent: true), .unsent)
        let allow = NotificationResponse.decision(.allow)
        XCTAssertEqual(
            NotificationAnswerProblem.answered.message(for: allow, drafted: false),
            "This request was already answered.")
        XCTAssertEqual(
            NotificationAnswerProblem.expired.message(for: allow, drafted: false),
            "This request has expired. Open the chat to see where it stands.")
        XCTAssertEqual(
            NotificationAnswerProblem.unsent.message(for: .reply("Go on"), drafted: false),
            "Your reply was not sent: Go on")
    }

    func testTheNoticeOfAFailedAnswerOpensItsChat() throws {
        let route = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        let content = NotificationAnswerNotice.content(title: "Tests", message: "No", route: route, seenKey: "key")
        let opened = try XCTUnwrap(NotificationDestination(userInfo: content.userInfo))
        XCTAssertEqual([opened.machineID, opened.nodeID, opened.target], ["mac", "chat", "chat"])
        XCTAssertEqual(content.userInfo[NotificationKeys.seenKey] as? String, "key")
        XCTAssertNil(NotificationDestination(userInfo: [NotificationKeys.envelope: [String: String]()]))
    }

    func testAReplyCarriesTheSameIdEachTimeAndNeverGoesToATerminal() throws {
        let payload = try NotificationReply.payload(alert: turn(), pushID: "push", text: "Go on")
        XCTAssertEqual(
            payload,
            .object([
                "chatId": .string("chat"), "text": .string("Go on"), "requestId": .string("push-reply-push"),
            ]))
        XCTAssertThrowsError(try NotificationReply.payload(alert: turn(.terminal), pushID: "push", text: "ls"))
    }

    func testAReplyThatDidNotGoOutWaitsAboveTheDraftOfTheChat() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let open = ChatComposition(machineID: "mac", chatID: "chat", root: root)
        open.text = "Half a thought"
        let kept = await NotificationReply.keep("Go on", uncertain: true, in: open)
        XCTAssertTrue(kept)
        let saved = try XCTUnwrap(ChatDraftFiles(machineID: "mac", chatID: "chat", root: root).read())
        XCTAssertEqual(saved.text, "Go on\n\nHalf a thought")
        XCTAssertTrue(saved.deliveryUncertain)
    }
}

@MainActor final class MobileRequestCardTests: XCTestCase {
    private func height(_ view: some View, width: CGFloat, size: DynamicTypeSize = .large) -> CGFloat {
        UIHostingController(rootView: view.dynamicTypeSize(size)).sizeThatFits(
            in: CGSize(width: width, height: 10_000)
        ).height
    }

    func testALongCommandWrapsAndFoldsPastEightLines() {
        let short = height(MobileRequestCode(text: "ls"), width: 320)
        let wrapped = height(
            MobileRequestCode(text: "git push --force origin main && rm -rf build dist node_modules"), width: 320)
        XCTAssertGreaterThan(wrapped, short)
        let lines = { (count: Int) in Array(repeating: "echo", count: count).joined(separator: "\n") }
        let eight = height(MobileRequestCode(text: lines(8)), width: 320)
        XCTAssertGreaterThan(eight, wrapped)
        XCTAssertLessThan(height(MobileRequestCode(text: lines(40)), width: 320), eight + 60)
    }

    func testTheButtonsStackWhereTheyDoNotFit() {
        let actions = MobilePermissionActions(deny: {}, reply: {}, allow: {}, open: {})
        let row = height(actions, width: 400)
        XCTAssertGreaterThan(height(actions, width: 200), row * 2)
        XCTAssertGreaterThan(
            height(actions, width: 400, size: .accessibility3), height(actions, width: 400, size: .xxxLarge) * 2)
    }
}
