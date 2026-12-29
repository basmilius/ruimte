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
    /// The place in the content; nil for Home and every page that belongs to no machine.
    var place: ScenePlace? {
        switch detail {
        case .project:
            guard let project else { return nil }
            return ScenePlace(
                machineID: project.workspace.session.machine.id, projectID: project.workspace.projectID,
                viewID: project.selectedViewID ?? project.pendingViewID, alone: !browsing)
        case .machines: return machineID.map { ScenePlace(machineID: $0) }
        default: return nil
        }
    }

    func restore(_ place: ScenePlace, runtime: AppRuntime) {
        guard let session = runtime.session(machineID: place.machineID) else { return }
        guard let projectID = place.projectID else {
            machineID = place.machineID
            detail = .machines
            return
        }
        openProject(MobileWorkspace(session: session, projectID: projectID), view: place.viewID)
        browsing = !place.alone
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
            // The account replaces the routers as it arrives, so a place restored before it would go with the old ones.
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

    private var untouched: Bool {
        MobileDevice.isPad ? padRouter.detail == .now : router.path.isEmpty && router.tab == .home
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
                padRouter.restore(target, runtime: runtime)
            } else {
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
