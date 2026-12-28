import RuimteWatchLink
import RuimteWatchModel
import SwiftUI

/// A page per thing that waits, then what works and what finished. The crown turns the pages.
struct HomePage: View {
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    var body: some View {
        @Bindable var navigation = navigation
        NavigationStack(path: $navigation.path) {
            TabView(selection: $navigation.page) {
                ForEach(model.requests) { request in
                    WaitingPage(request: request).tag(WatchNavigation.Page.request(request.id))
                }
                if model.requests.isEmpty { NothingPage().tag(WatchNavigation.Page.nothing) }
                if !model.working.isEmpty {
                    AgentsPage(title: "Working", agents: model.working, ended: false)
                        .tag(WatchNavigation.Page.working)
                }
                if !model.finished.isEmpty {
                    AgentsPage(title: "Finished", agents: model.finished, ended: true)
                        .tag(WatchNavigation.Page.finished)
                }
            }
            .tabViewStyle(.verticalPage)
            #if VOICE_RTC
                .voiceProblem()
            #endif
            .navigationDestination(for: WatchRoute.self) { route in
                switch route {
                case .list: WaitingList()
                case .request(let id): RequestPage(id: id)
                case .confirm(let id): ConfirmPage(id: id)
                case .reply(let agent): ReplyPage(agent: agent)
                case .compose(let target, let text): ComposePage(target: target, text: text)
                #if DEBUG
                    case .timings: WatchTimingList()
                #endif
                }
            }
        }
    }
}

private struct WaitingPage: View {
    let request: WatchRequest
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation
    @Environment(\.watchNow) private var now

    private var showing: WatchExchange.State? {
        guard let exchange = model.exchange, exchange.act == .show, case .request(let shown) = exchange.subject,
            shown.id == request.id
        else { return nil }
        return exchange.state
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.stale { StaleBanner().padding(.bottom, 6) }
                AgentLine(provider: request.provider, title: request.title, place: request.project)
                Text(request.wants).font(.title3.weight(.semibold)).padding(.top, 4)
                    .lineLimit(4).fixedSize(horizontal: false, vertical: true)
                if let hint { Text(hint).font(.caption).foregroundStyle(WatchStyle.muted).padding(.top, 6) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, WatchStyle.margin)
        }
        .scrollBounceBehavior(.basedOnSize)
        .bottomBar { button }
        .containerBackground(for: .tabView) {
            (model.stale ? WatchGlow.none : .needsYou).background
        }
        .navigationTitle(Text(verbatim: model.age(of: request, now: now)))
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    navigation.path = [.list]
                } label: {
                    HStack(spacing: 4) {
                        WatchIcon(name: "hand").foregroundStyle(model.stale ? WatchStyle.text : WatchStyle.needsYou)
                        Text(verbatim: "\(model.requests.count)").fontWeight(.semibold)
                    }
                    .padding(.horizontal, 6)
                }
                .accessibilityLabel(Text("All that needs you, \(model.requests.count)"))
            }
        }
    }

    private var hint: LocalizedStringKey? {
        switch showing {
        case .done: return "Continue on your iPhone."
        case .failed, .unconfirmed: return "Your iPhone did not answer."
        default: break
        }
        switch request.kind {
        case .terminal: return "Answer it on \(model.machineName(request.machineID) ?? request.project)."
        case .phone where request.line != nil: return "Answer it on your iPhone."
        case .phone where request.questions != nil: return "Answer them one by one in the chat."
        default: return nil
        }
    }

    @ViewBuilder private var button: some View {
        if model.stale || model.phone == .connecting {
            RetryButton()
        } else if request.opensHere {
            #if VOICE_RTC
                if model.offersVoice { VoiceButton(round: true) }
            #endif
            Button(request.kind == .question ? "Answer" : "Review") { navigation.path = [.request(request.id)] }
                .buttonStyle(.watch(.white))
                .handGestureShortcut(.primaryAction)
        } else if showing == .sending {
            BusyBar(title: "Sending")
        } else {
            #if VOICE_RTC
                if model.offersVoice { VoiceButton(round: true) }
            #endif
            ShowOnPhoneButton(request: request, title: "Show on iPhone")
        }
    }
}

struct ShowOnPhoneButton: View {
    let request: WatchRequest
    let title: LocalizedStringKey
    @Environment(WatchModel.self) private var model

    var body: some View {
        Button {
            Task { await model.show(request) }
        } label: {
            IconLabel(title, icon: "smartphone")
        }
        .buttonStyle(.watch())
    }
}

struct StaleBanner: View {
    var body: some View {
        HStack(spacing: 5) {
            WatchIcon(name: "smartphone", size: 14)
            Text("iPhone not reachable").lineLimit(1).minimumScaleFactor(0.8)
        }
        .font(.caption2).foregroundStyle(WatchStyle.muted)
        .accessibilityElement(children: .combine)
    }
}

private struct NothingPage: View {
    @Environment(WatchModel.self) private var model
    @Environment(\.watchNow) private var now

    var body: some View {
        VStack(spacing: 4) {
            WatchIcon(name: "RuimteMarkLarge", size: 46).padding(.bottom, 4)
            Text(model.checking ? "Checking" : "Nothing needs you")
                .font(.title3.weight(.semibold)).minimumScaleFactor(0.8).lineLimit(2)
            if model.stale {
                StaleBanner()
            } else if !model.working.isEmpty {
                Text("\(model.working.count) working").font(.caption).foregroundStyle(WatchStyle.muted)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .modifier(StaleBar())
        .containerBackground(.black, for: .tabView)
        .navigationTitle(Text(verbatim: model.stale ? model.oldest(now: now) : ""))
        .timingsButton()
    }
}

/// Try again under a page without a button of its own, while the iPhone is away.
private struct StaleBar: ViewModifier {
    @Environment(WatchModel.self) private var model

    func body(content: Content) -> some View {
        if model.stale {
            content.bottomBar { RetryButton() }
        } else {
            #if VOICE_RTC
                content.bottomBar(shown: model.offersVoice) { VoiceButton() }
            #else
                content
            #endif
        }
    }
}

private struct AgentsPage: View {
    let title: LocalizedStringKey
    let agents: [WatchAgent]
    let ended: Bool
    @Environment(WatchModel.self) private var model
    @Environment(\.watchNow) private var now

    var body: some View {
        ScrollView {
            VStack(spacing: 4) {
                if model.stale { StaleBanner() }
                ForEach(agents) { agent in
                    if agent.chatID != nil {
                        NavigationLink(value: WatchRoute.reply(agent)) { row(agent) }.buttonStyle(.plain)
                    } else {
                        row(agent)
                    }
                }
            }
            .padding(.horizontal, 3)
        }
        .containerBackground(.black, for: .tabView)
        .navigationTitle(model.stale ? Text(verbatim: model.oldest(now: now)) : Text(title))
        .timingsButton()
    }

    private func row(_ agent: WatchAgent) -> some View {
        WatchRow(title: agent.title, line: line(agent)) {
            if !ended {
                Spinner(size: 14, label: String(localized: "Working")).foregroundStyle(WatchStyle.running)
            } else if agent.failed == true {
                Image(systemName: "xmark.circle").foregroundStyle(WatchStyle.error).accessibilityHidden(true)
            } else if agent.paused == true {
                Image(systemName: "pause.circle").foregroundStyle(WatchStyle.muted).accessibilityHidden(true)
            } else if agent.unseen == true {
                RowDot(color: WatchStyle.accent).accessibilityLabel(Text("Unread"))
            }
        }
    }

    private func line(_ agent: WatchAgent) -> String {
        if agent.failed == true { return String(localized: "Stopped with an error") }
        if agent.paused == true {
            return agent.resumesAt.map { String(localized: "Paused until \($0.formatted(.dateTime.hour().minute()))") }
                ?? String(localized: "Paused")
        }
        guard let since = agent.since else { return agent.project }
        return "\(agent.project) · \(ended ? WatchAge.ago(since, now: now) : WatchAge.short(since, now: now))"
    }
}

struct RowDot: View {
    let color: Color
    var body: some View { Circle().fill(color).frame(width: 7, height: 7) }
}

struct WatchRow<End: View>: View {
    let title: String
    let line: String
    @ViewBuilder var end: End

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: title).font(.body).lineLimit(1)
                Text(verbatim: line).font(.caption2).foregroundStyle(WatchStyle.muted).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            end
        }
        .padding(.horizontal, WatchStyle.margin).padding(.vertical, 7)
        .frame(minHeight: 54)
        .background(WatchStyle.row, in: WatchStyle.rowShape)
        .contentShape(WatchStyle.rowShape)
        .accessibilityElement(children: .combine)
    }
}

/// All that waits as one list, for who has a lot of it.
private struct WaitingList: View {
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation
    @Environment(\.watchNow) private var now

    var body: some View {
        ScrollView {
            VStack(spacing: 4) {
                if model.stale { StaleBanner() }
                ForEach(model.requests) { request in
                    Button {
                        navigation.page = .request(request.id)
                        navigation.path = request.opensHere && !model.stale ? [.request(request.id)] : []
                    } label: {
                        WatchRow(
                            title: request.title,
                            line: [request.kindLine, request.waitingSince.map { WatchAge.short($0, now: now) }]
                                .compactMap { $0 }.joined(separator: " · ")
                        ) {
                            RowDot(color: model.stale ? WatchStyle.muted : WatchStyle.needsYou)
                        }
                    }
                    .buttonStyle(.plain)
                }
                #if DEBUG
                    NavigationLink(value: WatchRoute.timings) { Text(verbatim: "Timings") }.buttonStyle(.watch())
                #endif
            }
            .padding(.horizontal, 3)
        }
        .navigationTitle("Needs you")
    }
}

extension WatchModel {
    /// How long an agent waits, or how old the page is once the iPhone is away.
    func age(of request: WatchRequest, now: Date) -> String {
        if stale || !isOnline(request.machineID) {
            return readAt(request.machineID).map { WatchAge.old($0, now: now) } ?? ""
        }
        return request.waitingSince.map { WatchAge.short($0, now: now) } ?? ""
    }

    func oldest(now: Date) -> String {
        guard let snapshot else { return "" }
        return WatchAge.old(snapshot.machines.compactMap(\.readAt).min() ?? snapshot.updatedAt, now: now)
    }
}

extension WatchRequest {
    /// Whether the watch has a page to answer it on.
    var opensHere: Bool {
        kind == .approval && approval != nil && requestID != nil
            || kind == .question && question != nil && requestID != nil
    }

    var wants: String {
        switch kind {
        case .approval: approval.map(\.headline) ?? String(localized: "Needs you")
        case .question: question?.text ?? String(localized: "Asks a question")
        case .terminal: String(localized: "Needs you in the terminal")
        case .phone, .unknown:
            line ?? questions.map { String(localized: "\($0) questions") }
                ?? String(localized: "Needs you on your iPhone")
        }
    }

    var kindLine: String {
        switch kind {
        case .approval: approval.map(\.act) ?? String(localized: "Needs you")
        case .question: String(localized: "Asks a question")
        case .terminal: String(localized: "In the terminal")
        case .phone, .unknown: line ?? String(localized: "On your iPhone")
        }
    }
}

extension WatchApproval {
    /// The agent's own words where it gave them.
    var headline: String { summary?.isEmpty == false ? summary! : act }

    var act: String {
        if let path {
            if let files, files > 1 { return String(localized: "Edit \(files) files") }
            return String(localized: "Edit \((path as NSString).lastPathComponent)")
        }
        if command != nil { return String(localized: "Run a command") }
        return tool
    }
}

extension View {
    /// The way to the timing log, which only a debug build has.
    @ViewBuilder func timingsButton() -> some View {
        #if DEBUG
            toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    NavigationLink(value: WatchRoute.timings) { Image(systemName: "stopwatch") }
                        .accessibilityLabel(Text(verbatim: "Timings"))
                }
            }
        #else
            self
        #endif
    }
}
