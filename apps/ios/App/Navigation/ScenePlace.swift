import Foundation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Where a window stands, which its scene keeps so it comes back there after iOS ended the app, and which a new window
/// opens with.
struct ScenePlace: Codable, Hashable {
    let machineID: String
    var projectID: String?
    var viewID: String?
    /// Whether the view stands without its project around it, as one opened from Home does.
    var alone = false
    /// Set for a project opened from Home on an iPhone, so back goes there. A place stored before this has none.
    var overHome: Bool?

    /// What a scene stores. Home is empty data, since a scene that never stored anything has none.
    static func stored(_ place: Self?) -> Data {
        place.flatMap { try? JSONEncoder().encode($0) } ?? Data()
    }

    static func read(_ data: Data) -> Self? {
        try? JSONDecoder().decode(Self.self, from: data)
    }
}

extension ScenePlace {
    init(_ target: ProjectViewTarget) {
        self.init(machineID: target.machineID, projectID: target.projectID, viewID: target.itemID, alone: true)
    }
}

/// A window a person asked for beside the ones they have. Two windows of one place are still two, so each has an id.
struct NewWindow: Codable, Hashable {
    var id = UUID()
    let place: ScenePlace
}

enum ScenePlaceCheck: Equatable {
    case there
    /// The machine left the account, or the project is not open there anymore.
    case gone
    /// The machine did not answer, so nothing is known.
    case unknown

    /// Asks before anything opens: opening a project a person closed would open it on the machine again.
    @MainActor static func of(_ place: ScenePlace, runtime: AppRuntime) async -> Self {
        guard let session = runtime.session(machineID: place.machineID) else { return .gone }
        guard let projectID = place.projectID else { return .there }
        session.retain()
        defer { session.release() }
        guard (try? await session.waitForConnection()) != nil else { return .unknown }
        return await of(projectID: projectID, client: session.rpc)
    }

    @MainActor static func of(projectID: String, client: any MachineRequesting) async -> Self {
        guard
            let list = try? await client.request(.projectList, payload: .object([:]))
                .decoded(as: ProjectListResult.self)
        else { return .unknown }
        guard let summary = list.projects.first(where: { $0.projectId == projectID }) else { return .gone }
        return summary.closedAt.present == nil && summary.available ? .there : .gone
    }
}

extension PadRouter {
    /// The place in the content, or the project in the sidebar while the content belongs to none; nil for Home and
    /// every page that belongs to no machine.
    var place: ScenePlace? {
        switch detail {
        case .project:
            project.map { place(of: $0, viewID: $0.selectedViewID ?? $0.pendingViewID, alone: listed !== $0) }
        case .machine(let id): ScenePlace(machineID: id)
        default: listed.map { place(of: $0) }
        }
    }

    private func place(of navigation: WorkspaceNavigation, viewID: String? = nil, alone: Bool = false) -> ScenePlace {
        ScenePlace(
            machineID: navigation.workspace.session.machine.id, projectID: navigation.workspace.projectID,
            viewID: viewID, alone: alone)
    }

    func restore(_ place: ScenePlace, runtime: AppRuntime) {
        guard let session = runtime.session(machineID: place.machineID) else { return }
        guard let projectID = place.projectID else {
            path = [.machines]
            detail = .machine(place.machineID)
            return
        }
        let workspace = MobileWorkspace(session: session, projectID: projectID)
        if let viewID = place.viewID { openProject(workspace, view: viewID) }
        if !place.alone || place.viewID == nil {
            openProject(workspace)
            // The view is what the window showed on top.
            if place.viewID != nil { column = .detail }
        }
    }
}

extension PhoneRouter {
    /// The place over the tab; nil for a tab itself and every page that belongs to no machine.
    var place: ScenePlace? {
        switch path.first {
        case .project(let navigation):
            ScenePlace(
                machineID: navigation.workspace.session.machine.id, projectID: navigation.workspace.projectID,
                viewID: navigation.openedViewID ?? navigation.pendingViewID, overHome: tab == .home ? true : nil)
        case .view(let target): ScenePlace(target)
        case .machine(let id): ScenePlace(machineID: id)
        default: nil
        }
    }

    func restore(_ place: ScenePlace, runtime: AppRuntime) {
        guard let session = runtime.session(machineID: place.machineID) else { return }
        guard let projectID = place.projectID else {
            tab = .machines
            showMachine(place.machineID)
            return
        }
        if place.alone, let viewID = place.viewID {
            show(
                ProjectViewTarget(
                    machineID: place.machineID, projectID: projectID, viewID: viewID, itemID: viewID), from: .home)
        } else {
            tab = place.overHome == true ? .home : .projects
            openProject(MobileWorkspace(session: session, projectID: projectID), view: place.viewID)
        }
    }
}

/// Says that the person went on in a window, which ends a tap from outside the app that still waits there. It belongs at
/// what a person presses, picks or types. What opens by itself, such as the view a notification led to or a chat that
/// got made meanwhile, never calls it.
struct MovedOnAction: Equatable, Sendable {
    private let scene: String?
    private let action: @MainActor () -> Void

    init(scene: String? = nil, action: @escaping @MainActor () -> Void = {}) {
        self.scene = scene
        self.action = action
    }

    @MainActor func callAsFunction() { action() }

    @MainActor func then(_ next: @escaping () -> Void) -> () -> Void {
        {
            action()
            next()
        }
    }

    @MainActor func then<Value>(_ next: @escaping (Value) -> Void) -> (Value) -> Void {
        {
            action()
            next($0)
        }
    }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.scene == rhs.scene }
}

extension EnvironmentValues {
    @Entry var movedOn = MovedOnAction()
}

extension Binding where Value: Equatable {
    /// For a control a person changes the value with. SwiftUI also writes what stands there already, which says nothing.
    @MainActor func pressed(_ movedOn: MovedOnAction) -> Self {
        // SwiftUI calls both closures on the main actor.
        nonisolated(unsafe) let base = self
        // Read here as well, so the body that makes this observes the value.
        _ = wrappedValue

        return Self(
            get: { base.wrappedValue },
            set: { value, transaction in
                if value != base.wrappedValue { movedOn() }
                base.transaction(transaction).wrappedValue = value
            })
    }
}

/// Brings a window back where it stood, or to the place it was opened for, and keeps where it stands from then on.
struct SceneRestoration: ViewModifier {
    let runtime: AppRuntime
    let router: PhoneRouter
    let padRouter: PadRouter
    let opening: ScenePlace?
    @SceneStorage("ruimte.scene.place") private var stored: Data?
    @State private var settled = false

    func body(content: Content) -> some View {
        content
            // Without the machines of the account, every place counts as gone.
            .task(id: runtime.account != nil && !runtime.machines.isEmpty) {
                guard !settled, runtime.account != nil, !runtime.machines.isEmpty else { return }
                await restore()
            }
            .onChange(of: place) { _, place in
                settled = true
                stored = ScenePlace.stored(place)
            }
    }

    private var place: ScenePlace? { MobileDevice.isPad ? padRouter.place : router.place }

    /// A tap that led to Home leaves it where it was, so the landings tell.
    private var untouched: Bool {
        MobileDevice.isPad
            ? padRouter.detail == .now && padRouter.path.isEmpty && padRouter.landings == 0
            : router.path.isEmpty && router.tab == .home && router.landings == 0
    }

    private func restore() async {
        guard let target = stored.map(ScenePlace.read) ?? opening, untouched else {
            settled = true
            return
        }
        let check = await ScenePlaceCheck.of(target, runtime: runtime)
        // A person who went somewhere in the meantime stays there.
        guard !Task.isCancelled, !settled else { return }
        settled = true
        switch check {
        case .there:
            guard untouched else { return }
            if MobileDevice.isPad {
                padRouter.landings += 1
                padRouter.restore(target, runtime: runtime)
                // A window made for one view has no use for the list yet.
                if stored == nil, target.alone { padRouter.sidebar = .detailOnly }
            } else {
                router.landings += 1
                router.restore(target, runtime: runtime)
            }
        case .gone: stored = ScenePlace.stored(nil)
        // Kept for the next start, when the machine may answer.
        case .unknown: break
        }
    }
}

/// Opens a place in a window of its own. It draws nothing on a device with one window.
struct OpenInNewWindowButton: View {
    let place: ScenePlace?
    @Environment(\.supportsMultipleWindows) private var supported
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        if supported, let place {
            Button(String(localized: "Open in new window"), lucideIcon: "app-window") {
                openWindow(value: NewWindow(place: place))
            }
        }
    }
}
