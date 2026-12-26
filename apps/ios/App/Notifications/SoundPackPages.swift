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

/// What a kind of notification is like: its sound in the chosen pack, and a sample banner where notifications are
/// allowed. The banner is silent, since the sound already played.
@MainActor enum NotificationSample {
    static func show(title: String, event: NotificationSounds.Event) {
        SoundPreview.shared.play(pack: NotificationSounds.pack, event: event)
        let content = UNMutableNotificationContent()
        content.title = title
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
                PageGroup { noSound }
                PageGroup(String(localized: "Built in")) { builtIn }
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
        .modifier(PhoneSubtitle(text: project == nil ? String(localized: "Notifications and sounds") : nil))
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
            NotificationSounds.noSound, title: SoundPackNames.title(NotificationSounds.noSound), plays: false,
            icon: "volume-x")
    }

    private var newPack: some View {
        Button {
            let pack = NotificationSounds.CustomPack(
                id: "custom-" + UUID().uuidString.prefix(8).lowercased(), name: String(localized: "My pack"))
            packs.append(pack)
            NotificationSounds.customPacks = packs
            editing = pack
        } label: {
            PageRow(title: String(localized: "New pack"), muted: true) {
                PageGlyph(icon: "plus", color: MobileStyle.faint)
            }
        }
        .buttonStyle(.plain)
    }

    private func choice(
        _ pack: String?, title: String, subtitle: String? = nil, plays: Bool = true, icon: String? = nil,
        edit: (() -> Void)? = nil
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
                if let icon { PageGlyph(icon: icon, color: MobileStyle.faint) }
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if chosen == pack {
                        LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
                    }
                    if plays {
                        Button {
                            SoundPreview.shared.play(pack: pack ?? NotificationSounds.pack)
                        } label: {
                            LucideIcon(name: "play", size: 14).frame(width: 36, height: 36)
                                .background(MobileStyle.fill, in: .circle)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text("Play \(title)"))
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
            TextField(String(localized: "Name"), text: $pack.name)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(MobileStyle.fill, in: .rect(cornerRadius: 12))
                .padding(.horizontal, MobileSpacing.large)
                .padding(.top, MobileSpacing.small)
                .pageListLoose()
            PageGroup(String(localized: "Sounds")) {
                ForEach(NotificationSounds.Event.allCases, id: \.self) { event in
                    let muted = pack.muted.contains(event.rawValue)
                    let title = SoundPackNames.event(event)
                    Button {
                        importing = event
                        picking = true
                    } label: {
                        PageRow(title: title, subtitle: detail(event, muted: muted)) {
                            EmptyView()
                        } trailing: {
                            HStack(spacing: MobileSpacing.small) {
                                Button {
                                    SoundPreview.shared.play(pack: pack.id, event: event)
                                } label: {
                                    LucideIcon(name: "play", size: 14).frame(width: 36, height: 36)
                                        .background(MobileStyle.fill, in: .circle)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(Text("Play \(title)"))
                                Button {
                                    if muted {
                                        pack.muted.remove(event.rawValue)
                                    } else {
                                        pack.muted.insert(event.rawValue)
                                    }
                                    save()
                                } label: {
                                    LucideIcon(name: muted ? "volume-x" : "volume-2", size: 14).frame(
                                        width: 36, height: 36
                                    )
                                    .background(MobileStyle.fill, in: .circle)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(muted ? Text("Turn on \(title)") : Text("Turn off \(title)"))
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            PageNote(
                text: String(
                    localized:
                        "Tap a sound to choose a file. At most 1 MB and 5 seconds. Your packs stay on this iPhone, as they stay on each computer."
                ))
            if let problem {
                PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
            }
            Button {
                deleting = true
            } label: {
                PageRow(title: String(localized: "Delete pack"), destructive: true) {
                    PageGlyph(icon: "trash", color: MobileStyle.statusError)
                }
            }
            .buttonStyle(.plain)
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

    private func detail(_ event: NotificationSounds.Event, muted: Bool) -> String {
        if muted { return String(localized: "Off in this pack") }
        if let file = pack.files[event.rawValue] { return file }
        return String(localized: "No file, sounds as in \(SoundPackNames.title(pack.fallback))")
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
