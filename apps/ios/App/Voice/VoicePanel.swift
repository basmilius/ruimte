import LucideSwift
import RuimtePulsar
import RuimteVoice
import SwiftUI
import UIKit

/// The Voice sheet of a scene, the same on an iPhone and an iPad.
struct VoicePanel: View {
    let runtime: AppRuntime
    let scene: VoiceScene

    var body: some View {
        VoiceSheet(
            voice: runtime.voice, scene: scene.id, place: scene.place(runtime.voice)?.target,
            namesMachine: runtime.voiceMachines.count > 1, seeking: scene.isSeeking,
            start: {
                guard let place = scene.place(runtime.voice) else { return }
                scene.start(runtime.voice, at: place)
            },
            close: { scene.showsPanel = false }
        )
        .modifier(VoiceSheetSurface())
        .onAppear { AppUsage.screen(.screenVoice) }
    }
}

/// The sheet's ground is the canvas and its rows the panel, as in a form, so a row stands out in light and dark alike.
struct VoiceSheetSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .foregroundStyle(MobileStyle.text)
            .background(MobileStyle.canvas.ignoresSafeArea())
            .presentationBackground(MobileStyle.canvas)
            .presentationDragIndicator(.visible)
            .presentationSizing(.form)
    }
}

/// The sheet's band. It measures 31 times a second, so it reads the levels itself and the timeline under it stands still.
private struct VoiceBand: View {
    let voice: VoiceCoordinator
    let running: Bool
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let listening = running && voice.phase == .active
        let bands = voice.bands
        VoiceWaveform(
            listening: listening, live: bands, inputSpeaks: VoiceWaveformBands.inputSpeaks(bands.input),
            outputSpeaks: VoiceWaveformBands.outputSpeaks(bands.output), muted: running && voice.muted,
            labeled: !running
        )
        // A conversation goes on behind a locked screen, where nobody sees the band.
        .task(id: listening && scenePhase != .background) {
            guard listening, scenePhase != .background else { return }
            while !Task.isCancelled {
                voice.measureBands()
                try? await Task.sleep(for: .milliseconds(32))
            }
        }
    }
}

/// What the sheet shows: Voice's band, the timeline of the conversation, and Start or Mute and Stop. While no session
/// runs it explains Voice.
struct VoiceSheet: View {
    let voice: VoiceCoordinator
    let scene: String
    /// Where Start Voice goes; nil while no machine offers Voice.
    let place: VoiceTarget?
    /// Whether more than one machine offers Voice, so the sheet says which one a start goes to.
    var namesMachine = false
    /// Whether a machine that offers Voice may still answer.
    var seeking = false
    let start: () -> Void
    let close: () -> Void

    private var running: Bool { voice.isOwner(scene) }
    private var elsewhere: Bool { voice.runsElsewhere(than: scene) }

    var body: some View {
        let items = elsewhere ? [] : voice.timeline(in: scene)
        NavigationStack {
            content(items)
                .navigationTitle("Voice")
                .navigationSubtitle(running ? VoiceText.route(voice.route, machine: voice.target?.machineName) : "")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        CloseButton(action: close).accessibilityIdentifier("voice.panel.close")
                    }
                }
        }
    }

    private func content(_ items: [VoiceTimelineItem]) -> some View {
        VStack(spacing: 0) {
            VoiceBand(voice: voice, running: running).padding(.horizontal, 20).padding(.top, 12)
            if running {
                status.padding(.top, 20)
            }
            Group {
                if !items.isEmpty {
                    VoiceTimelineList(items: items, voice: voice, problem: voice.problem(in: scene))
                } else {
                    middle.padding(.horizontal, 32).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(maxHeight: .infinity)
            footer.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 12)
        }
    }

    /// Under the band: what Voice does now, the project it works in and how long the conversation runs.
    private var status: some View {
        HStack(spacing: 0) {
            Text(voice.muted ? String(localized: "Muted") : VoiceText.phase(voice.phase))
            if let project = voice.target?.projectName, !project.isEmpty {
                Text(verbatim: " · \(project)").lineLimit(1)
            }
            if let startedAt = voice.startedAt {
                Text(verbatim: " · ")
                Text(timerInterval: startedAt...Date.distantFuture, countsDown: false).monospacedDigit().fixedSize()
            }
        }
        .font(.callout)
        .foregroundStyle(voice.muted ? MobileStyle.statusError : MobileStyle.muted)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var middle: some View {
        if elsewhere {
            VoiceHero(
                title: String(localized: "Voice runs in another window"),
                message: String(localized: "Stop it there to talk to Voice here."))
        } else if running {
            switch voice.phase {
            case .active:
                VoiceHero(title: String(localized: "Voice is listening"), message: VoiceText.explanation)
            default:
                VStack(spacing: 12) {
                    Spinner(size: 20)
                    Text(VoiceText.phase(voice.phase)).font(.callout).foregroundStyle(MobileStyle.muted)
                }
            }
        } else if let problem = voice.problem(in: scene) {
            VoiceHero(
                title: problem == .microphoneDenied
                    ? String(localized: "Ruimte may not use the microphone") : String(localized: "Voice stopped"),
                message: VoiceText.problem(problem)
            ) {
                if problem == .microphoneDenied {
                    Button("Open Settings") { VoiceText.openSettings() }.font(.callout.weight(.semibold))
                }
            }
        } else if place == nil, seeking {
            VStack(spacing: 12) {
                Spinner(size: 20)
                Text("Connecting to your machines").font(.callout).foregroundStyle(MobileStyle.muted)
            }
        } else if place == nil {
            VoiceHero(
                title: String(localized: "No machine offers Voice"),
                message: String(localized: "A machine offers Voice once it has an OpenAI key."))
        } else {
            VoiceHero(title: String(localized: "Talk to your workspace"), message: VoiceText.explanation)
        }
    }

    @ViewBuilder private var footer: some View {
        if running {
            GlassEffectContainer(spacing: 16) {
                HStack(spacing: 16) {
                    muteButton
                    stopButton
                }
                .buttonStyle(PageGlassButtonStyle())
            }
        } else if !elsewhere, let place {
            VStack(spacing: 12) {
                Button(action: start) {
                    Label(String(localized: "Start Voice"), lucideIcon: "mic")
                }
                .buttonStyle(.mobileCapsuleLarge)
                .accessibilityIdentifier("voice.panel.start")
                if namesMachine, let machine = place.machineName, !machine.isEmpty {
                    Text("Voice starts on \(machine)")
                        .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.middle)
                }
            }
        }
    }

    private var muteButton: some View {
        let muted = voice.muted
        return Button {
            voice.setMuted(!muted, scene: scene)
        } label: {
            Label(
                muted ? String(localized: "Unmute") : String(localized: "Mute"), lucideIcon: muted ? "mic" : "mic-off")
        }
        .disabled(voice.phase == .stopping)
        .accessibilityIdentifier("voice.panel.mute")
    }

    private var stopButton: some View {
        Button(role: .destructive) {
            voice.stop(scene: scene)
        } label: {
            Label {
                Text("Stop Voice")
            } icon: {
                LucideSwift.LucideIcon(.square, size: 16)
            }
        }
        .disabled(voice.phase == .stopping)
        .accessibilityIdentifier("voice.panel.stop")
    }
}

/// A title and a sentence in the middle of the sheet, for every state without a timeline.
private struct VoiceHero<Actions: View>: View {
    let title: String
    let message: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 10) {
            Text(title).font(.title2.weight(.semibold))
            Text(message).font(.body).foregroundStyle(MobileStyle.muted)
            actions.padding(.top, 6)
        }
        .multilineTextAlignment(.center)
    }
}

extension VoiceHero where Actions == EmptyView {
    init(title: String, message: String) {
        self.init(title: title, message: message) { EmptyView() }
    }
}

/// Voice's own color: its half of the band, its name in the timeline and an action that runs.
enum VoiceStyle {
    static let voice = MobileStyle.statusRunning
}

/// The sentences Voice shows in more than one place.
@MainActor enum VoiceText {
    static let explanation = String(
        localized:
            "Ask what runs in your projects and chats, have a chat pick up a task, start a new chat or move to another project."
    )

    static func phase(_ phase: VoiceCoordinator.Phase) -> String {
        switch phase {
        case .idle: String(localized: "Voice is off")
        case .connecting: String(localized: "Connecting to Voice")
        case .active: String(localized: "Listening")
        case .stopping: String(localized: "Stopping Voice")
        }
    }

    /// Where the reply plays and where the audio goes.
    static func route(_ route: String?, machine: String?) -> String {
        let machine = machine.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "your machine")
        guard let route, !route.isEmpty else { return String(localized: "Audio goes to OpenAI via \(machine)") }
        return String(localized: "\(route) · audio goes to OpenAI via \(machine)")
    }

    static func problem(_ problem: VoiceCoordinator.Problem) -> String {
        switch problem {
        case .microphoneDenied:
            String(localized: "Ruimte may not use the microphone. Turn it on in Settings to talk to Voice.")
        case .message(let message): message
        }
    }

    static func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}
