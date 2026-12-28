import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Every repository the project folder holds, from the menu of the git sheet. Changes, fetch, pull and push cover
/// all of them, and the actions over all say how many they move; a repository opens its own page for what names
/// one repository. One that moved on both sides asks how it comes together.
struct GitRepositoriesPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    var workspace: MobileWorkspace?
    let title: String
    /// Opens a view of the project, closing Git; nil where nothing can.
    var openView: ((String) -> Void)?

    private var checkouts: [GitCheckout] { repositories.checkouts }
    private var pushable: [(checkout: GitCheckout, kind: String)] { GitPanel.pushable(checkouts) }

    var body: some View {
        MobileList {
            Text("This project holds \(checkouts.count) repositories. Fetch, pull and push cover all of them.").font(
                .callout
            ).foregroundStyle(MobileStyle.muted)
            if repositories.busy {
                GitBusyRow(text: repositories.step ?? repositories.progress ?? String(localized: "Working"))
            }
            if let problem = repositories.problem {
                Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
            }
            ForEach(checkouts) { checkout in
                NavigationLink {
                    GitRepositoryPage(
                        client: client, repositories: repositories, path: checkout.path, workspace: workspace,
                        openView: openView)
                } label: {
                    row(checkout)
                }
                if GitPanel.diverged(checkout) {
                    GitDivergedRow(client: client, repositories: repositories, checkout: checkout, named: true)
                }
            }
            if repositories.truncated {
                Text("Not every repository in this folder is listed.")
                    .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .navigationTitle("Repositories")
        .navigationSubtitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            GitBottomBar {
                GitBarButton(title: String(localized: "Pull all"), prominent: false) {
                    Task { await repositories.actAll(client: client, kind: "pull") }
                }.disabled(repositories.busy)
                GitBarButton(title: String(localized: "Push \(pushable.count) repositories")) {
                    Task { await repositories.pushAll(client: client) }
                }.disabled(repositories.busy || pushable.isEmpty)
            }
        }
    }

    private func row(_ checkout: GitCheckout) -> some View {
        HStack(spacing: 10) {
            Image(lucide: gitRepoIcon(checkout.kind), size: 16).foregroundStyle(MobileStyle.muted)
            VStack(alignment: .leading, spacing: 3) {
                Text(checkout.label).lineLimit(1)
                HStack(spacing: 6) {
                    if let branch = checkout.branch {
                        Text(branch).font(.caption.monospaced())
                    }
                    Text(GitPanel.repositoryState(checkout)).font(.caption)
                        .foregroundStyle(
                            checkout.failure != nil
                                ? MobileStyle.statusError
                                : GitPanel.diverged(checkout) ? MobileStyle.statusNeedsYou : MobileStyle.muted)
                }
                .foregroundStyle(MobileStyle.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            GitAheadBehind(ahead: checkout.ahead, behind: checkout.behind)
        }
    }
}

extension GitRepositories {
    func pushAll(client: any MachineRequesting) async {
        await actEach(client: client, targets: GitPanel.pushable(checkouts))
    }
}
