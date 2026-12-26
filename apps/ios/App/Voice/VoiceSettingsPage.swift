import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// How Voice talks on a machine, which keeps it for every client that starts Voice there. The languages and voices are
/// the ones the machine takes, read from the generated schema, so the picker never offers what the machine refuses.
struct VoicePreferences: Equatable {
    static let defaultVoice = WireVocabulary.voiceDefaultVoice
    static let defaultSpeechEagerness = WireVocabulary.voiceDefaultSpeechEagerness

    var language: String
    var voice: String
    /// How soon Voice replies when a person pauses; nil on an older machine, which keeps none.
    var speechEagerness: String?
    // No switch for asking before a deletion: Voice on a machine deletes nothing yet. When it does, the choice rides on
    // `voice.start` and the machine's policy holds it, not this phone.

    static var languages: [String] { VoiceMachinePreferencesLanguage.allCases.map(\.rawValue) }
    static var voices: [String] { VoiceMachinePreferencesVoice.allCases.map(\.rawValue) }

    /// The first language of the device Voice speaks, else English: what a machine that stores none starts with.
    static func defaultLanguage(preferred: [String] = Locale.preferredLanguages, offered: [String] = languages)
        -> String
    {
        for identifier in preferred {
            if let code = Locale(identifier: identifier).language.languageCode?.identifier, offered.contains(code) {
                return code
            }
        }
        return WireVocabulary.voiceDefaultLanguage
    }

    /// A language in its own words, as the desktop's picker shows it.
    static func languageName(_ id: String) -> String {
        let own = Locale(identifier: id)
        return own.localizedString(forLanguageCode: id).map { $0.capitalized(with: own) } ?? id
    }

    static func voiceName(_ id: String) -> String { id.capitalized }

    static func speechEagernessName(_ eagerness: VoiceMachinePreferencesSpeechEagerness) -> String {
        switch eagerness {
        case .low: String(localized: "Patient")
        case .medium: String(localized: "Balanced")
        case .high: String(localized: "Quick")
        }
    }
}

/// Voice in Settings, per machine: whether it holds the OpenAI key, which a person sets on the machine itself, and the
/// language, voice and reply speed of Voice there, which the machine keeps.
struct VoiceSettingsPage: View {
    let runtime: AppRuntime

    var body: some View {
        MobileForm {
            ForEach(runtime.machines, id: \.id) { machine in
                Section {
                    VoiceMachineRows(voice: runtime.voice, session: runtime.session(for: machine))
                } header: {
                    MobileSectionTitle(machine.name)
                } footer: {
                    if machine.id == runtime.machines.last?.id {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(
                                "Changes apply when you start the next conversation. Only an active conversation sends microphone audio to OpenAI."
                            )
                            Text("The key stays on the machine. Set it in Ruimte there, under Settings, Voice.")
                        }
                    }
                }
            }
        }
        .navigationTitle("Voice")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// One machine's key, language, voice and reply speed, read again whenever its link comes back.
private struct VoiceMachineRows: View {
    let voice: VoiceCoordinator
    let session: SharedMachineSession
    @State private var lease: MachineNavigationLease?

    var body: some View {
        LabeledContent("OpenAI key", value: keyState)
            .task {
                if lease == nil { lease = MachineNavigationLease(session) }
            }
            .task(id: session.generation) {
                guard session.connected else { return }
                await voice.refreshKey(machineID: session.machine.id, client: session.rpc)
                await voice.refreshPreferences(machineID: session.machine.id, client: session.rpc)
            }
        if session.connected && voice.keepsPreferences(client: session.rpc) {
            Picker("Language", selection: choice(\.language)) {
                ForEach(VoicePreferences.languages, id: \.self) { id in
                    Text(VoicePreferences.languageName(id)).tag(id)
                }
            }
            .pickerStyle(.navigationLink)
            .accessibilityIdentifier("settings.voice.language")
            Picker("Voice", selection: choice(\.voice)) {
                ForEach(VoicePreferences.voices, id: \.self) { id in
                    Text(VoicePreferences.voiceName(id)).tag(id)
                }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("settings.voice.voice")
            if voice.preferences(machineID: session.machine.id).speechEagerness != nil {
                Picker("Reply speed", selection: choice(\.speechEagerness)) {
                    ForEach(VoiceMachinePreferencesSpeechEagerness.allCases, id: \.self) { eagerness in
                        Text(VoicePreferences.speechEagernessName(eagerness)).tag(Optional(eagerness.rawValue))
                    }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("settings.voice.speechEagerness")
            }
        }
    }

    /// One field of what the machine keeps; a pick stores all, so a machine that stored none keeps what it showed.
    private func choice<Value>(_ field: WritableKeyPath<VoicePreferences, Value>) -> Binding<Value> {
        let machineID = session.machine.id
        return Binding(
            get: { voice.preferences(machineID: machineID)[keyPath: field] },
            set: { value in
                var chosen = voice.preferences(machineID: machineID)
                chosen[keyPath: field] = value
                Task { await voice.setPreferences(chosen, machineID: machineID, client: session.rpc) }
            })
    }

    private var keyState: String {
        guard session.connected else { return String(localized: "Not connected") }
        guard session.rpc.answers(.voiceKeyStatus) else { return String(localized: "Voice is off") }
        switch voice.keys[session.machine.id] {
        case true?: return String(localized: "Set")
        case false?: return String(localized: "Not set")
        case nil:
            return voice.uncheckedKeys.contains(session.machine.id)
                ? String(localized: "Could not check") : String(localized: "Checking")
        }
    }
}
