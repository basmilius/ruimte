import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
@preconcurrency import SwiftTerm

/// The last lines of each terminal on a canvas, as the desktop's node shows its screen: every shell the machine knows
/// is followed (`session.attach` with `follow`, so nothing resizes) into a terminal kept off screen, whose text the
/// cards draw.
@MainActor @Observable
final class CanvasTerminalPreviews {
    /// The screen of each followed terminal as lines of text, without the empty rows under the last one. Not observed,
    /// so output four times a second reaches the cards through `changed` instead of the whole canvas page.
    @ObservationIgnored private(set) var lines: [String: [String]] = [:]
    /// Called with every screen and the terminals whose screen moved or went.
    @ObservationIgnored var changed: (@MainActor (_ screens: [String: [String]], _ ids: Set<String>) -> Void)?
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private var followed: [String: Followed] = [:]
    @ObservationIgnored private var pending = Set<String>()
    @ObservationIgnored private var cancelPublish: (() -> Void)?
    @ObservationIgnored private let scheduler: any TransportScheduling
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.sessionOutput, as: SessionOutputEvent.self) { [weak self] event in
                self?.feed(event.sessionId, event.data, reset: false)
            },
            .apply(.sessionResync, as: SessionResyncEvent.self) { [weak self] event in
                self?.feed(event.sessionId, event.screen, reset: true)
            },
        ],
        read: { [weak self] in await self?.attachAll() })

    /// A preview needs no more rows than a card shows, nor a long scrollback.
    private static let keptLines = 40

    private final class Followed {
        let terminal: Terminal
        let delegate = Quiet()
        let attachment: MachineAttachment
        /// Output before the screen arrives belongs to the screen, which holds it already.
        var attached = false

        init(attachment: MachineAttachment) {
            self.attachment = attachment
            terminal = Terminal(delegate: delegate, options: TerminalOptions(cols: 80, rows: 24, scrollback: 0))
        }
    }

    /// The terminal answers nothing back: the shell is the machine's, and this only reads its screen.
    private final class Quiet: TerminalDelegate {
        func send(source: Terminal, data: ArraySlice<UInt8>) {}
    }

    init(client: any MachineRequesting, scheduler: any TransportScheduling = TaskTransportScheduler()) {
        self.client = client
        self.scheduler = scheduler
    }
    isolated deinit { stopAll() }

    /// Follows these sessions and lets go of the rest.
    func follow(_ ids: Set<String>) {
        let gone = Set(followed.keys).subtracting(ids)
        for id in gone {
            let attachment = followed.removeValue(forKey: id)?.attachment
            lines[id] = nil
            Task { await attachment?.release() }
        }
        if !gone.isEmpty { changed?(lines, gone) }
        let added = ids.subtracting(followed.keys)
        for id in added {
            followed[id] = Followed(attachment: client.acquireAttachment(.session, id: id))
        }
        if ids.isEmpty {
            live.stop()
            return
        }
        if !live.isStarted {
            live.start()
        } else if !added.isEmpty {
            Task { await attach(Array(added)) }
        }
    }

    func stopAll() {
        follow([])
        cancelPublish?()
        cancelPublish = nil
        pending.removeAll()
    }

    private func attachAll() async {
        await attach(Array(followed.keys))
    }

    private func attach(_ ids: [String]) async {
        for id in ids {
            guard let entry = followed[id] else { continue }
            entry.attached = false
            let payload: JSONValue = .object(["sessionId": .string(id), "follow": .bool(true)])
            guard let result = try? await entry.attachment.snapshot(payload: payload),
                let screen = try? result.decoded(as: SessionAttachResult.self), followed[id] === entry
            else { continue }
            let emulator = entry.terminal
            emulator.resize(cols: max(1, Int(screen.cols)), rows: max(1, Int(screen.rows)))
            emulator.resetToInitialState()
            emulator.feed(text: screen.screen)
            entry.attached = true
            publish(id)
        }
    }

    private func feed(_ id: String, _ text: String, reset: Bool) {
        guard let entry = followed[id], entry.attached else { return }
        if reset { entry.terminal.resetToInitialState() }
        entry.terminal.feed(text: text)
        publish(id)
    }

    /// Output comes in bursts; the cards read the screen at most four times a second.
    private func publish(_ id: String) {
        pending.insert(id)
        guard cancelPublish == nil else { return }
        cancelPublish = scheduler.after(milliseconds: 250) { [weak self] in
            guard let self else { return }
            cancelPublish = nil
            let ids = pending
            pending.removeAll()
            var moved = Set<String>()
            for id in ids {
                guard let entry = followed[id] else { continue }
                let read = Self.text(of: entry.terminal)
                if lines[id] != read {
                    lines[id] = read
                    moved.insert(id)
                }
            }
            if !moved.isEmpty { changed?(lines, moved) }
        }
    }

    /// The rows of the screen down to the last that holds text.
    static func text(of terminal: Terminal) -> [String] {
        var rows = (0..<terminal.rows).map { row in
            terminal.getLine(row: row)?.translateToString(trimRight: true) ?? ""
        }
        while rows.last?.isEmpty == true { rows.removeLast() }
        return Array(rows.suffix(keptLines))
    }
}
