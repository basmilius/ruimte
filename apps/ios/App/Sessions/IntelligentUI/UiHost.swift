import Foundation
import Observation
import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI

/// What the screen around a block lends it. Left out, a link stays a chip that opens nothing and every block reads as
/// disconnected, so its choices stay closed and nothing is read live.
struct UiHost {
    /// The project a link must lie in before it opens; `UiLinkDestination.parse` checks it against the daemon's reading.
    var projectID: String?
    /// Whether a link to a node opens in whichever project it stands.
    var nodesAnywhere = false
    var connected = false
    /// Whether a block may ask the machine at all. Where it may not, its readings stay those of the reply.
    var asks = true
    /// Whether the machine answers `ui.diff`; without it an open Diff stays the chip it is.
    var readsDiffs = false
    /// Opens a file, diff, commit or node the daemon resolved again at the tap.
    var open: (@MainActor (UiLinkDestination) -> Void)?
}

extension EnvironmentValues {
    @Entry var uiHost = UiHost()
}

/// Keeps the model of a block alive while its row scrolls out and back, so local input, a pending choice and its
/// live readings survive cell reuse. It keeps the 64 used last, as the desktop does.
@MainActor final class UiBlockModelCache {
    private let make: @MainActor (_ itemID: String, _ block: JSONValue) -> UiBlockModel
    private var models = UiRecentlyUsed<UiBlockModel>(limit: 64)

    init(make: @escaping @MainActor (_ itemID: String, _ block: JSONValue) -> UiBlockModel) {
        self.make = make
    }

    func model(itemID: String, block: JSONValue) -> UiBlockModel {
        let (model, evicted) = models.value("\(itemID)\n\(block["id"]?.stringValue ?? "")") { make(itemID, block) }
        evicted.forEach { $0.stop() }
        return model
    }
}

/// What a person opened or picked in a block that only this screen needs: the tab that is open, the sections they
/// folded, a table shown whole. Kept beside the model by the block's key, so a reused row draws it the same.
@MainActor @Observable final class UiBlockLocal {
    private var flags: [String: Bool] = [:]
    private var picks: [String: String] = [:]

    func flag(_ key: String) -> Bool? { flags[key] }
    func setFlag(_ key: String, _ value: Bool) { flags[key] = value }
    func pick(_ key: String) -> String? { picks[key] }
    func setPick(_ key: String, _ value: String) { picks[key] = value }

    private static var cache = UiRecentlyUsed<UiBlockLocal>(limit: 64)

    static func shared(_ key: String) -> UiBlockLocal { cache.value(key) { UiBlockLocal() }.value }
}

/// The `limit` values used last, by key; the one used longest ago goes first.
struct UiRecentlyUsed<Value> {
    let limit: Int
    private var values: [String: Value] = [:]
    private var order: [String] = []

    init(limit: Int) {
        self.limit = limit
    }

    /// The value under `key`, made when there is none, and the values that made room for it.
    mutating func value(_ key: String, make: () -> Value) -> (value: Value, evicted: [Value]) {
        order.removeAll { $0 == key }
        order.append(key)
        if let value = values[key] { return (value, []) }
        let value = make()
        values[key] = value
        var evicted: [Value] = []
        while order.count > limit {
            if let gone = values.removeValue(forKey: order.removeFirst()) { evicted.append(gone) }
        }
        return (value, evicted)
    }
}

/// What every renderer of one block knows besides its node.
@MainActor struct UiRenderContext {
    let model: UiBlockModel
    let local: UiBlockLocal
    let host: UiHost
    /// The `$text` nodes the agent wrote out, which read as inline Markdown.
    let written: Set<String>
    let layout: UiBlockLayout
    let catalogVersion: Int?
    /// The open Diffs of the block whose change the machine is asked for; one past these stays a chip.
    var openDiffs: Set<String> = []

    /// Until the last compile nothing in the block can be chosen or changed.
    var streaming: Bool { !model.complete }
    /// While the block streams or reads live data, a running step spins; in a still block it is a dot.
    var live: Bool {
        streaming
            || host.asks
                && UiLiveStatus.of(
                    block: model.block, order: model.queryNames, readings: model.readings, reading: model.reading,
                    lastReadAt: model.lastReadAt
                )
                .map { $0.state != .refused } == true
    }

    /// Where nothing is read again, a new input of a query would stand over the data of the old one.
    private func outdates(_ node: UiNode) -> Bool { !host.asks && model.changesQuery(sourceID: node.sourceID) }

    /// An input changes only through its binding, once its own node closed and nothing was chosen yet.
    func editable(_ node: UiNode) -> Bool {
        node.bindings["value"] != nil && node.complete && model.complete && model.answer == nil && !model.sending
            && !outdates(node)
    }

    /// A Button runs its action under the same rules as an input, unless the agent disabled it.
    func runnable(_ node: UiNode) -> Bool {
        node.type == "Button" && node.bool("disabled") != true && node.complete && model.complete
            && model.answer == nil && !model.sending && !outdates(node)
    }

    func change(_ node: UiNode, to value: JSONValue) {
        guard editable(node) else { return }
        Task { await model.change(nodeID: node.id, prop: "value", value: value) }
    }

    /// Waits until the change is applied, so a control can let go of what it showed meanwhile.
    func apply(_ node: UiNode, _ value: JSONValue) async {
        guard editable(node) else { return }
        await model.change(nodeID: node.id, prop: "value", value: value)
    }

    /// Adds `item` to a Checklist's values or takes it out, against the values the changes before it left.
    func toggle(_ node: UiNode, item: JSONValue) {
        guard editable(node) else { return }
        Task {
            await model.change(nodeID: node.id, prop: "value") { current in
                let values = current?.arrayValue ?? []
                return .array(values.contains(item) ? values.filter { $0 != item } : values + [item])
            }
        }
    }

    func run(_ node: UiNode) {
        guard runnable(node) else { return }
        Task { await model.act(nodeID: node.id) }
    }
}
