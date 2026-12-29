import SwiftUI

/// What a page of Now keeps up while it shows: answers that settled, what an approved launch still asks, a pull to
/// refresh and, for a machine that cannot say when a project changed, a read every 15 seconds.
struct NowWatch: ViewModifier {
    let now: NowModel
    let followUp: LaunchFollowUp

    func body(content: Content) -> some View {
        content
            .modifier(LaunchFollowUpModifier(followUp: followUp))
            .onChange(of: now.liveRequests) { _, live in now.answers.keep(live) }
            .refreshable { await now.refresh() }
            .task {
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    await now.refreshUnwatched()
                }
            }
    }
}

/// What a long press on an entry of Home offers: open it or its project, snooze it, mark it as read, answer its approval
/// and mute its project.
struct NowEntryMenu: View {
    let now: NowModel
    let entry: ProjectViewEntry
    /// Nil for a chat of Home, which opens nowhere.
    let open: (() -> Void)?
    let openProject: (() -> Void)?
    /// Nil for an entry with nothing left to read.
    let markRead: (() -> Void)?
    let mute: () -> Void

    var body: some View {
        if let open {
            Button(
                entry.kind == "chat"
                    ? String(localized: "Open chat") : String(localized: "Open", comment: "Opens a view"),
                lucideIcon: entry.iconName, action: open)
        }
        if let openProject {
            Button(String(localized: "Open project"), lucideIcon: "folder", action: openProject)
        }
        if let markRead {
            Button(String(localized: "Mark as read"), lucideIcon: "check", action: markRead)
        }
        let request = now.request(of: entry)
        if entry.canSnooze || request?.approval != nil {
            Divider()
        }
        if entry.canSnooze {
            SnoozeMenu(until: entry.snoozedUntil) {
                now.snoozes(for: entry.target.machineID)?.snooze(entry.target.itemID, until: $0)
            } wake: {
                now.snoozes(for: entry.target.machineID)?.clear(entry.target.itemID)
            }
        }
        if let request, let approval = request.approval {
            if let rule = approval.allowAlways {
                Button(rule, lucideIcon: "check-check") {
                    Task { await now.approve(entry, request, decision: .allowAlways) }
                }
            }
            if entry.repliesWithMessage {
                Button(String(localized: "Deny with a message"), lucideIcon: "message-square-x") {
                    let key = NowAnswers.key(machineID: entry.target.machineID, requestID: request.requestID)
                    now.answers.drafts[key, default: NowRequestDraft()].replying = true
                }
            }
        }
        Divider()
        Button(String(localized: "Mute this project"), lucideIcon: "bell-off", action: mute)
    }
}
