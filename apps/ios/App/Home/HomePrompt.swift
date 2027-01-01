import RuimtePulsar
import RuimteShared
import SwiftUI

/// The answer to the last question as a sheet over Home.
struct HomeAnswerSheet: ViewModifier {
    let home: HomeModel
    /// Whether Home itself is in view. A sheet over another page would hold that one up.
    let shows: Bool
    let open: (ProjectViewTarget) -> Void

    func body(content: Content) -> some View {
        content.mobileSheet(isPresented: opens) { HomeAnswerPage(home: home, open: open) }
    }

    private var opens: Binding<Bool> {
        Binding(
            get: { shows && home.store?.kept.answer.opens == true },
            set: { if !$0, home.store?.kept.answer.opens == true { home.store?.kept.answer.fold() } })
    }
}

/// The answer to the last question with the conversation it came from.
struct HomeAnswerPage: View {
    let home: HomeModel
    let open: (ProjectViewTarget) -> Void
    /// The link on which the machine had its chance to load the chat, which it puts away once it was quiet for a while.
    @State private var prepared: ObjectIdentifier?
    /// Why the machine did not load the chat, or a message did not go out.
    @State private var trouble: String?

    private var store: HomeStore? { home.store }

    var body: some View {
        NavigationStack { page }
            .presentationDetents([.medium, .large])
            // A swipe over the words reads them; the bar and the grabber size the sheet.
            .presentationContentInteraction(.scrolls)
    }

    @ViewBuilder private var page: some View {
        if let session = home.session, let chatID = store?.state?.chat?.chatID {
            ChatScreen(
                client: session.rpc, chatID: chatID,
                title: String(
                    localized: "home.answer.title", defaultValue: "Answer",
                    comment: "The title over an answer, not the verb"),
                isPrepared: prepared == ObjectIdentifier(session), blocksReady: store?.ready == true, session: session,
                home: links
            )
            // A new link brings a new session, whose chat this page has to hold instead of the old one.
            .id(HomeScreenID(session: ObjectIdentifier(session), chatID: chatID))
            .task(id: HomeLinkID(session: ObjectIdentifier(session), connected: store?.connected)) {
                if store?.connected == true {
                    prepared = nil
                    // The chat may still be read, and the page says why nothing can be sent.
                    try? await prepare()
                    guard !Task.isCancelled else { return }
                } else {
                    trouble = nil
                }
                prepared = ObjectIdentifier(session)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    CloseButton { store?.kept.answer.close() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: keep) {
                        // A sheet gives its bar a color of its own, which a button that is off keeps.
                        Image(lucide: "pin").accessibilityLabel("Keep on Home")
                            .foregroundStyle(keepable ? MobileStyle.text : MobileStyle.faint)
                    }
                    .disabled(!keepable)
                    .accessibilityIdentifier("home.keep")
                }
            }
        } else {
            ContentUnavailableView(String(localized: "This machine is gone"), lucideIcon: "server-off")
        }
    }

    private var keepable: Bool { store?.keepable == true }

    private func keep() {
        Task {
            do {
                let store = try standing()
                try await store.keepAnswer(in: store.state?.chat.flatMap { home.session?.openChat($0.chatID) })
                trouble = nil
            } catch { trouble = HomeStore.message(for: error) }
        }
    }

    private var links: ChatHome {
        ChatHome(
            projectID: { store?.state?.chat?.projectID },
            openNode: { projectID, viewID, nodeID in
                guard let machineID = home.machineID else { return }
                store?.kept.answer.fold()
                open(
                    ProjectViewTarget(machineID: machineID, projectID: projectID, viewID: viewID, itemID: nodeID))
            },
            prepare: prepare, send: send, trouble: { trouble })
    }

    private func prepare() async throws {
        do {
            try await standing().wake()
            trouble = nil
        } catch {
            if !Task.isCancelled { trouble = HomeStore.message(for: error) }
            throw error
        }
    }

    private func send(_ model: ChatModel, _ delivery: ChatDelivery?) async {
        do {
            try await standing().send(delivery, in: model, atBox: false)
            trouble = nil
        } catch { trouble = error.localizedDescription }
    }

    private func standing() throws -> HomeStore {
        guard let store else { throw DraftFailure(String(localized: "Your Home is on another machine now.")) }
        return store
    }
}

/// What the page of the answer draws anew for: another chat, or another link to it.
private struct HomeScreenID: Hashable {
    let session: ObjectIdentifier
    let chatID: String
}

private struct HomeLinkID: Hashable {
    let session: ObjectIdentifier
    let connected: Bool?
}
