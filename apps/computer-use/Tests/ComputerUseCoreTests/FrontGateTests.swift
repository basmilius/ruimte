import ComputerUseCore
import Testing

@MainActor
struct FrontGateTests {
    /// Lets every task that can run get as far as it can.
    private func settle() async {
        for _ in 0..<20 {
            await Task.yield()
        }
    }

    @Test func actionsBehindRunTogetherAndOneInFrontRunsAlone() async throws {
        let gate = FrontGate()
        var log: [String] = []
        var open: [String: CheckedContinuation<Void, Never>] = [:]
        func run(_ name: String, front: Bool) -> Task<Void, any Error> {
            Task {
                try await gate.hold(front: front) {
                    log.append("+\(name)")
                    await withCheckedContinuation { open[name] = $0 }
                    log.append("-\(name)")
                }
            }
        }
        let first = run("a", front: false)
        await settle()
        let second = run("b", front: false)
        await settle()
        let front = run("front", front: true)
        await settle()
        let late = run("c", front: false)
        await settle()
        #expect(log == ["+a", "+b"])
        open["a"]?.resume()
        await settle()
        #expect(log == ["+a", "+b", "-a"])
        open["b"]?.resume()
        await settle()
        #expect(log == ["+a", "+b", "-a", "-b", "+front"])
        open["front"]?.resume()
        await settle()
        open["c"]?.resume()
        for task in [first, second, front, late] {
            try await task.value
        }
        #expect(log == ["+a", "+b", "-a", "-b", "+front", "-front", "+c", "-c"])
    }

    @Test func aFailureAndACancelledWaitLeaveTheGateOpen() async throws {
        let gate = FrontGate()
        await #expect(throws: AgentError.self) {
            try await gate.hold(front: true) { throw AgentError.stopped }
        }
        var open: CheckedContinuation<Void, Never>?
        let holding = Task { try await gate.hold(front: true) { await withCheckedContinuation { open = $0 } } }
        await settle()
        var ran = false
        let waiting = Task { try await gate.hold(front: false) { ran = true } }
        await settle()
        waiting.cancel()
        open?.resume()
        try await holding.value
        await #expect(throws: CancellationError.self) { try await waiting.value }
        #expect(!ran)
        try await gate.hold(front: true) { ran = true }
        #expect(ran)
    }
}
