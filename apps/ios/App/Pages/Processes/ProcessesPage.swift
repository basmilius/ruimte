import Charts
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What runs on a machine: CPU and memory of the machine against the share of Ruimte, then per project a group per
/// node with the processes under it, and what belongs to no project under Machine tasks. A warning sits under the
/// group it is about, with the button that fits. Long-press a node's group or a process to signal it; Force quit asks
/// first, as on the desktop.
struct ProcessesPage: View {
    /// Node titles by id, for the project this page was opened from; a machine's own page knows none.
    let titles: [String: String]
    /// The machine, under the title.
    var machineName: String?
    /// Opens the view a node's process runs in; nil where the page knows no project's views.
    var openView: ((String) -> Void)?
    @State private var model: ProcessesModel
    @State private var projectNames: [String: String] = [:]
    @State private var forcing: ProcessTarget?
    @State private var order = [KeyPathComparator(\ProcessTableRow.cpu, order: .reverse)]
    @State private var folded = Set<String>()
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.movedOn) private var movedOn

    init(
        client: any MachineRequesting, titles: [String: String] = [:], machineName: String? = nil,
        openView: ((String) -> Void)? = nil
    ) {
        self.titles = titles
        self.machineName = machineName
        self.openView = openView
        _model = State(initialValue: ProcessesModel(client: client))
    }

    var body: some View {
        Group {
            if wide { table } else { form }
        }
        .navigationTitle("Processes")
        .modifier(PhoneSubtitle(text: machineName))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.start() }
        .onDisappear { model.stop() }
        .task { await readProjectNames() }
        .alert(
            forcing.map { ProcessesText.forceQuestion($0).title } ?? "",
            isPresented: $forcing.isPresent(),
            presenting: forcing
        ) { target in
            Button("Force quit", role: .destructive) { Task { await model.signal(target, .kill) } }
            Button("Cancel", role: .cancel) {}
        } message: { target in
            Text(ProcessesText.forceQuestion(target).detail)
        }
    }

    /// An iPad beside its sidebar has the room for the desktop's table.
    private var wide: Bool { MobileDevice.isWide(sizeClass) }

    private var form: some View {
        List {
            Group {
                scopePicker.padding(.bottom, MobileSpacing.small)
                if let problem = model.problem {
                    Label(problem, lucideIcon: "triangle-alert").font(.subheadline)
                        .foregroundStyle(MobileStyle.statusError)
                }
                content
            }
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listSectionSeparator(.hidden)
            .listRowInsets(
                EdgeInsets(top: 2, leading: MobileSpacing.margin, bottom: 2, trailing: MobileSpacing.margin))
        }
        .modifier(MobileSidebarList(minimumRowHeight: 0))
        .foregroundStyle(MobileStyle.text)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("Sort by", selection: $model.sort) {
                        Text("CPU").tag("cpu")
                        Text("Memory").tag("memory")
                        Text("Disk").tag("disk")
                    }
                } label: {
                    Image(lucide: "arrow-down-wide-narrow")
                }
                .accessibilityLabel("Sort processes")
            }
        }
    }

    private var table: some View {
        ScrollViewReader { reader in
            VStack(spacing: 12) {
                scopePicker
                    .frame(maxWidth: 360)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let problem = model.problem {
                    Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
                }
                if let sample = model.sample, model.connected, model.supported != false {
                    chartPair(sample, series: series).frame(maxHeight: 150)
                    ForEach(model.alerts) { alert in
                        alertRow(alert, now: sample.at) { reader.scrollTo($0) }
                    }
                    processTable(sample)
                } else {
                    content.frame(maxHeight: .infinity)
                }
            }
        }
        .padding(.horizontal, MobileSpacing.margin).padding(.top, 8)
        .modifier(MobilePageSurface())
    }

    private func processTable(_ sample: ProcessSample) -> some View {
        let rows = ProcessTableRow.rows(sample.groups, titles: titles, projectNames: projectNames).sorted(using: order)
        return Table(rows, selection: $model.picked, sortOrder: $order) {
            TableColumn("Process", value: \.name) { row in
                HStack(spacing: 8) {
                    Image(lucide: Self.icon(row.kind), size: 13).foregroundStyle(MobileStyle.muted)
                    Text(row.name).foregroundStyle(row.process.readable ? MobileStyle.text : MobileStyle.muted)
                        .lineLimit(1)
                }
            }
            .width(min: 140, ideal: 200)
            TableColumn("Node", value: \.owner) { row in
                VStack(alignment: .leading, spacing: 1) {
                    Text(row.owner).lineLimit(1)
                    Text(row.place).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                }
            }
            .width(min: 140, ideal: 220)
            TableColumn("PID", value: \.pid) { row in
                Text(String(row.pid)).monospacedDigit().foregroundStyle(MobileStyle.muted)
            }
            .width(70)
            TableColumn("CPU", value: \.cpu) { row in
                Text(ProcessesText.percent(row.process.cpu)).monospacedDigit()
                    .foregroundStyle(row.cpu >= 80 ? MobileStyle.statusNeedsYou : MobileStyle.text)
            }
            .width(70)
            TableColumn("Memory", value: \.memory) { row in
                Text(ProcessesText.bytes(row.process.memory)).monospacedDigit()
            }
            .width(90)
            TableColumn("Disk", value: \.disk) { row in
                Text(ProcessesText.rate(ProcessesText.disk(read: row.process.diskRead, write: row.process.diskWrite)))
                    .monospacedDigit().foregroundStyle(MobileStyle.muted)
            }
            .width(90)
        }
        .contextMenu(forSelectionType: String.self) { ids in
            if let id = ids.first, let row = rows.first(where: { $0.id == id }), row.process.signalable {
                signalMenu(ProcessTarget(row.process))
            }
        }
        .scrollContentBackground(.hidden)
    }

    @ViewBuilder private var content: some View {
        if model.supported == false {
            ContentUnavailableView(
                String(localized: "Not available"), lucideIcon: "activity",
                description: Text("Process monitoring is not available on this platform yet."))
        } else if !model.connected {
            ContentUnavailableView(String(localized: "The machine is not answering"), lucideIcon: "activity")
        } else if let sample = model.sample {
            bars(sample)
            list(sample)
        } else {
            MobileLoadingRow(String(localized: "Measuring processes")).frame(maxWidth: .infinity).padding()
        }
    }

    private var scopePicker: some View {
        Picker("Which processes", selection: $model.scope) {
            Text("Ruimte").tag("ruimte")
            Text("All processes").tag("all")
        }
        .pickerStyle(.segmented)
    }

    private var series: (points: [ProcessPoint], window: Double) {
        ProcessesText.series(
            fine: model.fine, coarse: model.coarse, fineInterval: model.fineInterval,
            coarseInterval: model.coarseInterval)
    }

    private func chartPair(_ sample: ProcessSample, series: (points: [ProcessPoint], window: Double))
        -> some View
    {
        let machine = sample.machine
        return HStack(spacing: 8) {
            ProcessChart(
                label: String(localized: "CPU"), headline: ProcessesText.percent(machine.cpu), points: series.points,
                window: series.window, end: sample.at, maximum: 100, machine: \.cpu, ruimte: \.cpuRuimte)
            ProcessChart(
                label: String(localized: "Memory"), headline: ProcessesText.bytes(machine.memoryUsed),
                points: series.points, window: series.window, end: sample.at, maximum: machine.memoryTotal,
                machine: \.memory, ruimte: \.memoryRuimte)
        }
    }

    /// CPU, memory and disk of the machine as bars, each with the part Ruimte takes of it.
    @ViewBuilder private func bars(_ sample: ProcessSample) -> some View {
        let machine = sample.machine
        let point = sample.fine ?? sample.coarse
        let disk = ProcessesText.disk(read: machine.diskRead, write: machine.diskWrite)
        let ruimteDisk =
            point?.diskRuimte
            ?? ProcessesText.sum(sample.groups.map { ProcessesText.disk(read: $0.diskRead, write: $0.diskWrite) })
        let diskPart = disk.flatMap { $0 > 0 ? (ruimteDisk ?? 0) / $0 : nil }
        Section {
            ProcessBar(
                label: String(localized: "CPU"), value: ProcessesText.percent(machine.cpu),
                share: ProcessesText.percent(point?.cpuRuimte), whole: (machine.cpu ?? 0) / 100,
                part: (point?.cpuRuimte ?? 0) / 100)
            ProcessBar(
                label: String(localized: "Memory"),
                value: String(
                    localized:
                        "\(ProcessesText.bytes(machine.memoryUsed)) of \(ProcessesText.bytes(machine.memoryTotal))"),
                share: ProcessesText.bytes(point?.memoryRuimte),
                whole: (machine.memoryUsed ?? 0) / max(machine.memoryTotal, 1),
                part: (point?.memoryRuimte ?? 0) / max(machine.memoryTotal, 1))
            ProcessBar(
                label: String(localized: "Disk"),
                value: machine.diskFree.map {
                    String(localized: "\(ProcessesText.rate(disk)) · \(ProcessesText.bytes($0)) free")
                } ?? ProcessesText.rate(disk),
                share: ProcessesText.rate(ruimteDisk), whole: diskPart == nil ? 0 : 1, part: diskPart ?? 0)
        }
    }

    @ViewBuilder private func list(_ sample: ProcessSample) -> some View {
        let groups = sample.groups
        let placed = Dictionary(grouping: model.alerts) { ProcessesText.placement($0, groups: groups) ?? "" }
        let sections = ProcessesText.sections(groups, projectNames: projectNames)
        if let loose = placed[""], !loose.isEmpty {
            Section {
                ForEach(loose) { alert in alertRow(alert, now: sample.at) }
            }
        }
        // Headings are rows and not the sections' headers: a plain list pins its headers under the bar.
        ForEach(sections) { section in
            Section {
                sectionHeading(section)
                if !folded.contains(section.id) {
                    ForEach(section.groups) { group in
                        groupRow(group, alerting: !(placed[group.id] ?? []).isEmpty)
                        ForEach(placed[group.id] ?? []) { alert in alertRow(alert, now: sample.at) }
                        if model.isOpen(group) {
                            ForEach(group.processes) { process in processRow(process, in: group) }
                        }
                    }
                }
            }
        }
    }

    /// A project, or the machine's own tasks, which folds its nodes away, with what they take together.
    private func sectionHeading(_ section: ProcessSection) -> some View {
        let open = !folded.contains(section.id)
        let cpu = ProcessesText.sum(section.groups.map(\.cpu))
        let memory = ProcessesText.sum(section.groups.map(\.memory))
        return Button {
            if open { folded.insert(section.id) } else { folded.remove(section.id) }
        } label: {
            HStack(spacing: 9) {
                Image(lucide: open ? "chevron-down" : "chevron-right", size: 13).foregroundStyle(MobileStyle.faint)
                    .frame(width: 14)
                Image(lucide: section.id.isEmpty ? "server" : "folder", size: 16).foregroundStyle(MobileStyle.muted)
                Text(section.title).font(.callout).lineLimit(1).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                numbers(cpu: cpu, memory: memory)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
    }

    private func groupRow(_ group: ProcessGroup, alerting: Bool) -> some View {
        let named = ProcessesText.groupTitle(group, titles: titles)
        let open = model.isOpen(group)
        return Button {
            model.toggle(group)
        } label: {
            HStack(spacing: 9) {
                Image(lucide: open ? "chevron-down" : "chevron-right", size: 13).foregroundStyle(MobileStyle.faint)
                    .frame(width: 14)
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    Image(lucide: Self.icon(group.kind), size: 15).foregroundStyle(MobileStyle.muted).frame(width: 18)
                        .centeredOnFirstLine(of: .body)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(named.title).lineLimit(1)
                            if group.hidden > 0 {
                                Text("+\(group.hidden)").font(.caption).foregroundStyle(MobileStyle.muted)
                                    .monospacedDigit()
                            }
                            if alerting {
                                Image(lucide: "triangle-alert", size: 12).foregroundStyle(MobileStyle.statusNeedsYou)
                                    .accessibilityLabel("Warning")
                            }
                        }
                        if !named.known {
                            Text(group.projectId.flatMap { projectNames[$0] } ?? String(localized: "another project"))
                                .font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                        }
                    }
                }
                Spacer(minLength: 8)
                numbers(cpu: group.cpu, memory: group.memory)
            }
            .font(.callout)
            .padding(.leading, 20)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(open ? "Expanded" : "Collapsed")
        .contextMenu {
            if let root = group.signalableRoot { signalMenu(ProcessTarget(root), nodeID: group.nodeId) }
        }
    }

    private func processRow(_ process: ProcessRow, in group: ProcessGroup) -> some View {
        HStack(spacing: 9) {
            Image(lucide: "cpu", size: 15).foregroundStyle(MobileStyle.muted).frame(width: 18)
            Text(process.name).foregroundStyle(process.readable ? MobileStyle.text : MobileStyle.muted)
                .lineLimit(1)
            if let family = process.family {
                Text(family).font(.caption).foregroundStyle(MobileStyle.muted)
            }
            Spacer(minLength: 8)
            numbers(cpu: process.cpu, memory: process.memory)
        }
        .font(.callout)
        .padding(.leading, 63 + CGFloat(process.depth) * 12)
        .frame(minHeight: 44)
        .listRowBackground(model.picked == process.id ? MobileStyle.active : Color.clear)
        .accessibilityHint(Text(verbatim: "PID \(process.pid)"))
        .contextMenu {
            if process.signalable { signalMenu(ProcessTarget(process), nodeID: group.nodeId) }
        }
    }

    /// A long press on a process or a node's group: the three signals, and the view the node runs in.
    @ViewBuilder private func signalMenu(_ target: ProcessTarget, nodeID: String? = nil) -> some View {
        Section("\(target.name) (\(target.pid))") {
            Button(String(localized: "Interrupt"), lucideIcon: "octagon-pause") {
                Task { await model.signal(target, .interrupt) }
            }
            Button(String(localized: "Terminate"), lucideIcon: "circle-stop") {
                Task { await model.signal(target, .terminate) }
            }
            Button(String(localized: "Force quit…"), lucideIcon: "skull", role: .destructive) { forcing = target }
        }
        if let openView, let nodeID, titles[nodeID] != nil {
            Divider()
            Button(String(localized: "Show in its view"), lucideIcon: "square-terminal") {
                movedOn()
                openView(nodeID)
            }
        }
    }

    /// A warning as the design's amber card: what is wrong, and the buttons that fit it. `reveal` brings the row Show
    /// process picked into sight, for the table whose rows are not beside the warning.
    private func alertRow(_ alert: ProcessAlert, now: Double, reveal: @escaping (String) -> Void = { _ in })
        -> some View
    {
        HStack(alignment: .top, spacing: MobileSpacing.medium) {
            LucideIcon(name: "triangle-alert", size: 18).foregroundStyle(MobileStyle.statusNeedsYou).padding(.top, 2)
            VStack(alignment: .leading, spacing: MobileSpacing.small) {
                Text(ProcessesText.alert(alert, now: now)).font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(ProcessesText.actions(alert), id: \.rawValue) { action in
                            Button(action.label) {
                                Task {
                                    await model.act(alert, action)
                                    if action == .show, let picked = model.picked { reveal(picked) }
                                }
                            }
                        }
                        Button(String(localized: "Dismiss")) { Task { await model.dismiss(alert) } }
                    }
                    .buttonStyle(.mobileCapsuleSmall)
                }
            }
        }
        .padding(14)
        .background(MobileStyle.statusNeedsYou.opacity(0.14), in: RoundedRectangle(cornerRadius: 14))
        .padding(.vertical, MobileSpacing.xSmall)
    }

    /// CPU and memory as one value, amber once the CPU runs hot.
    private func numbers(cpu: Double?, memory: Double?) -> some View {
        Text(verbatim: "\(ProcessesText.percent(cpu)) · \(ProcessesText.bytes(memory))")
            .font(.subheadline).monospacedDigit().lineLimit(1)
            .foregroundStyle((cpu ?? 0) >= 50 ? MobileStyle.statusNeedsYou : MobileStyle.muted)
            .accessibilityLabel("CPU \(ProcessesText.percent(cpu)), memory \(ProcessesText.bytes(memory))")
    }

    private static func icon(_ kind: ProcessGroupKind) -> String {
        switch kind {
        case .terminal: "terminal"
        case .chat: "message-square"
        case .app: "app-window"
        case .daemon: "server"
        case .other: "cpu"
        }
    }

    /// A group of another project names that project, which the project list knows.
    private func readProjectNames() async {
        guard
            let result = try? await model.client.request(.projectList, payload: .object([:]))
                .decoded(as: ProjectListResult.self)
        else { return }
        projectNames = Dictionary(
            result.projects.map { ($0.projectId, $0.name) },
            uniquingKeysWith: { first, _ in first })
    }
}

/// One of the machine's measures as a bar: what the machine uses in grey, the part of it Ruimte takes in white.
private struct ProcessBar: View {
    let label: String
    let value: String
    let share: String
    /// What the machine uses, from 0 to 1.
    let whole: Double
    /// What Ruimte takes, from 0 to 1 of the same scale.
    let part: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(label).font(.callout)
                Spacer()
                Text(verbatim: value).font(.subheadline).foregroundStyle(MobileStyle.muted).monospacedDigit()
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(MobileStyle.border)
                    Capsule().fill(MobileStyle.muted).frame(width: proxy.size.width * min(1, max(0, whole)))
                    Capsule().fill(MobileStyle.text).frame(width: proxy.size.width * min(1, max(0, part)))
                }
            }
            .frame(height: 6)
            Text("of which Ruimte \(share)").font(.footnote).foregroundStyle(MobileStyle.muted).monospacedDigit()
        }
        .padding(.vertical, MobileSpacing.xSmall)
        .accessibilityElement(children: .combine)
    }
}

private struct ProcessChart: View {
    let label: String
    let headline: String
    let points: [ProcessPoint]
    let window: Double
    let end: Double
    let maximum: Double
    let machine: KeyPath<ProcessPoint, Double?>
    let ruimte: KeyPath<ProcessPoint, Double?>

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(label).font(.caption2).foregroundStyle(MobileStyle.muted)
                Spacer()
                Text(headline).font(.footnote.weight(.semibold)).monospacedDigit().lineLimit(1)
            }
            Chart {
                ForEach(Array(points.enumerated()), id: \.offset) { item in
                    if let value = item.element[keyPath: ruimte] {
                        AreaMark(
                            x: .value("Time", Date(timeIntervalSince1970: item.element.at / 1000)),
                            y: .value("Ruimte", value)
                        )
                        .foregroundStyle(MobileStyle.accent.opacity(0.3))
                    }
                    if let value = item.element[keyPath: machine] {
                        LineMark(
                            x: .value("Time", Date(timeIntervalSince1970: item.element.at / 1000)),
                            y: .value("Machine", value), series: .value("Series", "machine")
                        )
                        .foregroundStyle(MobileStyle.muted)
                        .lineStyle(StrokeStyle(lineWidth: 1))
                    }
                }
            }
            .chartXScale(
                domain: Date(timeIntervalSince1970: (end - window) / 1000)...Date(timeIntervalSince1970: end / 1000)
            )
            .chartYScale(domain: 0...max(maximum, 1))
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .frame(height: 40)
            .accessibilityLabel("\(label), \(headline)")
        }
        .padding(.vertical, MobileSpacing.small)
    }
}
