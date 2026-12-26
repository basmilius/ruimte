import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

final class TerminalCompatibilityTests: XCTestCase {
    /// SwiftTerm's own view resize soft-resets the terminal, which a program on the remote never asked for.
    @MainActor func testAContainerSizeChangeKeepsTheRemoteGridAndItsModes() {
        for fontSize in [10.0, 14, 17, 26] {
            let container = TerminalContainer(frame: CGRect(x: 0, y: 0, width: 402, height: 700))
            container.configure(fontSize: fontSize, theme: .dark)
            container.setDimensions(cols: 80, rows: 24)
            container.layoutIfNeeded()
            let terminal = container.terminal.getTerminal()
            container.terminal.feed(text: "\u{1b}[?1h\u{1b}[?25l\u{1b}[5;10r")
            for height in [700.0, 380, 874, 520] {
                container.frame.size.height = height
                container.layoutIfNeeded()
                container.terminal.layoutIfNeeded()
                XCTAssertEqual(terminal.cols, 80, "\(fontSize) pt at \(height)")
                XCTAssertEqual(terminal.rows, 24, "\(fontSize) pt at \(height)")
                XCTAssertTrue(terminal.applicationCursor, "\(fontSize) pt at \(height)")
                XCTAssertEqual(terminal.buffer.scrollTop, 4, "\(fontSize) pt at \(height)")
                XCTAssertEqual(terminal.buffer.scrollBottom, 9, "\(fontSize) pt at \(height)")
            }
            container.setDimensions(cols: 120, rows: 40)
            container.layoutIfNeeded()
            container.terminal.layoutIfNeeded()
            XCTAssertEqual(terminal.cols, 120, "\(fontSize) pt")
            XCTAssertEqual(terminal.rows, 40, "\(fontSize) pt")
            XCTAssertTrue(terminal.applicationCursor, "\(fontSize) pt")
        }
    }

    @MainActor func testModernAttachOnlyFollowsAndDeliversOneSnapshot() async throws {
        let screen: JSONValue = .object([
            "screen": .string("screen"), "cols": .number(173), "rows": .number(51), "exited": .bool(false),
        ])
        let machine = ScriptedMachine([.sessionAttach: { _ in screen }])
        let attachment = machine.acquireAttachment(.session, id: "terminal")
        var snapshots: [JSONValue] = []
        let result = try await TerminalSnapshot.load(attachment: attachment, sessionID: "terminal") {
            snapshots.append($0)
        }
        XCTAssertEqual(machine.requests, [.sessionAttach])
        XCTAssertEqual(
            machine.sent.first?.payload, .object(["sessionId": .string("terminal"), "follow": .bool(true)]))
        XCTAssertEqual(result, screen)
        XCTAssertEqual(snapshots, [screen])
    }
}
