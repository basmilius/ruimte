import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

/// Where an edit of the project stands once `edit` returns.
enum EditOutcome: Equatable, Sendable {
    case saved
    /// The machine cannot be reached. The edit is kept on this phone and goes out once it can.
    case pending
    /// The machine refused it or changed the same thing; `problem` or `conflict` says which.
    case failed

    /// Whether the edit stands, so what a person was doing is done.
    var isKept: Bool { self != .failed }

    /// Whether a view just added may open. A chat, terminal or design starts on the machine as soon as it does, so that
    /// waits until the machine holds the view.
    func opens(_ kind: String) -> Bool {
        ["chat", "terminal", "design"].contains(kind) ? self == .saved : isKept
    }
}

/// An edit the machine does not hold yet, as it waits on disk.
struct PendingProject: Codable, Equatable, Sendable {
    var base: JSONValue
    var document: JSONValue
    var revision: Int
    /// False once the document is saved and only the endings wait.
    var unsaved: Bool
    var endings: [SessionEnding.Session]
}

@MainActor @Observable
final class MobileWorkspace {
    typealias Schedule = @MainActor (Duration, @escaping @MainActor () async -> Void) -> Task<Void, Never>

    let session: SharedMachineSession
    let projectID: String
    private let schedule: Schedule
    /// The document as it is merged and saved. The generated types read it for the screens and never write it back.
    private(set) var document = JSONValue.object([:]) { didSet { readDocument() } }
    private(set) var header: StoredDocument?
    private(set) var storedViews: [StoredView] = []
    private(set) var summary: ProjectSummary?
    private(set) var local = JSONValue.object(["activeViewId": .null, "views": .object([:])])
    private(set) var ready = false
    private(set) var saving = false
    var problem: String?
    var conflict: JSONValue?
    var notice: ProjectShowViewEvent?
    var selectedID: String?
    /// Per node, the project-file command its terminal started without, until a person approves it.
    private(set) var heldCommands: [String: String] = [:]
    private var base = JSONValue.object([:])
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.projectChanged, as: ProjectChangedEvent.self) { [weak self] event in
                guard let self, event.projectId == projectID else { return }
                receive(event.document)
            },
            .apply(.projectShowView, as: ProjectShowViewEvent.self) { [weak self] event in
                guard let self, event.projectId == projectID else { return }
                notice = event
            },
            .apply(
                .sessionListChanged,
                raw: { [weak self] _ in
                    guard let self, !heldCommands.isEmpty else { return }
                    // The cards that show stay as they are when the list does not come, and the next change asks again.
                    Task { try? await self.refreshHeldCommands() }
                }),
        ],
        read: { [weak self] in await self?.open() })
    private var revision = 0
    private var stopped = true
    private var pendingSave = false
    /// The sessions of what a person deleted, which end once the deletion is saved.
    private var endings: [SessionEnding.Session] = []
    private var isEnding = false
    /// A deleted chat or terminal the machine did not end when asked again.
    private(set) var endingFailed = false
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private let store: UnsavedWork
    /// Each open copy of a project keeps its own edits, so one never writes over another's.
    @ObservationIgnored private let part = UUID().uuidString
    @ObservationIgnored private var keptOnDisk = false
    private var localTask: Task<Void, Never>?
    @ObservationIgnored private var cameraTask: Task<Void, Never>?
    @ObservationIgnored private var pendingCameras: [String: JSONValue] = [:]
    var views: [JSONValue] { document.list("views") }
    func storedView(_ id: String) -> StoredView? { storedViews.first { $0.id == id } }
    /// A view by id; an empty object when it is gone, so a page that outlives its view reads nothing.
    func view(_ id: String) -> JSONValue { views.first { $0.stableID == id } ?? .object([:]) }
    var folder: String { summary?.folder ?? "~" }
    var title: String {
        header?.name ?? summary?.name ?? String(localized: "Project")
    }
    /// The machine's Chats project, which holds the chats outside any project; its folder is the machine's own.
    var isScratch: Bool { summary?.isChats == true }
    var client: any MachineRequesting { session.rpc }
    var nodeTitles: [String: String] {
        var titles: [String: String] = [:]
        for view in storedViews {
            titles[view.id] = view.name
            for node in view.nodes { titles[node.id] = node.title }
        }
        return titles
    }
    /// Whether edits wait on this phone for the machine to be back.
    var hasUnsavedEdits: Bool { ready && pendingSave && !saving && conflict == nil && problem == nil }
    /// Whether `problem` may go away by saving again; without an edit on its way it is about something else.
    var canSaveAgain: Bool { pendingSave || saving }
    var storageKey: String { "ruimte.ios.workspace.\(session.machine.id).\(projectID)" }

    /// `summary` is the project's row where it was picked, so its page has its title and kind before it opens.
    init(
        session: SharedMachineSession, projectID: String, summary: ProjectSummary? = nil,
        store: UnsavedWork = .shared,
        schedule: @escaping Schedule = { delay, action in
            Task {
                do { try await Task.sleep(for: delay) } catch { return }
                guard !Task.isCancelled else { return }
                await action()
            }
        }
    ) {
        self.session = session
        self.projectID = projectID
        self.summary = summary
        self.store = store
        self.schedule = schedule
    }

    isolated deinit { stop() }

    func start() {
        guard stopped else { return }
        stopped = false
        session.retain()
        session.retainProject(projectID)
        session.tasks.watch(projectID)
        live.start()
    }

    func stop() {
        flushCameras()
        guard !stopped else { return }
        stopped = true
        live.stop()
        localTask?.cancel()
        session.tasks.unwatch(projectID)
        Task { [projectID, session] in
            await session.releaseProject(projectID)
            session.release()
        }
    }

    func open() async {
        do {
            let result = try await session.openProject(projectID).decoded(as: ProjectOpenResult.self)
            guard !stopped, !Task.isCancelled else { return }
            let incoming = result.document
            let kept = ready ? [] : await keptEdits()
            guard !stopped, !Task.isCancelled else { return }
            summary = result.summary
            if ready {
                receive(incoming)
            } else {
                document = incoming
                base = incoming
                revision = Self.revision(of: incoming)
                local =
                    (UserDefaults.standard.data(forKey: storageKey).flatMap { try? JSONValue.decode($0) })
                    ?? result.local
                selectedID =
                    local["activeViewId"]?.stringValue
                    ?? items.first(where: { !$0.isDivider })?.id
                ready = true
                restore(kept, onto: incoming)
                reconcileSelection()
            }
            if conflict == nil { problem = nil }
            await save()
        } catch { if !Task.isCancelled && session.connected { problem = error.localizedDescription } }
    }

    /// The revision a document carries; zero for one that does not read, which no revision replaces.
    private static func revision(of document: JSONValue) -> Int {
        (try? document.decoded(as: StoredDocument.self)).map { Int($0.rev) } ?? 0
    }

    private func readDocument() {
        header = try? document.decoded(as: StoredDocument.self)
        storedViews = views.storedViews
    }

    func receive(_ incoming: JSONValue) {
        guard Self.revision(of: incoming) > revision else { return }
        adopt(incoming)
    }

    private func adopt(_ incoming: JSONValue) {
        do {
            document = try MobileProjectMerge.merge(base: base, local: document, remote: incoming) ?? incoming
            base = incoming
            revision = Self.revision(of: incoming)
            if pendingSave { keep() }
            reconcileSelection()
        } catch {
            conflict = incoming
            problem = error.localizedDescription
        }
    }

    func acceptRemote() {
        guard let conflict else { return }
        document = conflict
        base = conflict
        revision = Self.revision(of: conflict)
        self.conflict = nil
        problem = nil
        pendingSave = false
        endings.removeAll { item($0.id) != nil }
        keep()
        reconcileSelection()
        Task { await endSessions() }
    }

    func keepLocal() async {
        guard let conflict else { return }
        base = conflict
        revision = Self.revision(of: conflict)
        self.conflict = nil
        pendingSave = true
        keep()
        await save()
    }

    /// Changes the project and saves it. The sessions in `ending` end once the machine holds the change.
    @discardableResult func edit(
        ending question: SessionEnding.Question? = nil, _ change: (JSONValue) -> JSONValue
    ) async -> EditOutcome {
        document = change(document)
        reconcileSelection()
        pendingSave = true
        if let question { endLater(question.sessions) }
        keep()
        return await save()
    }

    /// Adds a view that is used right away, and throws unless the machine holds it now. The view is taken out again
    /// then, so what a person was told did not work does not turn up later.
    func addNow(_ id: String, _ change: (JSONValue) -> JSONValue) async throws {
        let outcome = await edit(change)
        guard outcome != .saved else { return }
        let failure =
            outcome == .pending
            ? MachineClientError.disconnected
            : .invalid(problem ?? String(localized: "Your last change is not saved yet. Try again in a moment."))
        document = document.setting("views", .array(views.filter { $0.stableID != id }))
        // A save that started meanwhile carries the view, and then its removal has to follow.
        pendingSave = saving || document != base
        if !pendingSave { problem = nil }
        keep()
        reconcileSelection()
        throw failure
    }

    /// Sends what waits, or joins the save under way, which takes the newest edit along.
    @discardableResult func save() async -> EditOutcome {
        if saveTask == nil, pendingSave, conflict == nil, session.rpc.isConnected {
            saving = true
            saveTask = Task { await sendPending() }
        }
        while let saveTask { await saveTask.value }
        await endSessions()
        if conflict != nil { return .failed }
        if !pendingSave { return .saved }
        return session.rpc.isConnected ? .failed : .pending
    }

    private func sendPending() async {
        defer {
            saving = false
            saveTask = nil
            keep()
        }
        var rev = RevSave()
        while pendingSave && conflict == nil && session.rpc.isConnected {
            let outcome = await rev.send(
                { [self] in
                    pendingSave = false
                    let sent = document
                    let content = sent.setting("rev", nil).setting("version", nil)
                    do {
                        let result = try await client.request(
                            .projectSave,
                            payload: .object([
                                "projectId": .string(projectID), "baseRev": .number(Double(revision)),
                                "content": content,
                            ]))
                        return (sent, Int(try result.decoded(as: ProjectSaveResult.self).rev))
                    } catch {
                        pendingSave = true
                        // Without a link the edit only waits, which is no problem to solve.
                        if session.rpc.isConnected, error as? MachineClientError != .disconnected {
                            problem = error.localizedDescription
                        }
                        throw error
                    }
                },
                reload: { [self] in await mergeNewerRevision() })
            guard case .saved(let (sent, writtenRevision)) = outcome else { break }
            if writtenRevision >= revision {
                revision = writtenRevision
                base = sent.setting("rev", .number(Double(revision)))
                document = document.setting("rev", .number(Double(revision)))
            }
            problem = nil
        }
    }

    /// Writes what the machine does not hold yet to disk, or clears it once nothing waits.
    private func keep() {
        if !pendingSave && endings.isEmpty {
            guard keptOnDisk else { return }
            keptOnDisk = false
            store.remove(place(part))
        } else {
            keptOnDisk = true
            store.write(
                PendingProject(
                    base: base, document: document, revision: revision, unsaved: pendingSave, endings: endings),
                to: place(part))
        }
    }

    private func place(_ part: String) -> UnsavedWork.Place {
        UnsavedWork.Place(machineID: session.machine.id, area: .project, key: projectID, part: part)
    }

    private func keptEdits() async -> [UnsavedWork.Entry<PendingProject>] {
        await store.entries(machineID: session.machine.id, area: .project, key: projectID)
    }

    /// Lays the edits kept on disk over the project as the machine has it now. This copy keeps them from here on. One
    /// that clashes with another stays on disk for the next time the project opens.
    private func restore(_ kept: [UnsavedWork.Entry<PendingProject>], onto incoming: JSONValue) {
        var taken: [String] = []
        for entry in kept {
            let edit = entry.value
            if edit.unsaved {
                if pendingSave {
                    guard conflict == nil,
                        let merged = try? MobileProjectMerge.merge(
                            base: edit.base, local: edit.document, remote: document)
                    else { continue }
                    document = merged
                } else {
                    document = edit.document
                    base = edit.base
                    revision = edit.revision
                    pendingSave = true
                    adopt(incoming)
                }
            }
            endLater(edit.endings)
            taken.append(entry.part)
        }
        guard !taken.isEmpty else { return }
        // Its own copy is written before the others go, so the edit is on disk throughout.
        keep()
        for part in taken { store.remove(place(part)) }
    }

    private func endLater(_ sessions: [SessionEnding.Session]) {
        endings += sessions.filter { !endings.contains($0) }
    }

    private var deletionsAreSaved: Bool {
        !pendingSave && !saving && conflict == nil && session.rpc.isConnected
    }

    /// Ends the sessions of what was deleted, once the machine holds the deletion. One that fails is asked once more now,
    /// and again on every new link.
    func endSessions() async {
        guard !isEnding, !endings.isEmpty, deletionsAreSaved else { return }
        isEnding = true
        defer { isEnding = false }
        var failures: [SessionEnding.Session: Int] = [:]
        while deletionsAreSaved, let next = endings.first(where: { failures[$0, default: 0] < 2 }) {
            // The machine's version may have brought it back, and then it keeps running.
            if item(next.id) == nil {
                if next.kind == .chat { session.removeChat(next.id) }
                do {
                    try await SessionEnding.end(next, client: client)
                } catch {
                    failures[next, default: 0] += 1
                    continue
                }
            }
            endings.removeAll { $0 == next }
        }
        endingFailed = endings.contains { failures[$0, default: 0] >= 2 } && session.rpc.isConnected
        keep()
    }

    /// Reopen retrieves the conflicting revision without discarding this client's edits. True when they merged onto
    /// a newer revision, so the edit can go out again.
    private func mergeNewerRevision() async -> Bool {
        guard session.rpc.isConnected else { return false }
        let failedRevision = revision
        guard let result = try? await session.openProject(projectID).decoded(as: ProjectOpenResult.self) else {
            return false
        }
        receive(result.document)
        return revision > failedRevision && conflict == nil
    }

    private func reconcileSelection() {
        guard !items.contains(where: { $0.id == selectedID && !$0.isDivider }) else { return }
        select(items.first(where: { !$0.isDivider })?.id)
    }

    func select(_ id: String?) {
        selectedID = id
        local = local.setting("activeViewId", id.map(JSONValue.string) ?? .null)
        persistLocal()
    }

    func camera(for id: String) -> JSONValue? { pendingCameras[id] ?? local["views"]?[id]?["camera"] }
    func setCamera(_ camera: JSONValue, viewID: String) {
        guard self.camera(for: viewID) != camera else { return }
        pendingCameras[viewID] = camera
        guard cameraTask == nil else { return }
        cameraTask = schedule(.milliseconds(400)) { [weak self] in
            self?.flushCameras()
        }
    }
    func flushCameras() {
        guard !pendingCameras.isEmpty else { return }
        persistLocal()
    }
    func locks(for id: String) -> CanvasLocks { CanvasLocks(local["views"]?[id]?["locks"]) }
    func setLocks(_ locks: CanvasLocks, viewID: String) {
        updateLocalView(viewID) { $0.setting("locks", locks.json) }
    }
    private func updateLocalView(_ id: String, change: (JSONValue) -> JSONValue) {
        var views = local["views"]?.objectValue ?? [:]
        views[id] = change(localView(id))
        local = local.setting("views", .object(views))
        persistLocal()
    }
    private func localView(_ id: String) -> JSONValue {
        let current = local["views"]?[id] ?? .object(["camera": .null, "focusedNodeId": .null])
        return current.setting("focusedNodeId", current["focusedNodeId"] ?? .null)
    }
    private func persistLocal() {
        cameraTask?.cancel()
        cameraTask = nil
        if !pendingCameras.isEmpty {
            var views = local["views"]?.objectValue ?? [:]
            for (id, camera) in pendingCameras { views[id] = localView(id).setting("camera", camera) }
            pendingCameras.removeAll(keepingCapacity: true)
            local = local.setting("views", .object(views))
        }
        if let data = try? local.encoded() { UserDefaults.standard.set(data, forKey: storageKey) }
        localTask?.cancel()
        localTask = schedule(.milliseconds(400)) { [weak self] in
            guard let self, !stopped else { return }
            _ = try? await client.request(
                .projectSaveLocal, payload: .object(["projectId": .string(projectID), "local": local]))
        }
    }

    /// Where the rows of this project read a view's image from.
    var artworkSource: ViewArtworkSource { ViewArtworkSource(session: session, projectID: projectID) }

    /// Whether the machine takes an image for a view; one from before view images keeps only the symbol.
    var takesViewImages: Bool { client.machineAnswers(.projectSetViewImage) }

    /// Gives a view an image (`{ mime, base64 }`) or takes it away (`.null`), against the rev this copy last saved.
    /// The machine writes the document itself, so what this copy still holds goes out first, and the change comes
    /// back as the next revision. False when it did not go through, with the reason in `problem`.
    @discardableResult func setViewImage(_ id: String, image: JSONValue) async -> Bool {
        if pendingSave { await save() }
        guard !saving, !pendingSave, conflict == nil else {
            problem = String(localized: "Your last change is not saved yet. Try again in a moment.")
            return false
        }
        var rev = RevSave()
        let outcome = await rev.send(
            { [self] in
                let result = try await client.request(
                    .projectSetViewImage,
                    payload: .object([
                        "projectId": .string(projectID), "viewId": .string(id), "rev": .number(Double(revision)),
                        "variant": .string("light"), "image": image,
                    ]))
                return Int(result.number("rev"))
            },
            reload: { [self] in await mergeNewerRevision() })
        switch outcome {
        case .saved(let written):
            problem = nil
            // The machine announces the new revision to every holder; this copy reads it now rather than wait for it.
            if written > revision { _ = await mergeNewerRevision() }
            return true
        case .conflict(let error), .failed(let error):
            problem = error.localizedDescription
            return false
        }
    }

    @discardableResult func updateView(
        _ id: String, ending question: SessionEnding.Question? = nil, change: (JSONValue) -> JSONValue
    ) async -> EditOutcome {
        await edit(ending: question) {
            $0.setting("views", .array(self.views.map { $0.stableID == id ? change($0) : $0 }))
        }
    }

    var items: [ProjectItem] { storedViews.map(ProjectItem.init) }

    func item(_ id: String) -> ProjectItem? {
        let items = items
        return items.first { $0.id == id } ?? items.lazy.flatMap(\.nodes).first { $0.id == id }
    }

    /// The item that `id` opens in: itself, or the design it is a later chat of, which is no item of its own.
    func holder(of id: String) -> ProjectItem? {
        item(id)
            ?? DesignPlace.all(in: views).first { $0.chats.contains { $0.id == id } }.flatMap { item($0.id) }
    }

    /// The same, as the document holds it, for what an edit or a request starts from.
    func rawItem(_ id: String) -> JSONValue? {
        views.first { $0.stableID == id } ?? views.lazy.flatMap { $0.list("nodes") }.first { $0.stableID == id }
    }

    func canOpen(_ id: String) -> Bool {
        item(id).map { !$0.isDivider } ?? false
    }

    /// The view the project remembers as open while `id` shows. A node opens on its own, and the project remembers the
    /// canvas it stands on; any other item is its own.
    func rememberedView(opening id: String) -> String { canvas(holding: id)?.stableID ?? id }

    func canvas(holding nodeID: String) -> JSONValue? {
        views.first { $0.list("nodes").contains { $0.stableID == nodeID } }
    }

    /// Names an item as a person typed it: a view by its name, a node on a canvas by its title. An empty name changes
    /// nothing.
    func rename(_ id: String, to typed: String) async {
        let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        func naming(_ key: String) -> (JSONValue) -> JSONValue {
            { $0.setting(key, .string(name)).setting("titleSource", .string("user")) }
        }
        if views.contains(where: { $0.stableID == id }) {
            await updateView(id, change: naming("name"))
        } else if let canvas = canvas(holding: id) {
            await updateView(canvas.stableID) { CanvasEditing.changing($0, id: id, naming("title")) }
        }
    }

    /// Waits for an item to reach this copy of the project. The machine announces a save to every client but the one
    /// that sent it, so an item another copy on this phone added is only here after the project is read again. An item
    /// that never comes is the case the five seconds are for.
    func arrival(of id: String) async -> Bool {
        if ready, holder(of: id) == nil { Task { _ = await mergeNewerRevision() } }
        return await waitUntil(timeout: .seconds(5)) { [self] in holder(of: id) != nil }
    }

    func ensureSession(_ item: ProjectItem) async throws {
        guard let raw = rawItem(item.id) else { return }
        try await ensureSession(id: item.id, kind: item.kind, raw: raw)
    }

    /// Starts the session of an item as its options say. A further chat of a design is no item of the document, so it
    /// brings its own options.
    func ensureSession(id: String, kind: String, raw: JSONValue) async throws {
        guard kind == "chat" || kind == "terminal" else { return }
        if kind == "chat", session.hasLiveChat(id) { return }
        let metadata = raw["node"] ?? raw
        var payload: [String: JSONValue] = [
            kind == "chat" ? "chatId" : "sessionId": .string(id),
            "cwd": .string(MachinePath.resolve(metadata.text("cwd"), in: folder)),
        ]
        if kind == "terminal" {
            payload["cols"] = .number(100)
            payload["rows"] = .number(30)
            if let provider = metadata["provider"] {
                var agent: [String: JSONValue] = ["kind": provider]
                for key in ["resume", "runtimeMode"] { agent[key] = metadata[key] }
                payload["agent"] = .object(agent)
            } else {
                payload["command"] = metadata["command"]
            }
        } else {
            for key in ["provider", "account", "resume", "runtimeMode"] { payload[key] = metadata[key] }
        }
        do {
            let info = try await client.request(
                kind == "chat" ? .chatCreate : .sessionCreate, payload: .object(payload))
            if kind == "terminal" { heldCommands[id] = info["heldCommand"]?.stringValue }
        } catch let error as MachineClientError where kind == "terminal" && error.code == .sessionExists {
            // The existing shell is shared with the desktop and keeps its current dimensions.
            // Without the list nobody would know the shell holds a command, so its failure is this one's.
            try await refreshHeldCommands(including: id)
        }
    }

    /// Approves the command the machine holds for this terminal. The machine records the approval and types it.
    func runHeldCommand(_ id: String) async {
        do {
            _ = try await client.request(.sessionRunHeld, payload: .object(["sessionId": .string(id)]))
            heldCommands[id] = nil
        } catch { problem = error.localizedDescription }
    }

    /// Another client may have approved a command, or a shell started elsewhere may hold one. Only the session list
    /// knows.
    private func refreshHeldCommands(including id: String? = nil) async throws {
        let result = try await client.request(.sessionList)
        let held = Dictionary(
            result.list("sessions").compactMap { session in
                session["heldCommand"]?.stringValue.map { (session.text("sessionId"), $0) }
            }, uniquingKeysWith: { first, _ in first })
        for key in Set(heldCommands.keys).union(id.map { [$0] } ?? []) { heldCommands[key] = held[key] }
    }
}
