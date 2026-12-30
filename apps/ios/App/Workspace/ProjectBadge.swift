import RuimtePulsar
import RuimteShared
import SwiftUI

/// A machine's name over its projects, with its round trip while it answers and since when it is gone once it does not.
struct ProjectMachineHeading: View {
    let machine: Machine
    let session: SharedMachineSession
    let reach: MachineLinkState
    @ScaledMetric(relativeTo: .subheadline) private var glyph = 14.0

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.small) {
            LucideIcon(name: session.icons.icon?.value ?? machine.icon?.value ?? "server", size: glyph)
                .foregroundStyle(MobileStyle.muted)
                .centeredOnFirstLine(of: .subheadline)
                .accessibilityHidden(true)
            Text(verbatim: machine.name).font(.subheadline.weight(.semibold))
                .foregroundStyle(reach == .offline ? MobileStyle.muted : MobileStyle.text)
                .lineLimit(1).truncationMode(.tail)
            Spacer(minLength: MobileSpacing.small)
            HStack(spacing: 6) {
                Circle().fill(reach == .offline || reach == .connecting ? MobileStyle.faint : MobileStyle.positive)
                    .frame(width: 7, height: 7)
                Text(verbatim: state).monospacedDigit().lineLimit(1)
            }
            .font(.footnote)
            .foregroundStyle(MobileStyle.muted)
        }
        .padding(.top, MobileSpacing.small)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .task(id: reach) {
            if case .connected = reach { await session.endpoint.followLatency() }
        }
    }

    private var state: String {
        ProjectMachineHeading.state(reach: reach, latency: session.endpoint.latency, lastSeen: session.lastSeen)
    }

    static func state(reach: MachineLinkState, latency: Int?, lastSeen: Date?, now: Date = .now) -> String {
        switch reach {
        case .connected(let relayed):
            guard let latency else { return relayed ? String(localized: "via relay") : String(localized: "Connected") }
            let time = String(localized: "\(latency) ms", comment: "A round trip to a machine in milliseconds")
            return relayed
                ? String(localized: "via relay · \(time)", comment: "%@ is a round trip, such as 12 ms") : time
        case .connecting:
            return String(localized: "Connecting")
        case .offline:
            guard let lastSeen else { return String(localized: "Offline") }
            return String(
                localized: "Offline since \(Format.moment(lastSeen, now: now))",
                comment: "%@ is when the machine was last connected, such as 06:12")
        }
    }
}

/// A project's mark at the size of a list row: its initial on its own color, the symbol picked for it, or the image
/// its folder declares.
struct ProjectBadge: View {
    let summary: ProjectSummary
    let session: SharedMachineSession
    var chats = false
    var size: CGFloat = 26
    /// Without the tile, the mark stands in a list's icon column as the other rows' icons do.
    var tile = true

    var body: some View {
        if tile { tiled } else { bare }
    }

    private var bare: some View {
        Group {
            if chats {
                Image(lucide: "messages-square", size: size)
            } else if case .image = summary.icon {
                ProjectArtwork(session: session, project: summary, size: size, inset: 0)
            } else if case .lucide(let icon) = summary.icon {
                Image(lucide: icon.value, size: size).foregroundStyle(projectColor)
            } else {
                Text(summary.initial)
                    .font(.system(size: (size * 0.8).rounded(), weight: .bold))
                    .foregroundStyle(Color(projectHex: summary.color) ?? MobileStyle.accent)
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(MobileStyle.text)
        .accessibilityHidden(true)
    }

    private var tiled: some View {
        let corner = (size * 0.27).rounded()
        return Group {
            // An icon or picture stands on the page as it is; only a letter has a ground of its own.
            if chats {
                LucideIcon(name: "messages-square", size: (size * 0.7).rounded())
                    .frame(width: size, height: size)
            } else if case .image = summary.icon {
                ProjectArtwork(session: session, project: summary, size: size, inset: 0)
            } else if case .lucide(let icon) = summary.icon {
                LucideIcon(name: icon.value, size: (size * 0.7).rounded())
                    .foregroundStyle(projectColor)
                    .frame(width: size, height: size)
            } else {
                Text(summary.initial)
                    .font(.system(size: (size * 0.5).rounded(), weight: .bold)).foregroundStyle(.white)
                    .frame(width: size, height: size)
                    .background(
                        Color(projectHex: summary.color) ?? MobileStyle.accent, in: .rect(cornerRadius: corner))
            }
        }
        .foregroundStyle(MobileStyle.text)
        .accessibilityHidden(true)
    }

    private var projectColor: Color { Color(projectHex: summary.color) ?? MobileStyle.text }
}

extension ProjectSummary {
    /// The letter a project without a symbol or picture shows: the one picked for it, else the first of its name.
    var initial: String {
        if case .initial(let icon) = icon, !icon.value.isEmpty { return icon.value }
        return String(name.prefix(1)).uppercased()
    }
}
