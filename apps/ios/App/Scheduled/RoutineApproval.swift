import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

enum RoutineAnswer {
    case approve, decline
}

enum RoutineApproval {
    enum Card: Equatable {
        case waiting
        /// A no stands until the routine changes, and approving it is the way back.
        case declined
        /// The routine is another one than the person read, so it takes no answer until they read it again.
        case changed
    }

    /// `read` is the digest of the routine as the person has it in front of them.
    static func card(_ entry: RoutineEntry, read: String?) -> Card? {
        guard !entry.approved || entry.isDeclined else { return nil }
        if let read, read != entry.digest { return .changed }
        return entry.isDeclined ? .declined : .waiting
    }

    /// Answers for the routine as `entry` has it, and says whether the machine took it: false when the routine changed.
    @MainActor static func send(_ answer: RoutineAnswer, for entry: RoutineEntry, to client: any MachineRequesting)
        async throws -> Bool
    {
        let payload: JSONValue = .object([
            "projectId": .string(entry.projectId), "routineId": .string(entry.id), "digest": .string(entry.digest),
        ])
        do {
            _ = try await client.request(answer == .approve ? .routineApprove : .routineDecline, payload: payload)
            return true
        } catch MachineClientError.server(code: "digest-stale", _) {
            return false
        }
    }

    /// Where the routine as it stands came from.
    static func origin(_ entry: RoutineEntry) -> String {
        guard let madeBy = entry.madeBy else {
            return entry.shared
                ? String(localized: "Added through the project file") : String(localized: "Changed outside Ruimte")
        }
        let title = VisibleText.of(madeBy.title)
        // The daemon's `isExternalActor`: an external MCP client, which has no chat.
        if madeBy.chatId.hasPrefix("external-") {
            return String(localized: "Added by \(title)", comment: "%@ is the name of an external MCP client")
        }
        return String(localized: "Added by an agent in \"\(title)\"", comment: "%@ is the title of a chat")
    }

    /// The model with every option that is set, in the catalog's words where it knows them.
    static func model(_ selection: AgentRoutineSelection, in models: [ProviderModel]) -> String {
        let known = models.first { $0.slug == selection.model }
        let options = selection.options.sorted { $0.key < $1.key }.compactMap { id, value -> String? in
            switch known?.options.first(where: { $0.id == id }) {
            case .boolean(let option) where value.boolValue != nil:
                return value.boolValue == true ? option.label : nil
            case .select(let option):
                return option.choices.first { $0.id == value.stringValue }?.label ?? value.stringValue
            default:
                if value.boolValue == false { return nil }
                return value.boolValue == true ? id : value.stringValue ?? value.numberValue.map { "\(id) \($0)" }
            }
        }
        return ([ModelName.of(selection.model, in: models)] + options).joined(separator: " · ")
    }

    /// What the prompt was given besides its text; it opens to the run, so a yes covers it.
    static func picked(_ picked: AgentRoutinePicked) -> String? {
        let names =
            (picked.mentions ?? []).map { "@\($0)" } + (picked.skills ?? []).map { "$\($0)" }
            + ((picked.chats ?? []) + (picked.references ?? [])).map { "#\($0)" }
        return names.isEmpty ? nil : VisibleText.of(names.joined(separator: "\n"))
    }

    /// A long text in pieces that follow each other without a gap, since one `Text` taller than a layer may be is
    /// not drawn whole.
    static func pieces(_ text: String, characters: Int = 2_000, lines: Int = 60) -> [String] {
        var pieces: [String] = []
        var piece: [Substring] = []
        var count = 0
        func close() {
            guard !piece.isEmpty else { return }
            pieces.append(piece.joined(separator: "\n"))
            piece = []
            count = 0
        }
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            var rest = line
            while rest.count > characters {
                close()
                let head = rest.prefix(characters)
                pieces.append(String(head))
                rest = rest[head.endIndex...]
            }
            if piece.count == lines || count + rest.count > characters { close() }
            piece.append(rest)
            count += rest.count
        }
        close()
        return pieces
    }
}

extension RoutineEntry {
    /// `isDeclined` in `packages/contracts`: a no holds only for the routine as it stood.
    var isDeclined: Bool { local.declined == digest }
    var waitsForApproval: Bool { !approved && !isDeclined }
}

/// The answer to a routine that waits, under everything a yes covers.
struct RoutineApprovalCard: View {
    let entry: RoutineEntry
    let card: RoutineApproval.Card
    let machineName: String
    let connected: Bool
    let working: Bool
    let answer: (RoutineAnswer) -> Void
    let readAgain: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            VStack(alignment: .leading, spacing: MobileSpacing.small) {
                Text(heading).font(.headline).foregroundStyle(MobileStyle.text).accessibilityAddTraits(.isHeader)
                Text(verbatim: RoutineApproval.origin(entry)).font(.footnote).foregroundStyle(MobileStyle.muted)
                if case .agent(let routine) = entry.routine, routine.mode == "full-access" {
                    warning(
                        String(localized: "The agent can act without asking for approval."),
                        icon: ChatRuntimeMode.icon(routine.mode))
                }
                switch card {
                case .waiting:
                    Text("A change to the routine asks again.").font(.caption).foregroundStyle(MobileStyle.muted)
                case .declined:
                    Text("It does not run unless you approve it.").font(.caption).foregroundStyle(MobileStyle.muted)
                case .changed:
                    warning(
                        String(
                            localized: "This routine changed while you had it open. Read it again before you answer."),
                        icon: "triangle-alert")
                }
                if !connected {
                    Text("\(machineName) is not connected.").font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: MobileSpacing.small) {
                if card == .changed {
                    Button("Read it again", action: readAgain)
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .accessibilityIdentifier("routine.readAgain")
                } else {
                    Button("Approve") { answer(.approve) }
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .disabled(!connected || working)
                        .accessibilityIdentifier("routine.approve")
                    if card == .waiting {
                        Button("Decline") { answer(.decline) }
                            .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                            .disabled(!connected || working)
                            .accessibilityIdentifier("routine.decline")
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(MobileSpacing.large)
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .overlay(
            RoundedRectangle(cornerRadius: MobileMetrics.cardRadius)
                .strokeBorder(card == .declined ? MobileStyle.hairline : MobileStyle.statusNeedsYou.opacity(0.7))
        )
        .padding(.horizontal, MobileSpacing.large)
        .padding(.top, MobileSpacing.medium)
        .pageListLoose()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("routine.approval")
    }

    private var heading: String {
        if card == .declined { return String(localized: "You declined this routine") }
        return String(
            localized: "Run \(VisibleText.of(entry.title)) on \(machineName)?",
            comment: "A routine's title, then the name of a machine")
    }

    private func warning(_ text: String, icon: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(lucide: icon, size: 14).accessibilityHidden(true)
            Text(verbatim: text)
        }
        .font(.footnote).foregroundStyle(MobileStyle.statusNeedsYou)
    }
}
