import RuimteWatchLink
import RuimteWatchModel
import SwiftUI
import WatchKit

/// One request: what it says with its buttons, and in their place how the answer goes.
struct RequestPage: View {
    let id: String
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation
    @Environment(\.watchNow) private var now
    /// What stood here last, since an answered request leaves the model before its page does.
    @State private var kept: WatchRequest?

    var body: some View {
        Group {
            if let request = model.request(id) ?? kept {
                page(request)
                    .navigationTitle(Text(verbatim: model.age(of: request, now: now)))
                    .task(id: model.request(id)?.revision) { kept = model.request(id) ?? kept }
                    .task { await model.open(request) }
            } else {
                gone
            }
        }
        .toolbarVisibility(leaves ? .hidden : .automatic, for: .navigationBar)
        .task(id: leaves) {
            guard leaves else { return }
            do { try await Task.sleep(for: .seconds(1.8)) } catch { return }
            next()
        }
    }

    private var exchange: WatchExchange? {
        guard let exchange = model.exchange, exchange.act != .show, case .request(let request) = exchange.subject,
            request.id == id
        else { return nil }
        return exchange
    }

    /// Whether the page is over by itself. A denial stays, since a note can follow it.
    private var leaves: Bool { exchange?.state == .done && exchange?.act != .deny }

    private func next() {
        model.dismissExchange()
        navigation.home()
    }

    @ViewBuilder private func page(_ request: WatchRequest) -> some View {
        switch exchange?.state {
        case .done:
            if exchange?.act == .deny {
                DeniedPage(request: request)
            } else {
                MessagePage(
                    icon: "circle-check", tint: WatchStyle.done, title: exchange?.act == .allow ? "Allowed" : "Sent",
                    text: exchange?.act == .allow ? "\(request.title) goes on." : "The agent has your answer.",
                    glow: .done)
            }
        case .answeredElsewhere: gone
        case .changed:
            MessagePage(
                icon: "circle-alert", tint: WatchStyle.needsYou, title: "This changed",
                text: "Read it again before you answer.", glow: .needsYou
            ) {
                Button("Review") { model.dismissExchange() }
                    .buttonStyle(.watch(.white)).handGestureShortcut(.primaryAction)
            }
        case .unconfirmed, .settling: UnconfirmedPage()
        case .sending, .failed, nil:
            if model.request(id) == nil, exchange == nil, !model.stale {
                gone
            } else if !model.isOnline(request.machineID), !model.stale {
                OfflinePage(machineID: request.machineID)
            } else if request.kind == .question {
                QuestionContent(request: request, failure: failure)
            } else {
                ApprovalContent(request: request, failure: failure).id(request.revision)
            }
        }
    }

    private var failure: WatchExchange.Failure? {
        if case .failed(let failure) = exchange?.state { return failure }
        return nil
    }

    private var gone: some View {
        MessagePage(
            icon: "check", tint: WatchStyle.muted, title: "Already answered", text: "Or it is no longer needed."
        ) {
            Button(model.requests.contains { $0.id != id } ? "Next request" : "Done", action: next)
                .buttonStyle(.watch(.white)).handGestureShortcut(.primaryAction)
        }
    }
}

extension WatchExchange.Failure {
    var text: LocalizedStringKey {
        switch self {
        case .phone: "Your iPhone did not answer. The agent still waits."
        case .machineOffline: "The machine is offline. The agent still waits."
        case .tooLate: "It took too long. The agent still waits."
        case .refused: "The machine did not take it. The agent still waits."
        case .signedOut: "Sign in on your iPhone first."
        case .oldPhone: "Update Ruimte on your iPhone first."
        }
    }
}

private struct FailureNote: View {
    let failure: WatchExchange.Failure

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Not sent").font(.headline).foregroundStyle(WatchStyle.errorText)
            Text(failure.text).font(.callout).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.bottom, 6)
        .accessibilityElement(children: .combine)
    }
}

private struct OfflinePage: View {
    let machineID: String
    @Environment(WatchModel.self) private var model
    @Environment(\.watchNow) private var now

    var body: some View {
        MessagePage(
            icon: "laptop-minimal", tint: WatchStyle.muted,
            title: "\(model.machineName(machineID) ?? "") is offline",
            text: model.readAt(machineID).map { "Last seen \(WatchAge.ago($0, now: now)). The agent waits." }
                ?? "The agent waits."
        ) {
            RetryButton(machineID: machineID)
        }
    }
}

/// An answer that may have arrived. It is looked up and never sent a second time.
struct UnconfirmedPage: View {
    @Environment(WatchModel.self) private var model

    var body: some View {
        MessagePage(
            icon: "circle-alert", tint: WatchStyle.needsYou, title: "Not sure it arrived",
            text: "Check before you answer again."
        ) {
            if model.exchange?.state == .settling || model.phone == .connecting {
                BusyBar(title: "Checking")
            } else {
                Button("Check") { Task { await model.settle() } }
                    .buttonStyle(.watch(.white)).handGestureShortcut(.primaryAction)
            }
        }
    }
}

private struct DeniedPage: View {
    let request: WatchRequest
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    var body: some View {
        MessagePage(
            icon: "circle-x", tint: WatchStyle.error, title: "Denied", text: "The agent was told no."
        ) {
            if let chatID = request.chatID {
                TextFieldLink(prompt: Text("Add a note")) {
                    IconLabel("Add a note", icon: "mic")
                } onSubmit: { text in
                    model.dismissExchange()
                    navigation.path = [
                        .compose(
                            .chat(
                                machineID: request.machineID, chatID: chatID, title: request.title,
                                provider: request.provider), text)
                    ]
                }
                .buttonStyle(.watch())
            }
        }
    }
}

private struct ApprovalContent: View {
    let request: WatchRequest
    let failure: WatchExchange.Failure?
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation
    /// The end of the command was on screen, which opens Allow for this text and no other.
    @State private var seenEnd = false
    @State private var position = ScrollPosition()
    @State private var offset: CGFloat = 0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.stale { StaleBanner().padding(.bottom, 6) }
                if let failure { FailureNote(failure: failure) }
                AgentLine(provider: request.provider, title: request.title)
                Text(verbatim: request.wants).font(.headline).padding(.top, 2)
                    .fixedSize(horizontal: false, vertical: true)
                if let approval = request.approval {
                    ApprovalText(approval: approval).padding(.top, 6).padding(.horizontal, -3)
                }
                Text("In \(request.project) on \(model.machineName(request.machineID) ?? "")")
                    .font(.caption2).foregroundStyle(WatchStyle.muted).padding(.top, 6)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, WatchStyle.margin)
        }
        .scrollPosition($position)
        .onScrollGeometryChange(for: ScrollReading.self, of: ScrollReading.init) { _, reading in
            offset = reading.offset
            if reading.atEnd { seenEnd = true }
        }
        .bottomBar { buttons }
        .containerBackground(for: .navigation) {
            (model.stale ? WatchGlow.none : failure == nil ? .needsYou : .failed).background
        }
    }

    @ViewBuilder private var buttons: some View {
        if model.stale || model.phone == .connecting {
            RetryButton()
        } else if model.exchange?.state == .sending {
            BusyBar(title: "Sending")
        } else if !model.canAnswer(request) {
            if model.reading { BusyBar(title: "Checking") } else { RetryButton(machineID: request.machineID) }
        } else {
            Button {
                Task { await model.decide(.deny, on: request) }
            } label: {
                WatchIcon(name: "x", size: 19).foregroundStyle(WatchStyle.errorText)
            }
            .buttonStyle(.watch(.round))
            .accessibilityLabel(Text("Deny"))
            if request.approval?.complete != true {
                ShowOnPhoneButton(request: request, title: "On iPhone")
            } else if seenEnd {
                HoldToAllowButton(subject: "\(request.id):\(request.revision ?? "")") {
                    Task { await model.decide(.allow, on: request) }
                } confirm: {
                    navigation.path.append(.confirm(request.id))
                }
            } else {
                Button {
                    withAnimation { position.scrollTo(y: offset + 110) }
                } label: {
                    IconLabel("Read on", icon: "chevron-down").foregroundStyle(WatchStyle.muted)
                }
                .buttonStyle(.watch())
            }
        }
    }
}

private struct ScrollReading: Equatable {
    let offset: CGFloat
    let atEnd: Bool

    init(_ geometry: ScrollGeometry) {
        offset = geometry.contentOffset.y + geometry.contentInsets.top
        let laidOut = geometry.contentSize.height > 0 && geometry.containerSize.height > 0
        let bottom = geometry.contentOffset.y + geometry.containerSize.height - geometry.contentInsets.bottom
        atEnd = laidOut && bottom >= geometry.contentSize.height - 2
    }
}

/// The command or the lines that change, as the machine sent them.
struct ApprovalText: View {
    let approval: WatchApproval

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let path = approval.path { Text(verbatim: path).foregroundStyle(WatchStyle.muted) }
            if let command = approval.command {
                Text(verbatim: command.keepingFlags).accessibilityLabel(Text(verbatim: command))
            }
            if let diff = approval.diff {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(
                        Array(diff.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset
                    ) { _, line in
                        Text(verbatim: String(line).keepingFlags)
                            .foregroundStyle(line.hasPrefix("+") ? WatchStyle.done : WatchStyle.errorText)
                            .accessibilityLabel(
                                line.hasPrefix("+")
                                    ? Text("Adds \(String(line.dropFirst()))")
                                    : Text("Removes \(String(line.dropFirst()))"))
                    }
                }
            }
            if approval.command == nil, approval.diff == nil, approval.path == nil {
                Text(verbatim: [approval.tool, approval.subject].compactMap { $0 }.joined(separator: " "))
            }
            if let reason = approval.reason { Text(verbatim: reason) }
            if !approval.complete { Text("The rest is on the machine").foregroundStyle(WatchStyle.muted) }
        }
        .font(.system(size: 13, design: .monospaced))
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9).padding(.vertical, 7)
        .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
    }
}

extension String {
    /// Joined after each hyphen, so a line never ends between `--` and the name of a flag.
    fileprivate var keepingFlags: String { replacingOccurrences(of: "-", with: "-\u{2060}") }
}

/// A tap and a confirmation, for who cannot hold. Allow stands under the whole command, so it is reached through it.
struct ConfirmPage: View {
    let id: String
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    var body: some View {
        ScrollView {
            if let request = model.request(id), let approval = request.approval {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: request.wants).font(.headline).padding(.horizontal, 9)
                    ApprovalText(approval: approval)
                    Button("Allow") {
                        navigation.path = [.request(id)]
                        Task { await model.decide(.allow, on: request) }
                    }
                    .buttonStyle(.watch(.blue))
                    .disabled(!model.canAnswer(request))
                    Button("Cancel") { navigation.path = [.request(id)] }.buttonStyle(.watch())
                }
                .padding(.horizontal, 6)
            }
        }
        .containerBackground(for: .navigation) { WatchGlow.needsYou.background }
        .navigationTitle("Allow?")
        // The page of the request says that it was answered elsewhere.
        .onChange(of: model.request(id) == nil, initial: true) { _, gone in
            if gone { navigation.path = [.request(id)] }
        }
    }
}

private struct QuestionContent: View {
    let request: WatchRequest
    let failure: WatchExchange.Failure?
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation
    @State private var picked: Set<String> = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                VStack(alignment: .leading, spacing: 0) {
                    if model.stale { StaleBanner().padding(.bottom, 6) }
                    if let failure { FailureNote(failure: failure) }
                    AgentLine(provider: request.provider, title: request.title)
                    Text(verbatim: request.wants).font(.headline).padding(.top, 2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 9).padding(.bottom, 4)
                if let question = request.question, !model.stale {
                    ForEach(question.choices, id: \.self) { choice in
                        ChoiceRow(title: choice, picked: picked.contains(choice)) { pick(choice, in: question) }
                    }
                    SpeakRow(
                        title: question.choices.isEmpty ? "Answer" : "Something else", line: "Dictate or type"
                    ) { text in
                        navigation.path.append(.compose(.question(id: request.id, title: request.title), text))
                    }
                }
            }
            .padding(.horizontal, 3)
        }
        .bottomBar(shown: !choosing) {
            if model.stale || model.phone == .connecting {
                RetryButton()
            } else if model.exchange?.state == .sending {
                BusyBar(title: "Sending")
            } else if !model.canAnswer(request) {
                if model.reading { BusyBar(title: "Checking") } else { RetryButton(machineID: request.machineID) }
            } else if let answer = request.question?.answer(picking: picked) {
                Button("Send") { Task { await model.answer(answer, to: request) } }
                    .buttonStyle(.watch(.blue)).handGestureShortcut(.primaryAction)
            }
        }
        .containerBackground(for: .navigation) {
            (model.stale ? WatchGlow.none : failure == nil ? .needsYou : .failed).background
        }
        .onChange(of: request.revision) { picked = [] }
    }

    /// Whether the page only waits for a choice, which needs no button.
    private var choosing: Bool { model.canAnswer(request) && picked.isEmpty }

    private func pick(_ choice: String, in question: WatchQuestion) {
        if picked.contains(choice) {
            picked.remove(choice)
        } else if question.several {
            picked.insert(choice)
        } else {
            picked = [choice]
        }
    }
}

struct ChoiceRow: View {
    let title: String
    var picked = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text(verbatim: title).frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                if picked { WatchIcon(name: "check") }
            }
            .padding(.horizontal, WatchStyle.margin).padding(.vertical, 8)
            .frame(minHeight: 46)
            .background(
                picked ? WatchStyle.hold : WatchStyle.row, in: RoundedRectangle(cornerRadius: 19, style: .continuous)
            )
            .overlay {
                if picked {
                    RoundedRectangle(cornerRadius: 19, style: .continuous).strokeBorder(
                        WatchStyle.accent, lineWidth: 1.5)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

/// Opens the dictation and the keyboard of the system.
struct SpeakRow: View {
    let title: LocalizedStringKey
    let line: LocalizedStringKey
    let submit: (String) -> Void

    var body: some View {
        TextFieldLink(prompt: Text(title)) {
            HStack(spacing: 8) {
                WatchIcon(name: "mic").frame(width: 18)
                VStack(alignment: .leading, spacing: 0) {
                    Text(title)
                    Text(line).font(.caption2).foregroundStyle(WatchStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, WatchStyle.margin).padding(.vertical, 7)
            .frame(minHeight: 54)
            .background(WatchStyle.row, in: RoundedRectangle(cornerRadius: 19, style: .continuous))
        } onSubmit: {
            submit($0)
        }
        .buttonStyle(.plain)
    }
}
