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

    /// The languages of this device that Voice speaks, which the picker shows first.
    static func suggestedLanguages(preferred: [String] = Locale.preferredLanguages, offered: [String] = languages)
        -> [String]
    {
        var suggested: [String] = []
        for identifier in preferred {
            if let code = Locale(identifier: identifier).language.languageCode?.identifier, offered.contains(code),
                !suggested.contains(code)
            {
                suggested.append(code)
            }
        }
        return suggested
    }

    /// Every other language, in the order of the names a person reads.
    static func otherLanguages(than suggested: [String], offered: [String] = languages) -> [String] {
        offered.filter { !suggested.contains($0) }
            .sorted { languageName($0).localizedStandardCompare(languageName($1)) == .orderedAscending }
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
        PageList {
            ForEach(runtime.machines, id: \.id) { machine in
                PageGroup(machine.name) {
                    VoiceMachineRows(voice: runtime.voice, session: runtime.session(for: machine))
                }
            }
            PageNote(
                text: String(
                    localized:
                        "Changes apply to your next conversation. Audio goes to OpenAI only during a conversation."))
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
        PageRow(
            title: String(localized: "OpenAI key"),
            subtitle: keyMissing
                ? String(localized: "Set it in Ruimte on this machine, under Settings, Voice.") : nil,
            wraps: keyMissing
        ) {
            EmptyView()
        } trailing: {
            Text(verbatim: keyState).foregroundStyle(keyMissing ? MobileStyle.statusNeedsYou : MobileStyle.muted)
        }
        .accessibilityElement(children: .combine)
        .task {
            if lease == nil { lease = MachineNavigationLease(session) }
        }
        .task(id: session.generation) {
            guard session.connected else { return }
            await voice.refreshKey(machineID: session.machine.id, client: session.rpc)
            await voice.refreshPreferences(machineID: session.machine.id, client: session.rpc)
        }
        if session.connected && voice.keepsPreferences(client: session.rpc) {
            let kept = voice.preferences(machineID: session.machine.id)
            SettingLink(
                title: String(localized: "Language"), value: VoicePreferences.languageName(kept.language)
            ) {
                VoiceLanguagePage(selection: choice(\.language))
            }
            .accessibilityIdentifier("settings.voice.language")
            SettingMenu(
                title: String(localized: "Voice"), options: VoicePreferences.voices, label: VoicePreferences.voiceName,
                selection: choice(\.voice)
            )
            .accessibilityIdentifier("settings.voice.voice")
            if kept.speechEagerness != nil {
                SettingMenu(
                    title: String(localized: "Reply speed"),
                    options: VoiceMachinePreferencesSpeechEagerness.allCases.map { Optional($0.rawValue) },
                    label: { value in
                        value.flatMap(VoiceMachinePreferencesSpeechEagerness.init(rawValue:))
                            .map(VoicePreferences.speechEagernessName) ?? value ?? ""
                    },
                    selection: choice(\.speechEagerness)
                )
                .accessibilityIdentifier("settings.voice.speechEagerness")
            }
        }
    }

    /// Whether the machine said it has no key, without which Voice does not work there.
    private var keyMissing: Bool {
        session.connected && session.rpc.answers(.voiceKeyStatus) && voice.keys[session.machine.id] == false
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

/// The language Voice speaks on a machine: this device's own first, then every other.
private struct VoiceLanguagePage: View {
    @Binding var selection: String
    @Environment(\.dismiss) private var dismiss
    private let suggested = VoicePreferences.suggestedLanguages()

    var body: some View {
        PageList {
            if !suggested.isEmpty {
                PageGroup(String(localized: "Suggested")) { rows(suggested) }
            }
            PageGroup(String(localized: "All languages")) { rows(VoicePreferences.otherLanguages(than: suggested)) }
        }
        .navigationTitle("Language")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func rows(_ languages: [String]) -> some View {
        ForEach(languages, id: \.self) { id in
            Button {
                selection = id
                dismiss()
            } label: {
                PageRow(title: VoicePreferences.languageName(id)) { PageCheck(checked: id == selection) }
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(id == selection ? .isSelected : [])
        }
    }
}
