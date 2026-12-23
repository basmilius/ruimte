#if DEBUG
    import RuimtePulsar
    import RuimteTransport
    import RuimteWatchLink
    import UIKit

    /// Starts and stops Voice on a machine for the trial on the watch. It holds a link only for that moment, since the
    /// session outlives it, and the audio never passes here.
    @MainActor final class VoiceProbeRelay {
        private unowned let runtime: AppRuntime

        init(runtime: AppRuntime) { self.runtime = runtime }

        func answer(_ ask: VoiceProbeAsk) async -> VoiceProbeAnswer {
            await runtime.start()
            guard runtime.account != nil else { return VoiceProbeAnswer(problem: "Signed out on the iPhone") }
            let scene = "watch-voice-" + UUID().uuidString
            runtime.connections.setScene(scene, foreground: true)
            defer { runtime.connections.setScene(scene, foreground: false) }
            switch ask.voiceProbe {
            case .start: return await start(ask.sdp ?? "")
            case .stop: return await stop(ask.session)
            }
        }

        private var note: String {
            switch UIApplication.shared.applicationState {
            case .active: "iPhone active"
            case .inactive: "iPhone inactive"
            case .background: "iPhone in the background"
            @unknown default: "iPhone unknown"
            }
        }

        private func start(_ sdp: String) async -> VoiceProbeAnswer {
            let sessions = runtime.machines.compactMap { machine in
                runtime.session(machineID: machine.id).map { (machineID: machine.id, session: $0) }
            }
            for (_, session) in sessions { session.retain() }
            defer { for (_, session) in sessions { session.release() } }
            var problem = "No machine that keeps Voice going answered"
            for (machineID, session) in sessions.filter(\.session.connected)
                + sessions.filter({ !$0.session.connected })
            {
                do {
                    try await session.waitForConnection(timeout: .seconds(4))
                    guard session.rpc.answers(.voiceKeyStatus) else { continue }
                    let status = try await session.rpc.request(.voiceKeyStatus).decoded(as: VoiceKeyStatus.self)
                    guard status.present, status.outlivesLink == true else { continue }
                    let sceneID = UUID().uuidString
                    let result = try await session.rpc.request(
                        .voiceStart,
                        payload: .object([
                            "startId": .string(UUID().uuidString), "sceneId": .string(sceneID), "sdp": .string(sdp),
                            "timeZone": .string(TimeZone.current.identifier), "outlivesLink": .bool(true),
                        ])
                    ).decoded(as: VoiceStartResult.self)
                    return VoiceProbeAnswer(
                        sdp: result.sdp,
                        session: VoiceProbeSession(
                            machineID: machineID, sceneID: sceneID, sessionID: result.sessionId), note: note)
                } catch { problem = "\(error)" }
            }
            return VoiceProbeAnswer(problem: problem, note: note)
        }

        private func stop(_ running: VoiceProbeSession?) async -> VoiceProbeAnswer {
            guard let running, let session = runtime.session(machineID: running.machineID) else {
                return VoiceProbeAnswer(problem: "Nothing to stop", note: note)
            }
            session.retain()
            defer { session.release() }
            do {
                try await session.waitForConnection(timeout: .seconds(12))
                _ = try await session.rpc.request(
                    .voiceStop,
                    payload: .object([
                        "sceneId": .string(running.sceneID), "sessionId": .string(running.sessionID),
                    ]))
                return VoiceProbeAnswer(note: note)
            } catch { return VoiceProbeAnswer(problem: "\(error)", note: note) }
        }
    }
#endif
