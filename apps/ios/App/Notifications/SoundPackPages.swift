import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

/// Plays a pack's sound once, for the play buttons beside a pack.
@MainActor final class SoundPreview {
    static let shared = SoundPreview()
    private var player: AVAudioPlayer?

    func play(pack: String, event: NotificationSounds.Event = .question) {
        guard let name = NotificationSounds.fileName(pack: pack, event: event) else { return }
        play(file: name)
    }

    func play(file name: String) {
        let url =
            Bundle.main.url(forResource: name, withExtension: nil)
            ?? NotificationSounds.soundsFolder?.appending(path: name)
        guard let url else { return }
        player = try? AVAudioPlayer(contentsOf: url)
        player?.play()
    }
}

/// A sample of what this phone gets: the sound of the chosen pack, and a banner where notifications are allowed. The
/// banner is silent, since the sound already played.
@MainActor enum NotificationSample {
    static func show() {
        SoundPreview.shared.play(pack: NotificationSounds.pack)
        let content = UNMutableNotificationContent()
        content.title = String(localized: "Test notification")
        content.body = String(localized: "A sample notification.")
        let request = UNNotificationRequest(identifier: "ruimte.sample", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request)
    }
}

enum SoundPackNames {
    static func title(_ pack: String) -> String {
        if pack == NotificationSounds.noSound { return String(localized: "No sound") }
        if let custom = NotificationSounds.customPacks.first(where: { $0.id == pack }) { return custom.name }
        return pack.split(separator: "-").map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
    }

    static func event(_ event: NotificationSounds.Event) -> String {
        switch event {
        case .question: String(localized: "Questions and approvals")
        case .alert: String(localized: "Alerts from agents")
        case .limit: String(localized: "Usage limits")
        case .error: String(localized: "Errors")
        case .finished: String(localized: "Finished turns")
        }
    }
}

/// How notifications sound: no sound, a built-in pack or one of a person's own, each with a play button. For a
/// project, the first choice is to sound as this phone does.
struct SoundPackPage: View {
    /// The project whose own pack this picks; nil picks this phone's.
    var project: (machineID: String, projectID: String)?
    @State private var chosen: String?
    @State private var packs = NotificationSounds.customPacks
    @State private var editing: NotificationSounds.CustomPack?

    var body: some View {
        PageList {
            if project != nil {
                // A project's pack is one list under one heading, as the design has it: as this phone, then each pack.
                PageGroup(String(localized: "Sound pack of this project")) {
                    choice(
                        nil,
                        title: String(localized: "As in Settings (\(SoundPackNames.title(NotificationSounds.pack)))"))
                    builtIn
                    noSound
                }
            } else {
                PageGroup(String(localized: "Built in")) {
                    builtIn
                    noSound
                }
            }
            PageGroup(String(localized: "Your packs")) {
                ForEach(packs) { pack in
                    choice(
                        pack.id, title: pack.name,
                        subtitle: String(localized: "\(pack.files.count) sounds of your own"),
                        edit: { editing = pack }
                    )
                    .contextMenu {
                        Button(String(localized: "Edit"), lucideIcon: "square-pen") { editing = pack }
                    }
                }
                newPack
            }
            if project != nil {
                PageNote(
                    text: String(localized: "So you hear which project calls. Kept on this iPhone, not in the project.")
                )
            }
        }
        .navigationTitle(String(localized: "Sound pack"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $editing) { pack in
            CustomSoundPackPage(pack: pack) { packs = NotificationSounds.customPacks }
        }
        .onAppear {
            packs = NotificationSounds.customPacks
            chosen =
                project.map { NotificationSounds.pack(machineID: $0.machineID, projectID: $0.projectID) }
                ?? NotificationSounds.pack
        }
    }

    private var builtIn: some View {
        ForEach(
            NotificationSoundTable.packs.sorted(by: { SoundPackNames.title($0) < SoundPackNames.title($1) }), id: \.self
        ) { pack in
            choice(pack, title: SoundPackNames.title(pack))
        }
    }

    private var noSound: some View {
        choice(
            NotificationSounds.noSound, title: SoundPackNames.title(NotificationSounds.noSound), plays: false)
    }

    private var newPack: some View {
        Button {
            let pack = NotificationSounds.CustomPack(
                id: "custom-" + UUID().uuidString.prefix(8).lowercased(), name: String(localized: "My pack"))
            packs.append(pack)
            NotificationSounds.customPacks = packs
            editing = pack
        } label: {
            PageRow(title: String(localized: "New pack")) {
                PageGlyph(icon: "plus")
            }
        }
        .buttonStyle(.plain)
    }

    private func choice(
        _ pack: String?, title: String, subtitle: String? = nil, plays: Bool = true, edit: (() -> Void)? = nil
    ) -> some View {
        Button {
            chosen = pack
            if let project {
                NotificationSounds.setPack(pack, machineID: project.machineID, projectID: project.projectID)
            } else if let pack {
                NotificationSounds.pack = pack
            }
        } label: {
            PageRow(title: title, subtitle: subtitle) {
                PageCheck(checked: chosen == pack)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if plays {
                        SoundPlayButton(title: title) {
                            SoundPreview.shared.play(pack: pack ?? NotificationSounds.pack)
                        }
                    }
                    if let edit {
                        Button(action: edit) {
                            PageChevron().frame(width: 28, height: 36).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text("Edit \(title)"))
                    }
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen == pack ? .isSelected : [])
    }
}

/// A pack of one's own: a file per event, played and muted one at a time. Without a file an event sounds as the pack
/// it falls back to. The files stay on this phone.
struct CustomSoundPackPage: View {
    @State var pack: NotificationSounds.CustomPack
    let changed: () -> Void
    /// The event a picked file is for. It outlives the picker, which closes before it hands over the file.
    @State private var importing: NotificationSounds.Event?
    @State private var picking = false
    @State private var problem: String?
    @State private var deleting = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        PageList {
            PageGap()
            TextField(String(localized: "Name"), text: $pack.name).font(.callout).pageField()
            PageGroup(String(localized: "Sounds")) {
                ForEach(NotificationSounds.Event.allCases, id: \.self) { row($0) }
            }
            PageNote(
                text: String(localized: "A file can be up to 1 MB and 5 seconds. Your packs stay on this iPhone."))
            if let problem { PageNote(text: problem, color: MobileStyle.statusError) }
            PageGap(height: 10)
            Button {
                deleting = true
            } label: {
                PageRow(title: String(localized: "Delete pack"), destructive: true) {
                    PageGlyph(icon: "trash", color: MobileStyle.statusError)
                }
            }
            .buttonStyle(.plain)
            .pageListLoose()
        }
        .navigationTitle(pack.name)
        .navigationSubtitle(String(localized: "Sound pack"))
        .navigationBarTitleDisplayMode(.inline)
        .alert("Delete \(pack.name)?", isPresented: $deleting) {
            Button("Delete", role: .destructive) {
                NotificationSounds.delete(pack)
                changed()
                dismiss()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This cannot be undone.")
        }
        .onChange(of: pack.name) { _, _ in save() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.audio]) { result in
            guard let event = importing else { return }
            switch result {
            case .success(let url): take(url, for: event)
            case .failure(let error): problem = error.localizedDescription
            }
        }
    }

    /// The play button lies over the row, since a menu takes every tap on its label.
    private func row(_ event: NotificationSounds.Event) -> some View {
        let title = SoundPackNames.event(event)
        let current = sound(event)
        return PageRow(title: title, subtitle: label(current)) {
            EmptyView()
        } trailing: {
            HStack(spacing: MobileSpacing.medium) {
                if current != .silent { Color.clear.frame(width: 36, height: 36) }
                LucideIcon(name: "chevrons-up-down", size: 14).foregroundStyle(MobileStyle.faint)
            }
        }
        .rowMenu(title: title, value: label(current)) {
            Button(String(localized: "Choose file"), lucideIcon: "folder-open") {
                importing = event
                picking = true
            }
            Picker(title, selection: Binding(get: { current }, set: { choose($0, for: event) })) {
                if pack.files[event.rawValue] != nil { Text(verbatim: label(.file)).tag(EventSound.file) }
                Text(verbatim: label(.fallback)).tag(EventSound.fallback)
                Text(verbatim: label(.silent)).tag(EventSound.silent)
            }
            .pickerStyle(.inline)
            .labelsHidden()
        }
        .overlay(alignment: .trailing) {
            if current != .silent {
                SoundPlayButton(title: title) { SoundPreview.shared.play(pack: pack.id, event: event) }
                    .padding(.trailing, PageMetrics.margin + 14 + MobileSpacing.medium)
            }
        }
    }

    /// What an event of the pack sounds as.
    private enum EventSound { case file, fallback, silent }

    private func sound(_ event: NotificationSounds.Event) -> EventSound {
        if pack.muted.contains(event.rawValue) { return .silent }
        return pack.files[event.rawValue] == nil ? .fallback : .file
    }

    private func label(_ sound: EventSound) -> String {
        switch sound {
        case .file: String(localized: "Your own sound")
        case .fallback:
            String(
                localized: "As \(SoundPackNames.title(pack.fallback))",
                comment: "An event sounds as in the sound pack named here")
        case .silent: SoundPackNames.title(NotificationSounds.noSound)
        }
    }

    /// No sound keeps the file, so it can come back; sounding as the other pack lets it go.
    private func choose(_ sound: EventSound, for event: NotificationSounds.Event) {
        if sound == .silent {
            pack.muted.insert(event.rawValue)
        } else {
            pack.muted.remove(event.rawValue)
        }
        if sound == .fallback, let file = pack.files.removeValue(forKey: event.rawValue),
            let folder = NotificationSounds.soundsFolder
        {
            try? FileManager.default.removeItem(at: folder.appending(path: file))
        }
        save()
    }

    /// Copies a picked file into the group's sounds, under a name of this pack and event, once it is short enough
    /// for a notification to play.
    private func take(_ url: URL, for event: NotificationSounds.Event) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let data = try Data(contentsOf: url)
            let duration = try AVAudioPlayer(data: data).duration
            guard data.count <= 1_000_000, duration <= 5 else {
                problem = String(localized: "That file is longer than 5 seconds or larger than 1 MB.")
                return
            }
            guard let folder = NotificationSounds.soundsFolder else { return }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let name = "\(pack.id)-\(event.rawValue).\(url.pathExtension.lowercased())"
            if let old = pack.files[event.rawValue] {
                try? FileManager.default.removeItem(at: folder.appending(path: old))
            }
            try data.write(to: folder.appending(path: name), options: .atomic)
            pack.files[event.rawValue] = name
            pack.muted.remove(event.rawValue)
            problem = nil
            save()
        } catch {
            problem = error.localizedDescription
        }
    }

    private func save() {
        var packs = NotificationSounds.customPacks
        if let index = packs.firstIndex(where: { $0.id == pack.id }) { packs[index] = pack } else { packs.append(pack) }
        NotificationSounds.customPacks = packs
        changed()
    }
}

extension NotificationSounds.CustomPack: Hashable {
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}
