import Foundation
import Synchronization
import Testing

@testable import RuimteTransport

/// How deep the stack is each time a listener hears `expected`. Other suites run beside this one and reach the
/// same listeners, so it passes over what they send.
private final class StackDepths<Value: Equatable & Sendable>: Sendable {
    private let expected: Value
    private let depths = Mutex<[Int]>([])

    init(of expected: Value) {
        self.expected = expected
    }

    var all: [Int] { depths.withLock { $0 } }

    func hear(_ value: Value) {
        guard value == expected else { return }
        let depth = Thread.callStackReturnAddresses.count
        depths.withLock { $0.append(depth) }
    }
}

/// A listener that grows a frame with every call ends the app in a stack overflow after hours of use.
struct ListenerTests {
    private static let calls = 20

    @Test func theMeterIsAsDeepAfterManyMeasurementsAsAtTheFirst() {
        let measure = LinkMeasure.answered(path: .lan, milliseconds: 987_654)
        let depths = StackDepths(of: measure)
        LinkMeasures.setMeter { depths.hear($0) }
        defer { LinkMeasures.setMeter { _ in } }
        for _ in 0..<Self.calls { LinkMeasures.record(measure) }

        #expect(depths.all.count == Self.calls)
        #expect(Set(depths.all).count == 1)
    }

    @Test func theReporterIsAsDeepAfterManyProblemsAsAtTheFirst() {
        let problem = LinkProblem.timeout(request: "listener-depth")
        let depths = StackDepths(of: problem)
        LinkProblems.setReporter { depths.hear($0) }
        defer { LinkProblems.setReporter { _ in } }
        for _ in 0..<Self.calls { LinkProblems.report(problem) }

        #expect(depths.all.count == Self.calls)
        #expect(Set(depths.all).count == 1)
    }

    @Test func theTrailIsAsDeepAfterManyMomentsAsAtTheFirst() {
        // Only a direct link on the phone itself sends this one, so no other suite does.
        let depths = StackDepths(of: LinkMoment.closingPeer)
        LinkProblems.setTrail { depths.hear($0) }
        defer { LinkProblems.setTrail { _ in } }
        for _ in 0..<Self.calls { LinkProblems.note(.closingPeer) }

        #expect(depths.all.count == Self.calls)
        #expect(Set(depths.all).count == 1)
    }
}
