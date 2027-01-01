import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One line `fs.grep` found, where the hit sits in it counted in UTF-16 as the machine counts.
struct FileGrepHit: Identifiable, Equatable {
    let line: Int
    let column: Int
    let length: Int
    let text: String

    var id: String { "\(line):\(column)" }

    var parts: (before: String, match: String, after: String) {
        let utf16 = text.utf16
        let start = utf16.index(utf16.startIndex, offsetBy: min(column, utf16.count), limitedBy: utf16.endIndex)
        let end = start.flatMap { utf16.index($0, offsetBy: length, limitedBy: utf16.endIndex) }
        guard let start, let end, let lower = String.Index(start, within: text),
            let upper = String.Index(end, within: text)
        else {
            return (text, "", "")
        }
        return (String(text[..<lower]), String(text[lower..<upper]), String(text[upper...]))
    }
}

struct FileGrepGroup: Identifiable, Equatable {
    let path: String
    let hits: [FileGrepHit]

    var id: String { path }
}

@MainActor @Observable final class FileGrepModel {
    let cwd: String
    var query = ""
    var caseSensitive = false
    var wholeWord = false
    var regex = false
    private(set) var groups: [FileGrepGroup] = []
    private(set) var fileCount = 0
    private(set) var truncated = false
    private(set) var searching = false
    /// The query the results answer, which the field has moved on from while a search runs.
    private(set) var answered: String?
    var problem: String?
    private var generation = 0

    init(cwd: String) {
        self.cwd = cwd
    }

    var options: String { "\(caseSensitive)\(wholeWord)\(regex)" }
    var hitCount: Int { groups.reduce(0) { $0 + $1.hits.count } }

    static func group(_ matches: [FsGrepMatch]) -> [FileGrepGroup] {
        var order: [String] = []
        var hits: [String: [FileGrepHit]] = [:]
        for match in matches {
            if hits[match.path] == nil { order.append(match.path) }
            hits[match.path, default: []].append(
                FileGrepHit(
                    line: Int(match.line), column: Int(match.column), length: Int(match.length), text: match.text))
        }
        return order.map { FileGrepGroup(path: $0, hits: hits[$0] ?? []) }
    }

    func search(client: any MachineRequesting) async {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        generation += 1
        let mine = generation
        guard !needle.isEmpty else {
            groups = []
            answered = nil
            problem = nil
            searching = false
            return
        }
        searching = true
        defer { if mine == generation { searching = false } }
        let searchID = UUID().uuidString
        var payload: [String: JSONValue] = [
            "cwd": .string(cwd), "query": .string(needle), "searchId": .string(searchID),
        ]
        if caseSensitive { payload["caseSensitive"] = .bool(true) }
        if wholeWord { payload["wholeWord"] = .bool(true) }
        if regex { payload["regex"] = .bool(true) }
        do {
            let answer = try await client.request(.fsGrep, payload: .object(payload)).decoded(as: FsGrepResult.self)
            guard mine == generation else { return }
            groups = Self.group(answer.matches)
            fileCount = Int(answer.files)
            truncated = answer.truncated
            answered = needle
            problem = nil
        } catch is CancellationError {
            stop(searchID, client: client)
        } catch {
            if case MachineClientError.timeout = error { stop(searchID, client: client) }
            guard mine == generation else { return }
            groups = []
            answered = needle
            problem = error.localizedDescription
        }
    }

    /// Has the machine end a search nobody waits for any more. The task that asked is cancelled by now, so this goes
    /// out from one of its own; a machine too old to know the request searches to the end.
    private func stop(_ searchID: String, client: any MachineRequesting) {
        guard client.machineAnswers(.fsGrepCancel) else { return }
        Task { _ = try? await client.request(.fsGrepCancel, payload: .object(["searchId": .string(searchID)])) }
    }
}

struct FileGrepPage: View {
    let client: any MachineRequesting
    var project: FilesProject?
    @State private var model: FileGrepModel
    @State private var opened: FileGrepTarget?
    @State private var folded: Set<String> = []

    init(client: any MachineRequesting, cwd: String, project: FilesProject?, query: String = "") {
        self.client = client
        self.project = project
        let model = FileGrepModel(cwd: cwd)
        model.query = query
        _model = State(initialValue: model)
    }

    var body: some View {
        PageList {
            field
            if model.searching {
                HStack(spacing: 10) {
                    Spinner(size: 14, label: String(localized: "Searching")).foregroundStyle(MobileStyle.statusRunning)
                    Text("Searching").font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                .padding(.horizontal, PageMetrics.margin)
                .pageListLoose()
            }
            if let problem = model.problem {
                PageNote(text: problem)
            }
            if let answered = model.answered, model.groups.isEmpty, model.problem == nil, !model.searching {
                ContentUnavailableView(String(localized: "Nothing matches \(answered)"), lucideIcon: "file-search")
                    .pageListLoose()
            } else if model.answered == nil && !model.searching {
                ContentUnavailableView(
                    String(localized: "Find in files"), lucideIcon: "file-search",
                    description: Text(
                        "Searches the text of every file under \((model.cwd as NSString).lastPathComponent).")
                )
                .pageListLoose()
            }
            if !model.groups.isEmpty {
                PageSection(summary)
            }
            ForEach(model.groups) { group in
                groupRow(group)
                if !folded.contains(group.path) {
                    ForEach(group.hits) { hit in
                        hitRow(hit, in: group)
                    }
                }
            }
        }
        .navigationTitle("Find in files")
        .modifier(PhoneSubtitle(text: project?.workspace.title))
        .navigationBarTitleDisplayMode(.inline)
        .contentDestination(item: $opened) { target in
            FileContentPage(client: client, path: target.path, initialLine: target.line, project: project)
        }
        .task(id: model.query + model.options) {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            await model.search(client: client)
        }
    }

    /// The query with its switches inside it, as the design's field: match case, whole word and regular expression.
    private var field: some View {
        HStack(spacing: MobileSpacing.small) {
            LucideIcon(name: "search", size: 16).foregroundStyle(MobileStyle.muted)
            TextField(String(localized: "Find in files"), text: $model.query)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            option("Aa", label: String(localized: "Match case"), isOn: $model.caseSensitive)
            option("ab", label: String(localized: "Whole word"), isOn: $model.wholeWord)
            option(".*", label: String(localized: "Regular expression"), isOn: $model.regex)
        }
        .padding(.leading, 14)
        .padding(.trailing, MobileSpacing.small)
        .frame(minHeight: 44)
        .background(MobileStyle.fill, in: .capsule)
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }

    private func option(_ glyph: String, label: String, isOn: Binding<Bool>) -> some View {
        Button {
            isOn.wrappedValue.toggle()
        } label: {
            Text(verbatim: glyph)
                .font(.caption.monospaced().weight(.semibold))
                .foregroundStyle(isOn.wrappedValue ? MobileStyle.surface : MobileStyle.muted)
                .padding(.horizontal, 7)
                .frame(minHeight: 24)
                .background(
                    isOn.wrappedValue ? MobileStyle.text : MobileStyle.fill, in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(isOn.wrappedValue ? .isSelected : [])
    }

    /// A file of the results, which folds its lines away.
    private func groupRow(_ group: FileGrepGroup) -> some View {
        let isFolded = folded.contains(group.path)
        return Button {
            if isFolded { folded.remove(group.path) } else { folded.insert(group.path) }
        } label: {
            PageRow(title: (group.path as NSString).lastPathComponent) {
                HStack(spacing: MobileSpacing.small) {
                    LucideIcon(name: isFolded ? "chevron-right" : "chevron-down", size: 14)
                        .foregroundStyle(MobileStyle.faint)
                    FileIcon(path: group.path, size: 16)
                }
            } trailing: {
                Text(group.hits.count, format: .number).font(.footnote).foregroundStyle(MobileStyle.faint)
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint(Text((group.path as NSString).deletingLastPathComponent))
        .contextMenu {
            Button(String(localized: "Copy path"), lucideIcon: "copy") {
                UIPasteboard.general.string = absolute(group.path)
            }
        }
    }

    private func hitRow(_ hit: FileGrepHit, in group: FileGrepGroup) -> some View {
        Button {
            opened = FileGrepTarget(path: absolute(group.path), line: hit.line)
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("\(hit.line)").font(.footnote.monospacedDigit()).foregroundStyle(MobileStyle.faint)
                    .frame(minWidth: 32, alignment: .trailing)
                Text(highlighted(hit)).font(.system(.footnote, design: .monospaced)).lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.leading, PageMetrics.margin + 16)
            .padding(.trailing, PageMetrics.margin)
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .markedBeside(FileGrepTarget(path: absolute(group.path), line: hit.line))
        .listRowSeparator(.hidden)
    }

    private var summary: String {
        let hits = model.hitCount
        let files = model.fileCount
        return model.truncated
            ? String(localized: "The first \(hits) matches in \(files) files. Narrow the search for the rest.")
            : String(localized: "\(hits) matches in \(files) files")
    }

    private func absolute(_ path: String) -> String {
        path.hasPrefix("/") ? path : model.cwd + "/" + path
    }

    private func highlighted(_ hit: FileGrepHit) -> AttributedString {
        let parts = hit.parts
        // The indent says nothing in a list of lines from different depths.
        var result = AttributedString(String(parts.before.drop(while: \.isWhitespace)))
        var match = AttributedString(parts.match)
        match.backgroundColor = MobileStyle.statusNeedsYou.opacity(0.3)
        result += match
        result += AttributedString(parts.after)
        return result
    }
}

private struct FileGrepTarget: Hashable, Identifiable {
    let path: String
    let line: Int

    var id: String { "\(path):\(line)" }
}
