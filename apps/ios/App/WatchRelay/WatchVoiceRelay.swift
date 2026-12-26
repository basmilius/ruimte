import Foundation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink

/// Starts and stops Voice on a machine for the watch. It holds a link only for that moment, since the session outlives
/// it, and the audio never passes here.
@MainActor final class WatchVoiceRelay {
    /// One limit for the links of all machines, so those out of reach do not use up the background time of the command.
    private static let startTimeout: Duration = .seconds(6)

    private unowned let runtime: AppRuntime

    init(runtime: AppRuntime) { self.runtime = runtime }

    /// Whether this machine can run Voice for a watch.
    static func offers(_ client: any MachineRequesting) async -> Bool {
        guard (client as? MachineFeatures)?.answers(.voiceKeyStatus) == true,
            let status = try? await client.request(.voiceKeyStatus).decoded(as: VoiceKeyStatus.self)
        else { return false }
        return status.present && status.outlivesLink == true
    }

    func answer(_ ask: WatchVoiceAsk) async -> WatchVoiceAnswer {
        await runtime.start()
        guard runtime.account != nil else { return WatchVoiceAnswer(problem: .signedOut) }
        let scene = "watch-voice-" + UUID().uuidString
        runtime.connections.setScene(scene, foreground: true)
        defer { runtime.connections.setScene(scene, foreground: false) }
        switch ask.voice {
        case .start: return await start(ask.sdp ?? "")
        case .stop: return await stop(ask.session)
        }
    }

    private func start(_ sdp: String) async -> WatchVoiceAnswer {
        let sessions = runtime.machines.compactMap { runtime.session(machineID: $0.id) }
        for session in sessions { session.retain() }
        defer { for session in sessions { session.release() } }
        return await withTaskGroup(of: SharedMachineSession?.self) { group in
            for session in sessions {
                group.addTask {
                    (try? await session.waitForConnection(timeout: Self.startTimeout)) == nil ? nil : session
                }
            }
            defer { group.cancelAll() }
            var problem = WatchVoiceAnswer.Problem.noMachine
            for await case let session? in group {
                guard await Self.offers(session.rpc) else { continue }
                problem = .refused
                if let answer = try? await Self.start(sdp, on: session) { return answer }
            }
            return WatchVoiceAnswer(problem: problem)
        }
    }

    private static func start(_ sdp: String, on session: SharedMachineSession) async throws -> WatchVoiceAnswer {
        let sceneID = UUID().uuidString
        let result = try await session.rpc.request(
            .voiceStart,
            payload: .object([
                "startId": .string(UUID().uuidString), "sceneId": .string(sceneID), "sdp": .string(sdp),
                "timeZone": .string(TimeZone.current.identifier), "outlivesLink": .bool(true),
            ])
        ).decoded(as: VoiceStartResult.self)
        return WatchVoiceAnswer(
            sdp: result.sdp,
            session: WatchVoiceSession(
                machineID: session.machine.id, sceneID: sceneID, sessionID: result.sessionId))
    }

    private func stop(_ running: WatchVoiceSession?) async -> WatchVoiceAnswer {
        guard let running, let session = runtime.session(machineID: running.machineID) else {
            return WatchVoiceAnswer(problem: .noMachine)
        }
        session.retain()
        defer { session.release() }
        do {
            try await session.waitForConnection(timeout: .seconds(12))
            _ = try await session.rpc.request(
                .voiceStop,
                payload: .object(["sceneId": .string(running.sceneID), "sessionId": .string(running.sessionID)]))
            return WatchVoiceAnswer()
        } catch { return WatchVoiceAnswer(problem: .refused) }
    }
}
