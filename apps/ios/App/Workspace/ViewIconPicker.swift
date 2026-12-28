import RuimtePulsar
import SwiftUI

struct ViewIconPicker: View {
    let workspace: MobileWorkspace
    let item: ProjectItem
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false

    var body: some View {
        NavigationStack {
            IconChoiceGrid(
                selected: item.icon, resetTitle: String(localized: "Use default icon"),
                header: ViewSettings.offersImage(item, machineTakesImages: workspace.takesViewImages)
                    ? AnyView(ViewImageControls(workspace: workspace, viewID: item.id)) : nil
            ) {
                save($0)
            }
            .disabled(saving)
            .navigationTitle("View icon").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
        }.tint(MobileStyle.accent)
    }

    private func save(_ name: String?) {
        saving = true
        Task {
            await workspace.updateView(item.id) { ViewSettings.choosing(symbol: name, on: $0) }
            dismiss()
        }
    }
}

/// The closed set of Lucide marks a view or a project can wear, searchable, with a way back to the default above it.
struct IconChoiceGrid: View {
    let selected: String?
    let resetTitle: String
    /// What stands above the way back, such as a view's image controls.
    var header: AnyView?
    let pick: (String?) -> Void
    @State private var query = ""

    private struct IconGroup {
        let label: String
        let names: [String]
    }

    private static let groups = WireVocabulary.projectIconGroups.map { group in
        IconGroup(label: groupLabel(group.id) ?? group.id.capitalized, names: group.names)
    }

    /// The words over a group of icons. The groups, their order and the keywords come from the contracts, so a group
    /// the desktop adds shows under its id until it has a label here.
    static func groupLabel(_ id: String) -> String? {
        switch id {
        case "general": String(localized: "General", comment: "Group of icons")
        case "code": String(localized: "Code", comment: "Group of icons")
        case "ai": String(localized: "AI & agents", comment: "Group of icons")
        case "web": String(localized: "Web & apps", comment: "Group of icons")
        case "infra": String(localized: "Infrastructure", comment: "Group of icons")
        case "data": String(localized: "Data & science", comment: "Group of icons")
        case "hardware": String(localized: "Hardware", comment: "Group of icons")
        case "design": String(localized: "Design & color", comment: "Group of icons")
        case "media": String(localized: "Audio & video", comment: "Group of icons")
        case "writing": String(localized: "Writing & learning", comment: "Group of icons")
        case "planning": String(localized: "Planning", comment: "Group of icons")
        case "business": String(localized: "Business & money", comment: "Group of icons")
        case "games": String(localized: "Games & parties", comment: "Group of icons")
        case "home": String(localized: "Home & living", comment: "Group of icons")
        case "health": String(localized: "Health", comment: "Group of icons")
        case "food": String(localized: "Food & drink", comment: "Group of icons")
        case "travel": String(localized: "Travel", comment: "Group of icons")
        case "nature": String(localized: "Nature & weather", comment: "Group of icons")
        default: nil
        }
    }

    private var shownGroups: [IconGroup] {
        let needle = query.trimmingCharacters(in: .whitespaces)
        if needle.isEmpty { return Self.groups }
        return Self.groups.compactMap { group in
            if group.label.localizedCaseInsensitiveContains(needle) { return group }
            let names = group.names.filter { Self.matches($0, needle) }
            return names.isEmpty ? nil : IconGroup(label: group.label, names: names)
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                if let header { header }
                Button(resetTitle) { pick(nil) }
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: 52))], spacing: 12, pinnedViews: [.sectionHeaders]
                ) {
                    ForEach(shownGroups, id: \.label) { group in
                        Section {
                            ForEach(group.names, id: \.self) { name in iconButton(name) }
                        } header: {
                            Text(group.label)
                                .font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.vertical, 6)
                                .background(MobileStyle.surface)
                        }
                    }
                }
            }.padding()
        }
        .searchable(text: $query, prompt: "Find an icon")
    }

    private func iconButton(_ name: String) -> some View {
        Button {
            pick(name)
        } label: {
            LucideIcon(name: name, size: 24)
                .frame(maxWidth: .infinity, minHeight: 52)
                .contentShape(Rectangle())
        }
        .buttonStyle(MobileSidebarButtonStyle(selected: selected == name, cornerRadius: MobileMetrics.tileRadius))
        .accessibilityLabel(name.replacingOccurrences(of: "-", with: " "))
    }

    private static func matches(_ name: String, _ needle: String) -> Bool {
        name.localizedCaseInsensitiveContains(needle)
            || name.replacingOccurrences(of: "-", with: " ").localizedCaseInsensitiveContains(needle)
            || WireVocabulary.projectIconKeywords[name, default: []].contains {
                $0.localizedCaseInsensitiveContains(needle)
            }
    }
}
