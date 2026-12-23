import Foundation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink

/// Starts and stops Voice on a machine for the watch. It holds a link only for that moment, since the session outlives
/// it, and the audio never passes here.
@MainActor final class WatchVoiceRelay {
    /// Machines are asked one after another, so one out of reach may not use up the background time of the command.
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
        let sessions = runtime.machines.compactMap { machine in
            runtime.session(machineID: machine.id).map { (machineID: machine.id, session: $0) }
        }
        for (_, session) in sessions { session.retain() }
        defer { for (_, session) in sessions { session.release() } }
        var problem = WatchVoiceAnswer.Problem.noMachine
        for (machineID, session) in sessions.filter(\.session.connected) + sessions.filter({ !$0.session.connected }) {
            do {
                try await session.waitForConnection(timeout: Self.startTimeout)
                guard await Self.offers(session.rpc) else { continue }
                problem = .refused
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
                    session: WatchVoiceSession(machineID: machineID, sceneID: sceneID, sessionID: result.sessionId))
            } catch { continue }
        }
        return WatchVoiceAnswer(problem: problem)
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
