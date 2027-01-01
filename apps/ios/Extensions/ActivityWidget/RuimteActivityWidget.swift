import ActivityKit
import LucideSwift
import RuimtePulsar
import RuimteShared
import SwiftUI
import WidgetKit

struct RuimteActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RuimteActivityAttributes.self) { context in
            ActivityBanner(
                state: context.state, attributes: context.attributes, stale: context.isStale
            )
            .activityBackgroundTint(.activityTint)
            .activitySystemActionForegroundColor(.white)
            .widgetURL(activityURL(context.attributes))
        } dynamicIsland: { context in
            let presentation = ActivityPresentation(state: context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    ActivityCard(
                        state: context.state, attributes: context.attributes, stale: context.isStale
                    )
                    .padding(.horizontal, 8).padding(.bottom, 8)
                }
            } compactLeading: {
                ActivityMark(size: 16)
            } compactTrailing: {
                ActivityCompactCount(presentation: presentation)
            } minimal: {
                ActivityCompactIndicator(presentation: presentation)
            }
            .keylineTint(presentation.color)
            .widgetURL(activityURL(context.attributes))
        }
        .supplementalActivityFamilies([.small])
    }
}

/// The card on the Lock Screen, or the small one in the Smart Stack of an Apple Watch.
private struct ActivityBanner: View {
    let state: PushActivityContent
    let attributes: RuimteActivityAttributes
    let stale: Bool
    @Environment(\.activityFamily) private var family

    var body: some View {
        if family == .small {
            ActivitySmallCard(state: state, stale: stale).padding(.horizontal, 12).padding(.vertical, 8)
        } else {
            ActivityCard(state: state, attributes: attributes, stale: stale)
                .padding(.horizontal, 16).padding(.vertical, 12)
        }
    }
}

/// What a wrist has room for: how many wait on you or work, and the one agent that matters most with how long it runs.
struct ActivitySmallCard: View {
    let state: PushActivityContent
    let stale: Bool

    private var presentation: ActivityPresentation { .init(state: state, stale: stale) }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 5) {
                ActivityMark(size: 14)
                LucideIcon(presentation.countIcon, size: 14)
                Text(presentation.headline).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            }
            .foregroundStyle(presentation.color)
            if let agent = presentation.leadingAgent {
                Text(verbatim: agent.title).font(.subheadline).foregroundStyle(.white).lineLimit(1)
                if agent.phase != .needsYou, let startedAt = agent.startedAt {
                    ActivityTimer(startedAt: startedAt).font(.caption).foregroundStyle(.white.opacity(0.6))
                } else {
                    machine
                }
            } else {
                machine
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var machine: some View {
        Text(verbatim: state.title).font(.caption).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
            .truncationMode(.middle)
    }
}

private struct ActivityCompactIndicator: View {
    let presentation: ActivityPresentation

    var body: some View {
        LucideIcon(presentation.singleAgent?.icon ?? presentation.countIcon, size: 16)
            .foregroundStyle(presentation.color)
            .frame(width: 18, height: 18)
            .accessibilityLabel(presentation.singleAgent?.title ?? presentation.title)
    }
}

/// Ruimte's mark, white as the island and the lock screen draw it.
struct ActivityMark: View {
    let size: CGFloat

    var body: some View {
        Image("RuimteMark").renderingMode(.template).resizable().scaledToFit()
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// The right of the compact island: how many wait on you in amber, otherwise how many work, or a check once done.
struct ActivityCompactCount: View {
    let presentation: ActivityPresentation

    var body: some View {
        HStack(spacing: 3) {
            LucideIcon(presentation.countIcon, size: 14)
            if let count = presentation.count {
                Text(verbatim: "\(count)").font(.system(size: 14, weight: .semibold)).monospacedDigit()
            }
        }
        .foregroundStyle(presentation.color)
        .padding(.trailing, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(presentation.title)
    }
}

/// The Live Activity on the lock screen and in the expanded island: Ruimte with what waits on you, then the agents
/// that wait or work, each opening its chat or terminal.
struct ActivityCard: View {
    let state: PushActivityContent
    let attributes: RuimteActivityAttributes
    let stale: Bool

    private var presentation: ActivityPresentation { .init(state: state, stale: stale) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                ActivityMark(size: 18)
                Text(verbatim: "Ruimte").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                Spacer(minLength: 8)
                HStack(spacing: 5) {
                    LucideIcon(presentation.countIcon, size: 14)
                    Text(presentation.headline).lineLimit(1)
                }
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(presentation.color)
            }
            if !stale, state.phase != .done, let agents = state.agents, !agents.isEmpty {
                VStack(spacing: 0) {
                    ForEach(agents, id: \.nodeId) { agent in
                        if let url = activityURL(attributes, agent: agent) {
                            // Bound link labels so the rows and footer fit inside WidgetKit's clipped presentation.
                            Link(destination: url) { ActivityAgentRow(agent: agent) }.buttonStyle(.plain).frame(
                                height: 30)
                        }
                    }
                }
            } else {
                Text(presentation.subtitle).font(.system(size: 13)).foregroundStyle(.white.opacity(0.55))
            }
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(state.title).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
                if let more = presentation.more {
                    Text(more).lineLimit(1)
                }
            }
            .font(.system(size: 11)).foregroundStyle(.white.opacity(0.45))
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension PushActivityAgent {
    fileprivate var icon: LucideIconName { target == .chat ? .sparkles : .terminal }
}

/// An agent as a row: a spinner while it works or the hand while it waits, its title, and how long it has worked or
/// that it needs you.
private struct ActivityAgentRow: View {
    let agent: PushActivityAgent

    private var needsYou: Bool { agent.phase == .needsYou }

    var body: some View {
        HStack(spacing: 10) {
            LucideIcon(needsYou ? .hand : .loaderCircle, size: 16)
                .foregroundStyle(needsYou ? Color.activityNeedsYou : Color.activityRunning)
                .frame(width: 18)
            Text(agent.title).font(.system(size: 14)).foregroundStyle(.white)
                .lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 4)
            Group {
                if needsYou {
                    Text("Needs you").foregroundStyle(Color.activityNeedsYou)
                } else if let startedAt = agent.startedAt {
                    ActivityTimer(startedAt: startedAt).foregroundStyle(.white.opacity(0.5))
                        .multilineTextAlignment(.trailing).frame(width: 56, alignment: .trailing)
                }
            }
            .font(.system(size: 13))
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(needsYou ? "Review this session" : "Open this session")
    }
}

struct ActivityTimer: View {
    let startedAt: Int64

    var body: some View {
        let start = Date(timeIntervalSince1970: Double(startedAt) / 1000)
        Text(timerInterval: start...Date.distantFuture, countsDown: false)
            .monospacedDigit().lineLimit(1)
    }
}

struct ActivityPresentation {
    let state: PushActivityContent
    let stale: Bool

    private var working: Int64 { state.runningCount ?? (state.phase == .needsYou || state.phase == .done ? 0 : 1) }
    private var waiting: Int64 { state.attentionCount ?? (state.phase == .needsYou ? 1 : 0) }
    private var failed: Int { Int(state.failedCount ?? 0) }
    var singleAgent: PushActivityAgent? {
        guard !stale, state.phase != .done, working + waiting == 1, state.agents?.count == 1 else { return nil }
        return state.agents?.first
    }
    /// The agent to name where only one fits: one that waits on you before one that works.
    var leadingAgent: PushActivityAgent? {
        guard !stale, state.phase != .done else { return nil }
        return state.agents?.first { $0.phase == .needsYou } ?? state.agents?.first
    }
    var color: Color {
        stale
            ? .activityStale
            : state.phase == .done
                ? (failed > 0 ? .activityFailed : .activityDone) : waiting > 0 ? .activityNeedsYou : .activityRunning
    }
    private var finished: String {
        failed > 0 ? String(localized: "\(failed) agents failed") : String(localized: "Work finished")
    }
    var title: String {
        if stale { return String(localized: "Waiting for an update") }
        if state.phase == .done { return finished }
        if waiting > 0 { return String(localized: "\(Int(waiting)) agents need you") }
        return String(localized: "\(Int(working)) agents running")
    }
    var subtitle: String {
        if stale { return String(localized: "The machine has not sent a recent update.") }
        if state.phase == .done {
            return failed > 0
                ? String(localized: "Open Ruimte to see what went wrong.")
                : String(localized: "Your agents have finished their work.")
        }
        return String(localized: "Open Ruimte to see your agents.")
    }
    /// What the header says on the right: how many wait on you, otherwise how many work.
    var headline: String {
        if stale { return String(localized: "Last known status") }
        if state.phase == .done { return finished }
        if waiting > 0 { return String(localized: "\(Int(waiting)) need you") }
        return String(localized: "\(Int(working)) working")
    }
    var countIcon: LucideIconName {
        if stale { return .clock }
        if state.phase == .done { return failed > 0 ? .circleX : .check }
        return waiting > 0 ? .hand : .loaderCircle
    }
    /// The number beside the icon in the compact island; none once the work is done or the activity went stale.
    var count: Int? {
        guard !stale, state.phase != .done else { return nil }
        return Int(waiting > 0 ? waiting : working)
    }
    /// The agents the activity counts but does not list, and what the rows leave out of the counts.
    var more: String? {
        guard !stale, state.phase != .done, state.agents?.isEmpty == false else { return nil }
        let more = Int(max(0, working + waiting - Int64(state.agents?.count ?? 0)))
        guard more > 0 else { return nil }
        return waiting > 0
            ? String(localized: "+\(more) more · \(Int(working)) working")
            : String(localized: "+\(more) more")
    }
}

/// A Live Activity is always drawn on its own dark tint, whatever the system appearance is, so each of these takes
/// the dark value of its token. Plain white keeps its contrast against that tint and is no token of its own.
extension Color {
    fileprivate static let activityTint = RuimteColors.activityTint.onDark
    fileprivate static let activityRunning = RuimteColors.statusRunning.onDark
    fileprivate static let activityNeedsYou = RuimteColors.statusNeedsYou.onDark
    fileprivate static let activityDone = RuimteColors.statusIdle.onDark
    fileprivate static let activityFailed = RuimteColors.statusError.onDark
    fileprivate static let activityStale = RuimteColors.muted.onDark
}

private func activityURL(_ attributes: RuimteActivityAttributes, agent: PushActivityAgent? = nil) -> URL? {
    var url = URLComponents()
    url.scheme = "ruimte"
    url.host = "activity"
    url.queryItems = [
        .init(name: "machine", value: attributes.machineId),
        .init(name: "collapse", value: attributes.collapseId),
    ]
    if let agent {
        url.queryItems?.append(contentsOf: [
            .init(name: "node", value: agent.nodeId), .init(name: "target", value: agent.target.rawValue),
        ])
    }
    return url.url
}
