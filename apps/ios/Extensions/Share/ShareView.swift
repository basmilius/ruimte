import RuimteShared
import SwiftUI

struct ShareView: View {
    @Bindable var model: ShareModel
    let close: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        NavigationStack {
            Group {
                switch model.phase {
                case .reading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                case .choosing where !model.hasChats:
                    ContentUnavailableView(
                        "No chats yet", systemImage: "bubble.left",
                        description: Text("Open Ruimte once, and your chats appear here."))
                case .choosing: form
                case .waiting:
                    ContentUnavailableView(
                        "Waiting in Ruimte", systemImage: "tray.and.arrow.down",
                        description: Text("Open Ruimte to send it to \(model.target?.title ?? "")."))
                }
            }
            .background(RuimteColors.canvas.color(in: scheme))
            .navigationTitle(Text(verbatim: "Ruimte"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if model.phase == .waiting {
                    ToolbarItem(placement: .confirmationAction) { Button("Done", action: close) }
                } else {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") {
                            model.cancel()
                            close()
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Add") { model.add() }.disabled(!model.canAdd)
                    }
                }
            }
        }
        .tint(RuimteColors.accent.color(in: scheme))
        .interactiveDismissDisabled(model.phase == .choosing)
    }

    private var form: some View {
        List {
            Section {
                TextField("Message", text: $model.text, axis: .vertical)
                    .lineLimit(1...6)
                    .accessibilityIdentifier("share.message")
                ForEach(model.files) { file in
                    row(file.name, detail: file.size.formatted(.byteCount(style: .binary)), symbol: "doc")
                        .swipeActions { Button("Remove", role: .destructive) { model.remove(file) } }
                }
                ForEach(model.failures) { failure in
                    row(failure.name, detail: failure.problem.message, symbol: "exclamationmark.circle", failed: true)
                }
            } footer: {
                if let problem = model.problem {
                    Text(problem).foregroundStyle(RuimteColors.statusError.color(in: scheme))
                }
            }
            .listRowBackground(RuimteColors.panel.color(in: scheme))
            ForEach(model.sections) { section in
                Section {
                    ForEach(section.targets) { target in choice(target) }
                } header: {
                    Text(verbatim: "\(section.name) · \(section.machineName)").lineLimit(1)
                }
                .listRowBackground(RuimteColors.panel.color(in: scheme))
            }
        }
        .scrollContentBackground(.hidden)
        .searchable(
            text: $model.search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Projects and chats")
    }

    private func row(_ title: String, detail: String, symbol: String, failed: Bool = false) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).lineLimit(1).truncationMode(.middle)
                Text(detail).font(.footnote).foregroundStyle(
                    (failed ? RuimteColors.statusError : RuimteColors.muted).color(in: scheme))
            }
        } icon: {
            Image(systemName: symbol)
                .foregroundStyle((failed ? RuimteColors.statusError : RuimteColors.muted).color(in: scheme))
        }
    }

    private func choice(_ target: ShareTarget) -> some View {
        Button {
            model.target = target
        } label: {
            HStack {
                Text(target.title).lineLimit(1)
                Spacer(minLength: 8)
                if model.target == target {
                    Image(systemName: "checkmark").foregroundStyle(RuimteColors.accent.color(in: scheme))
                }
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(RuimteColors.text.color(in: scheme))
        .accessibilityAddTraits(model.target == target ? .isSelected : [])
    }
}
