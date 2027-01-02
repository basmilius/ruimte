import Foundation
import RuimtePulsar
import Testing

@testable import RuimteShared

private func item(_ node: String, machine: String = "mac", outside: Bool? = nil) -> NeedsYouWidgetItem {
    NeedsYouWidgetItem(
        machineID: machine, projectID: "app", nodeID: node, target: "chat", title: node, projectName: "App",
        detail: "Asks a question", outsideProjects: outside)
}

private func state(at: Int64, _ projects: [PushWidgetProject]) -> PushWidgetState {
    PushWidgetState(at: at, projects: projects)
}

private func waiting(_ node: String, view: String? = nil, ask: PushWidgetAsk? = nil) -> PushWidgetProjectWaitingItem {
    PushWidgetProjectWaitingItem(nodeId: node, viewId: view, target: .chat, title: "New \(node)", ask: ask)
}

private let recorded = NeedsYouWidgetSnapshot(
    items: [item("first"), item("answered"), item("run", outside: true), item("other", machine: "mini")],
    workingByMachine: ["mac": ["app": 4], "mini": ["site": 1]], workingSince: ["mac": ["gone": .distantPast]],
    recordedAt: 1000, updatedAt: Date(timeIntervalSince1970: 1))

@Test func aPushReplacesWhatItsMachineToldAndNothingElse() throws {
    let next = try #require(
        recorded.applying(
            state(
                at: 2000,
                [
                    PushWidgetProject(
                        id: "app", waiting: [waiting("new", ask: PushWidgetAsk(kind: "edit")), waiting("first")],
                        working: [PushWidgetProjectWorkingItem(viewId: "canvas", count: 2, since: 1_500)]),
                    PushWidgetProject(id: "later", waiting: [waiting("unnamed")], working: []),
                ]), machineID: "mac", projectNames: ["app": "Recept Maker"]))
    #expect(next.items.map(\.nodeID) == ["first", "run", "other", "new", "unnamed"])
    #expect(next.items[0].title == "New first")
    #expect(next.items[3].place == "Recept Maker · Wants to edit a file")
    #expect(next.items[4].place == "Waiting for your answer")
    #expect(next.working == 3)
    #expect(next.workingProjects == 2)
    #expect(next.longestSince == Date(timeIntervalSince1970: 1.5))
    #expect(next.updatedAt == Date(timeIntervalSince1970: 2))
}

@Test func aPushOlderThanWhatIsKnownChangesNothing() throws {
    #expect(recorded.applying(state(at: 1000, []), machineID: "mac", projectNames: [:]) == nil)
    let next = try #require(recorded.applying(state(at: 3000, []), machineID: "mac", projectNames: [:]))
    #expect(next.applying(state(at: 2000, []), machineID: "mac", projectNames: [:]) == nil)
    #expect(next.applying(state(at: 2000, []), machineID: "mini", projectNames: [:]) != nil)
}

@Test func aPushMarksTheViewsOfItsOwnMachineAndLetsTheRestOfItRest() {
    func project(_ machine: String) -> ProjectWidgetProject {
        ProjectWidgetProject(
            machineID: machine, projectID: "app", name: "App", machineName: machine,
            views: ["canvas", "chat", "busy"].map {
                ProjectWidgetView(id: $0, title: $0, icon: "message-square", state: .working)
            })
    }
    let snapshot = ProjectWidgetSnapshot(projects: [project("mac"), project("mini")], updatedAt: .distantPast)
    let next = snapshot.applying(
        state(
            at: 2000,
            [
                PushWidgetProject(
                    id: "app", waiting: [waiting("node", view: "canvas")],
                    working: [
                        PushWidgetProjectWorkingItem(viewId: "canvas", count: 1, since: 1000),
                        PushWidgetProjectWorkingItem(viewId: "busy", count: 1, since: 1000),
                    ])
            ]), machineID: "mac")
    #expect(next.projects[0].views.map(\.state) == [.needsYou, .idle, .working])
    #expect(next.projects[0].views.last?.since == Date(timeIntervalSince1970: 1))
    #expect(next.projects[1] == snapshot.projects[1])
}

@Test func anAskIsWordedByItsKindAndOneFromANewerMachineOnlyWaits() {
    func text(_ ask: PushWidgetAsk?, _ target: PushWidgetProjectWaitingItemTarget = .chat) -> String {
        WidgetAskLine.text(ask, target: target)
    }
    #expect(text(PushWidgetAsk(kind: "tool", tool: "WebFetch")) == "Wants to use WebFetch")
    #expect(text(PushWidgetAsk(kind: "secret", more: 2)) == "Asks for a secret, and 2 more")
    #expect(text(PushWidgetAsk(kind: "merge", hooks: 2)) == "Wants to merge, runs 2 hooks")
    #expect(text(PushWidgetAsk(kind: "from-later")) == "Waiting for your answer")
    #expect(text(nil, .terminal) == "Waiting in the terminal")
}
