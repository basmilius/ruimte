import RuimteShared
import SwiftUI

/// Takes in a window what came from outside the app: a request at the door, and what was shared into a chat.
struct AppDoorWatch: ViewModifier {
    let runtime: AppRuntime
    let now: NowModel
    let router: PhoneRouter
    let padRouter: PadRouter
    let voiceScene: VoiceScene
    /// Clears the home's own sheets, which would stand over the place asked for.
    let clear: () -> Void
    @State private var newChat: NewChatRequest?
    @Environment(\.scenePhase) private var phase

    private struct NewChatRequest: Identifiable {
        let id = UUID()
        let project: NowChatProject?
    }

    private struct Moment: Equatable {
        let active: Bool
        let signedIn: Bool
        let request: AppDoor.Request?
    }

    private var moment: Moment {
        Moment(
            active: phase == .active, signedIn: runtime.account != nil && !runtime.machines.isEmpty,
            request: AppDoor.shared.request)
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: moment, initial: true) { _, moment in
                if moment.request != nil { SplashScreen.shared.skip() }
                if moment.active, moment.signedIn, moment.request != nil { answer() }
            }
            // A share's chat opens once, so it lands only after its machine is in the list.
            .task(id: moment.active && moment.signedIn) {
                guard moment.active, moment.signedIn else { return }
                await landShares()
            }
            .mobileSheet(item: $newChat) { request in
                NowNewChatSheet(runtime: runtime, now: now, project: request.project, opened: open)
            }
    }

    private func answer() {
        let asked = AppDoor.shared.request?.at
        guard let place = AppDoor.shared.take(), let asked else { return }
        let tap = runtime.notifications.tap(in: voiceScene.id, at: asked, for: AppDoor.waitsFor)
        // The person tapped something else while this one waited for the start.
        guard runtime.notifications.wins(tap) else { return }
        clear()
        newChat = nil
        router.needsYou = false
        switch place {
        case .voice:
            runtime.notifications.settle(tap)
            Task { await voiceScene.startFromOutside(runtime.voice) }
        case .newChat(let project):
            runtime.notifications.settle(tap)
            newChat = NewChatRequest(
                project: project.map {
                    NowChatProject(machineID: $0.machineID, projectID: $0.projectID, name: $0.name)
                })
        case .needsYou:
            // Home, whose first group it is, since a window that just opened does not know yet what waits.
            runtime.notifications.ask(
                for: NotificationDestination(machineID: "", nodeID: "", target: "machine"), tap: tap)
        case .project(let project):
            runtime.notifications.settle(tap)
            let place = ScenePlace(machineID: project.machineID, projectID: project.projectID)
            if MobileDevice.isPad {
                padRouter.restore(place, runtime: runtime)
            } else {
                router.restore(place, runtime: runtime)
            }
        }
    }

    private func open(_ target: ProjectViewTarget) {
        guard MobileDevice.isPad else {
            router.show(target, from: .home)
            return
        }
        guard let session = runtime.session(machineID: target.machineID) else { return }
        padRouter.openProject(MobileWorkspace(session: session, projectID: target.projectID), view: target.itemID)
    }

    private func landShares() async {
        guard let share = await ShareLanding.shared.landAll(),
            runtime.machines.contains(where: { $0.id == share.machineID })
        else { return }
        runtime.notifications.ask(
            for: NotificationDestination(machineID: share.machineID, nodeID: share.chatID, target: "chat"),
            tap: runtime.notifications.tap(in: voiceScene.id, at: share.createdAt, for: ShareLanding.opensWithin))
    }
}
