import PhotosUI
import QuickLook
import RuimtePulsar
import RuimteShared
import SwiftUI
import UniformTypeIdentifiers

struct ChatComposerView: View {
    @Bindable var model: ChatModel
    @Bindable var sheets: ChatComposerSheets
    @Binding var focused: Bool
    let availableHeight: CGFloat
    var placeholder = String(localized: "Message the agent…")
    /// Nil leaves it to the machine's setting whether the message joins a running turn.
    let send: (ChatDelivery?) -> Void
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.movedOn) private var movedOn
    @State private var photos: [PhotosPickerItem] = []
    @State private var preview: URL?
    @State private var pastedText: String?
    @AccessibilityFocusState private var editorAccessible: Bool

    private struct LandingMoment: Equatable {
        let composition: ObjectIdentifier
        let held: Bool
        let files: Int
    }

    private var maximumHeight: CGFloat { max(44, min(200, availableHeight * 0.3)) }

    /// The field writes here once it has the cursor. Where the app gave it that, `focused` says so already.
    private var touched: Binding<Bool> {
        Binding(
            get: { focused },
            set: { value in
                if value, !focused { movedOn() }
                focused = value
            })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !model.composition.quote.isEmpty { quoteStrip.padding(.top, 10) }
            if !model.attachments.isEmpty || !model.composition.imports.isEmpty {
                contextStrip.padding(.top, 10)
            }
            HStack(alignment: .bottom, spacing: 6) {
                editor(maximumHeight: maximumHeight, focus: touched)
                    .padding(.vertical, 15)
                    .accessibilityFocused($editorAccessible)
                if model.offersContinue {
                    continueButton.padding(.vertical, 6)
                } else {
                    sendButton.padding(.vertical, 6)
                }
            }
            .padding(.leading, 20).padding(.trailing, 6)
        }
        .background {
            // Keep the focus gesture behind controls and UIKit's text selection gestures.
            Color.clear
                .contentShape(RoundedRectangle(cornerRadius: 26))
                .onTapGesture { touched.wrappedValue = true }
                .allowsHitTesting(!model.queueBusy)
                .accessibilityHidden(true)
        }
        .onChange(of: focused) { _, value in if value { editorAccessible = true } }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { Task { await leaveScreen() } }
        }
        .onDisappear { Task { await model.composition.flush() } }
        // Again once the draft may have room, or holds no message of its own anymore.
        .task(
            id: LandingMoment(
                composition: ObjectIdentifier(model.composition), held: model.composition.isHeld || model.sending,
                files: model.attachments.count)
        ) {
            ChatDraftInbox.register(model.composition, machineID: model.machineID, chatID: model.chatID)
            DraftSync.of(model.machineID)?.show(model.composition)
            guard !model.sending else { return }
            await ShareLanding.shared.land(
                in: model.composition, machineID: model.machineID, chatID: model.chatID)
        }
        .onDrop(of: [UTType.fileURL.identifier, UTType.image.identifier], isTargeted: nil) { providers in
            guard model.canAttach, !model.queueBusy else { return false }
            importProviders(providers)
            return true
        }
        .fileImporter(isPresented: $sheets.files, allowedContentTypes: [.item], allowsMultipleSelection: true) {
            result in
            switch result {
            case .success(let urls):
                movedOn()
                importFiles(urls)
            case .failure(let error): model.composition.problem = error.localizedDescription
            }
        }
        .photosPicker(
            isPresented: $sheets.photos, selection: $photos, maxSelectionCount: MessageLimits.files,
            matching: .images
        )
        .onChange(of: photos) { _, selected in
            guard !selected.isEmpty else { return }
            movedOn()
            photos = []
            let jobs = selected.enumerated().compactMap { index, item -> (UUID, PhotosPickerItem, String)? in
                let name = String(localized: "Photo \(model.attachments.count + index + 1)")
                return model.composition.reserve(name).map { ($0, item, name) }
            }
            Task {
                for (id, item, name) in jobs {
                    do {
                        guard let data = try await item.loadTransferable(type: Data.self) else {
                            throw DraftFailure(String(localized: "Could not read this photo."))
                        }
                        let type = item.supportedContentTypes.first ?? .jpeg
                        await model.composition.finishPhoto(
                            id, data: data, name: name + "." + (type.preferredFilenameExtension ?? "jpg"),
                            mime: type.preferredMIMEType ?? "image/jpeg")
                    } catch { model.composition.failImport(id, error: error) }
                }
            }
        }
        .fullScreenCover(isPresented: $sheets.camera) {
            ChatCameraPicker(capture: importCapture).ignoresSafeArea()
        }
        .quickLookPreview($preview)
        .mobileSheet(isPresented: $sheets.picker.isPresent()) {
            ChatContextPicker(model: model, kind: sheets.picker ?? "@") { suggestion in
                model.chooseSuggestion(suggestion)
                sheets.picker = nil
                focused = true
            }
        }
        .alert(
            "Paste this long text",
            isPresented: $pastedText.isPresent()
        ) {
            if let text = pastedText {
                Button("Attach as a text file") {
                    Task {
                        await model.addAttachment(
                            data: Data(text.utf8), name: String(localized: "Pasted text") + ".txt", mime: "text/plain")
                    }
                    pastedText = nil
                }
                Button("Paste into message") {
                    insertText(text)
                    Task { await model.pasted(text) }
                    pastedText = nil
                }
                Button("Cancel", role: .cancel) { pastedText = nil }
            }
        }
    }

    private func editor(maximumHeight: CGFloat, focus: Binding<Bool>) -> some View {
        let selection = Binding<NSRange>(
            get: { model.composition.selection }, set: { model.composition.selection = $0 })
        let importAction: (([NSItemProvider]) -> Void)? = model.canAttach ? { importProviders($0) } : nil
        let otherDelivery = model.otherDelivery
        let keys = ChatComposerKeys(
            acceptSuggestion: model.offeredPrompt == nil ? nil : { model.acceptSuggestion() },
            stepPrompt: model.canRecall ? { model.stepPrompt($0) } : nil,
            stash: ChatStash.shared.takes(model.composition) ? { ChatStash.shared.put(model.composition) } : nil,
            sendOtherWay: model.canSend ? otherDelivery.map { delivery in { submit(delivery) } } : nil,
            pasted: { text in Task { await model.pasted(text) } })
        let pasteAction: ((String) -> Void)? = model.canAttach ? { pastedText = $0 } : nil
        return RichChatComposer(
            text: model.draft, selection: selection,
            mentions: model.mentions, skills: model.skills, references: model.composition.picked,
            questions: model.composition.quotes.map(\.question), focused: focus,
            placeholder: model.destination().listed
                ? String(localized: "Add to queue…") : placeholder,
            maximumHeight: maximumHeight,
            importItems: importAction, pasteLongText: pasteAction, keys: keys,
            chips: ChatComposerChips(
                providers: model.providers, accounts: model.accounts,
                referables: model.composition.picked.isEmpty ? [] : model.referables,
                provider: model.provider, account: model.accountID),
            pills: model.composition.pillLooks,
            edited: { text, edit in
                model.composition.edit(text, replacing: edit)
                return model.composition.pillLooks
            }
        )
        .disabled(model.queueBusy)
    }

    /// Another device gets the draft before iOS suspends the app. What does not make it leaves on the next link.
    private func leaveScreen() async {
        let lease = BackgroundTaskLease(name: "Save draft")
        defer { lease.end() }
        async let sent: Void? = DraftSync.of(model.machineID)?.finish()
        await model.composition.flush()
        await sent
    }

    private var quoteStrip: some View {
        HStack(spacing: 4) {
            Text(model.composition.quote)
                .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(2)
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(MobileStyle.border).frame(width: 2) }
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                model.composition.removeQuote()
            } label: {
                Image(lucide: "x", size: 14)
            }
            .buttonStyle(.mobileIcon)
            .accessibilityLabel("Remove quote")
        }
        .padding(.leading, 20).padding(.trailing, 6)
        .disabled(model.queueBusy)
    }

    /// While a turn runs that takes messages, a tap follows the machine's setting and a long press offers both ways.
    private var sendButton: some View {
        Group {
            if model.working && model.canSteer && model.editingQueued == nil {
                Menu {
                    Button(String(localized: "Send now"), lucideIcon: "arrow-up") { submit(.steer) }
                    Button(String(localized: "Queue after this turn"), lucideIcon: "clock") { submit(.queue) }
                } label: {
                    sendIcon
                } primaryAction: {
                    submit(nil)
                }
            } else {
                Button {
                    submit(nil)
                } label: {
                    sendIcon
                }
            }
        }
        .buttonStyle(.plain)
        .disabled(!model.canSend)
        .accessibilityLabel(sendLabel)
        .accessibilityHint(model.composition.importing ? "Wait for attachments to finish importing." : "")
        .keyboardShortcut(.return, modifiers: .command)
    }

    /// Sends, unless questions in the message still wait for an answer; the next tap then sends it anyway.
    private func submit(_ delivery: ChatDelivery?) {
        if !model.holdForQuestions() { send(delivery) }
    }

    private var sendIcon: some View {
        let icon = model.editingQueued == nil ? "arrow-up" : "check"
        return Image(lucide: icon, size: 19)
            .frame(width: 40, height: 40)
            .modifier(
                ChatComposerAction(
                    prompt: false, icon: icon,
                    loading: model.sending, enabled: model.canSend, emphasized: model.composition.hasContent)
            )
            .contentShape(Circle())
    }

    private var sendLabel: String {
        if model.editingQueued != nil { return String(localized: "Save") }
        if model.destination().listed { return String(localized: "Add message to queue") }
        return model.working ? String(localized: "Send now") : String(localized: "Send message")
    }

    private var continueButton: some View {
        Button {
            movedOn()
            Task { await model.continueTurn() }
        } label: {
            Label(String(localized: "Continue"), lucideIcon: "play", iconSize: 14)
        }
        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .small))
        .accessibilityHint("Continue the stopped turn")
        .keyboardShortcut(.return, modifiers: .command)
    }

    private var contextStrip: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(model.attachments) { upload in
                    ChatDraftAttachment(upload: upload, preview: { preview = upload.url }) {
                        model.composition.remove(upload)
                    }
                }
                ForEach(model.composition.imports) { item in
                    HStack(spacing: 8) {
                        if item.error == nil {
                            ProgressView()
                        } else {
                            Image(lucide: "circle-alert", size: 18).foregroundStyle(MobileStyle.statusError)
                        }
                        VStack(alignment: .leading) {
                            Text(item.name).lineLimit(1)
                            Text(item.error ?? String(localized: "Importing…")).font(.caption).foregroundStyle(
                                MobileStyle.muted
                            )
                            .lineLimit(2)
                        }.frame(maxWidth: 170)
                        Button {
                            model.composition.imports.removeAll { $0.id == item.id }
                        } label: {
                            Image(lucide: "x", size: 14).frame(width: 44, height: 44)
                        }.accessibilityLabel("Remove \(item.name)")
                    }.font(.footnote).padding(.leading, 12).background(
                        MobileStyle.inset, in: RoundedRectangle(cornerRadius: 12))
                }
            }.padding(.horizontal, 12)
        }.scrollIndicators(.hidden).disabled(model.queueBusy)
    }

    private func insertText(_ text: String) {
        let source = model.draft as NSString
        let location = min(model.composition.selection.location, source.length)
        let range = NSRange(
            location: location, length: min(model.composition.selection.length, source.length - location))
        model.draft = source.replacingCharacters(in: range, with: text)
        model.composition.selection = NSRange(location: location + (text as NSString).length, length: 0)
    }

    private func importCapture(_ image: UIImage) {
        movedOn()
        let name = String(localized: "Photo \(model.attachments.count + model.composition.imports.count + 1)") + ".jpg"
        guard let id = model.composition.reserve(name) else { return }
        Task {
            guard let data = await Task.detached(operation: { image.jpegData(compressionQuality: 0.85) }).value else {
                model.composition.failImport(id, error: DraftFailure(String(localized: "Could not read this photo.")))
                return
            }
            await model.composition.finishPhoto(id, data: data, name: name, mime: "image/jpeg")
        }
    }

    private func importFiles(_ urls: [URL]) {
        let jobs = urls.compactMap { url in model.composition.reserve(url.lastPathComponent).map { ($0, url) } }
        Task {
            for (id, url) in jobs { await importFile(id, at: url) }
        }
    }

    private func importFile(_ id: UUID, at url: URL) async {
        do {
            let data = try await Task.detached {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard size <= MessageLimits.bytes else {
                    throw DraftFailure(String(localized: "Files must be at most 10 MiB."))
                }
                return try Data(contentsOf: url, options: .mappedIfSafe)
            }.value
            let type = UTType(filenameExtension: url.pathExtension)
            let mime = type?.preferredMIMEType ?? "application/octet-stream"
            // Any other file was picked as a file, and goes as it is.
            if type == .heic || type == .heif {
                await model.composition.finishPhoto(id, data: data, name: url.lastPathComponent, mime: mime)
            } else {
                await model.composition.finishImport(id, data: data, name: url.lastPathComponent, mime: mime)
            }
        } catch { model.composition.failImport(id, error: error) }
    }

    private func importProviders(_ providers: [NSItemProvider]) {
        movedOn()
        for provider in providers {
            let name = provider.suggestedName ?? String(localized: "Pasted image")
            guard let id = model.composition.reserve(name) else { continue }
            Task {
                do {
                    let typeID =
                        provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
                        ? UTType.fileURL.identifier
                        : provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true }
                    guard let typeID else { throw DraftFailure(String(localized: "This item cannot be attached.")) }
                    let data: Data = try await withCheckedThrowingContinuation { continuation in
                        provider.loadDataRepresentation(forTypeIdentifier: typeID) { data, error in
                            if let data {
                                continuation.resume(returning: data)
                            } else {
                                continuation.resume(
                                    throwing: error ?? DraftFailure(String(localized: "Could not read this item.")))
                            }
                        }
                    }
                    guard model.composition.holder(of: id) != nil else { return }
                    if typeID == UTType.fileURL.identifier, let url = URL(dataRepresentation: data, relativeTo: nil) {
                        await importFile(id, at: url)
                    } else {
                        let type = UTType(typeID)
                        let filename =
                            (name as NSString).pathExtension.isEmpty
                            ? name + "." + (type?.preferredFilenameExtension ?? "png") : name
                        await model.composition.finishPhoto(
                            id, data: data, name: filename, mime: type?.preferredMIMEType ?? "image/png")
                    }
                } catch { model.composition.failImport(id, error: error) }
            }
        }
    }
}

/// The camera through UIKit, since SwiftUI has no picker of its own for it.
private struct ChatCameraPicker: UIViewControllerRepresentable {
    let capture: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: ChatCameraPicker

        init(_ parent: ChatCameraPicker) { self.parent = parent }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            if let image = info[.originalImage] as? UIImage { parent.capture(image) }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}

private struct ChatDraftAttachment: View {
    let upload: ChatUpload
    let preview: () -> Void
    let remove: () -> Void
    @State private var image: UIImage?

    var body: some View {
        HStack(spacing: 0) {
            Button(action: preview) {
                HStack(spacing: 10) {
                    if let image {
                        Image(uiImage: image).resizable().scaledToFill().frame(width: 44, height: 44).clipShape(
                            RoundedRectangle(cornerRadius: 8))
                    } else {
                        Image(lucide: "file-text", size: 22).frame(width: 36, height: 44).foregroundStyle(
                            MobileStyle.muted)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text(upload.name).font(.footnote.weight(.medium)).lineLimit(1).truncationMode(.middle)
                        Text(mobileAttachmentSize(Double(upload.size))).font(.caption).foregroundStyle(
                            MobileStyle.muted)
                    }.frame(maxWidth: 150, alignment: .leading)
                }.padding(.leading, 8).padding(.vertical, 8)
            }.accessibilityLabel("Preview \(upload.name)")
            Button(action: remove) { Image(lucide: "x", size: 14).frame(width: 44, height: 44) }
                .accessibilityLabel("Remove \(upload.name)")
        }
        .buttonStyle(.plain)
        .background(MobileStyle.inset.opacity(0.65), in: RoundedRectangle(cornerRadius: 16))
        .task(id: upload.id) {
            guard ChatAttachmentText.isImage(upload.descriptor) else { return }
            let url = upload.url
            let thumbnail = await Task.detached { ChatThumbnail.image(at: url, maxPixel: 132) }.value
            if let thumbnail { image = UIImage(cgImage: thumbnail) }
        }
    }
}

struct ChatContextPicker: View {
    @Bindable var model: ChatModel
    let kind: String
    let choose: (ChatSuggestion) -> Void
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ChatPickerList(model: model, choose: choose)
                .searchable(
                    text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(prompt)
                )
                .task(id: query) { await model.search(kind, query: query) }
                .navigationTitle(kind == "@" ? String(localized: "Mention") : ChatSuggestion.heading(kind))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } } }
        }
    }

    private var prompt: String {
        switch kind {
        case "@": String(localized: "Search files")
        case "#": String(localized: "Search views, nodes and Output")
        case "$": String(localized: "Search skills")
        default: String(localized: "Search commands")
        }
    }
}

struct ChatSuggestionRows: View {
    @Bindable var model: ChatModel
    var limit = 5
    let choose: (ChatSuggestion) -> Void

    private func heading(_ text: String, first: Bool) -> some View {
        Text(text)
            .font(.caption.weight(.semibold)).foregroundStyle(MobileStyle.muted)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.top, first ? 0 : 6)
            .accessibilityAddTraits(.isHeader)
    }

    var body: some View {
        // The models and accounts of an `@` show while its files are still on the way, and stay beside a failed search.
        if model.searching && model.suggestions.isEmpty {
            HStack(spacing: 10) {
                ProgressView()
                Text("Searching…")
            }.font(.subheadline).padding(12)
        } else if model.suggestions.isEmpty {
            if let error = model.searchProblem {
                Text(error).font(.subheadline).foregroundStyle(MobileStyle.statusError).padding(12)
            } else {
                Text("No matches").font(.subheadline).foregroundStyle(MobileStyle.muted).padding(12)
            }
        } else {
            // The limit would keep every other project out of sight; the rows scroll.
            let sectioned = model.suggestions.contains { $0.referable?.section != nil }
            // Models and accounts come first and keep their own limits, so the files never push them out.
            let files = model.suggestions.filter { $0.section == nil }
            let shown =
                sectioned
                ? model.suggestions
                : model.suggestions.filter { $0.section != nil }
                    + Array(files.filter { !$0.isOutput }.prefix(limit)) + Array(files.filter(\.isOutput).prefix(limit))
            let referables = shown.compactMap(\.referable)
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, suggestion in
                if let section = suggestion.referable?.section {
                    if index == 0 || shown[index - 1].referable?.section != section {
                        HStack(spacing: 6) {
                            Image(lucide: ChatReferables.icon("project"), size: 12)
                            Text(section.name).lineLimit(1)
                            if section.current {
                                Spacer(minLength: 8)
                                Text("This project").fontWeight(.regular)
                            }
                        }
                        .font(.caption.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.top, index == 0 ? 0 : 6)
                        .accessibilityAddTraits(.isHeader)
                    }
                } else if let section = suggestion.section {
                    if index == 0 || shown[index - 1].section != section {
                        heading(section, first: index == 0)
                    }
                } else if suggestion.kind == "@", index > 0, shown[index - 1].section != nil {
                    heading(String(localized: "Files"), first: false)
                } else if let group = suggestion.referable?.group,
                    index == 0 || shown[index - 1].referable?.group != group
                {
                    heading(ChatReferables.heading(group), first: index == 0)
                }
                Button {
                    choose(suggestion)
                } label: {
                    HStack(spacing: 10) {
                        if let provider = suggestion.provider {
                            ProviderMark(provider: provider, size: 18)
                        } else if suggestion.ruimte {
                            Image("RuimteMark").resizable().frame(width: 18, height: 18)
                                .foregroundStyle(MobileStyle.muted).accessibilityHidden(true)
                        } else {
                            ViewMark(artwork: suggestion.artwork, size: 18) {
                                Image(lucide: suggestion.icon, size: 18).foregroundStyle(MobileStyle.muted)
                            }
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(suggestion.title).font(.subheadline).lineLimit(1).truncationMode(.middle)
                            if !suggestion.detail.isEmpty {
                                Text(suggestion.detail).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                                    .truncationMode(.middle)
                            }
                        }
                        Spacer(minLength: 0)
                    }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                        .padding(
                            .leading,
                            20 * CGFloat(suggestion.referable.map { ChatReferables.depth($0, in: referables) } ?? 0))
                }.buttonStyle(.plain)
            }
            if let error = model.searchProblem {
                Text(error).font(.subheadline).foregroundStyle(MobileStyle.statusError).padding(12)
            }
        }
    }
}
