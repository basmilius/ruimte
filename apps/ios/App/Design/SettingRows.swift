import SwiftUI

/// A switch on a page of settings, with an optional icon and a line of what it does.
struct SettingToggle: View {
    let title: String
    var icon: String?
    var subtitle: String?
    /// For a switch that only counts while the one above it is on.
    var dependent = false
    @Binding var isOn: Bool
    @ScaledMetric(relativeTo: .callout) private var compactHeight = PageMetrics.compactRow
    @ScaledMetric(relativeTo: .callout) private var standardHeight = PageMetrics.row
    @ScaledMetric(relativeTo: .callout) private var column = PageMetrics.glyph

    private var leading: CGFloat { PageMetrics.margin + (dependent ? MobileSpacing.large : 0) }

    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(spacing: MobileSpacing.medium) {
                if let icon { PageGlyph(icon: icon) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title).font(.callout)
                        .foregroundStyle(dependent ? MobileStyle.muted : MobileStyle.text)
                    if let subtitle {
                        Text(verbatim: subtitle).font(.footnote).foregroundStyle(MobileStyle.muted)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.leading, leading)
        .padding(.trailing, PageMetrics.margin)
        .padding(.vertical, subtitle == nil ? MobileSpacing.small : 11)
        .frame(minHeight: subtitle == nil ? compactHeight : standardHeight)
        // A toggle keeps the guides of its label to itself.
        .alignmentGuide(.listRowSeparatorLeading) { _ in
            leading + (icon == nil ? 0 : column + MobileSpacing.medium)
        }
        .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] - PageMetrics.margin }
    }
}

/// A setting picked from a menu, its value muted beside the double arrow.
struct SettingMenu<Value: Hashable, Leading: View>: View {
    let title: String
    var subtitle: String?
    let options: [Value]
    let label: (Value) -> String
    @Binding var selection: Value
    @ViewBuilder var leading: Leading

    var body: some View {
        PageRow(title: title, subtitle: subtitle) {
            leading
        } trailing: {
            PageMenuValue(value: label(selection))
        }
        .rowMenu(title: title, value: label(selection)) {
            Picker(title, selection: $selection) {
                ForEach(options, id: \.self) { Text(verbatim: label($0)).tag($0) }
            }
            .pickerStyle(.inline)
            .labelsHidden()
        }
    }
}

extension SettingMenu where Leading == EmptyView {
    init(title: String, options: [Value], label: @escaping (Value) -> String, selection: Binding<Value>) {
        self.init(title: title, options: options, label: label, selection: selection) { EmptyView() }
    }
}

/// A row that opens a page, with the app's own chevron rather than the list's.
struct SettingLink<Destination: View, Leading: View>: View {
    let title: String
    var subtitle: String?
    var value: String?
    @ViewBuilder var destination: () -> Destination
    @ViewBuilder var leading: Leading

    var body: some View {
        NavigationLink(destination: destination) {
            PageRow(title: title, subtitle: subtitle) {
                leading
            } trailing: {
                if let value { PageValue(value: value) } else { PageChevron() }
            }
        }
        .navigationLinkIndicatorVisibility(.hidden)
    }
}

extension SettingLink where Leading == EmptyView {
    init(title: String, value: String? = nil, @ViewBuilder destination: @escaping () -> Destination) {
        self.init(title: title, value: value, destination: destination) { EmptyView() }
    }
}

/// A muted value with the double arrow of a menu.
struct PageMenuValue: View {
    let value: String

    var body: some View {
        HStack(spacing: 6) {
            Text(verbatim: value).lineLimit(1)
            LucideIcon(name: "chevrons-up-down", size: 14).foregroundStyle(MobileStyle.faint).accessibilityHidden(true)
        }
    }
}

/// The trailing arrow of a row that leaves the app.
struct PageLeaves: View {
    var body: some View {
        LucideIcon(name: "arrow-up-right", size: 16).foregroundStyle(MobileStyle.faint).accessibilityHidden(true)
    }
}

/// The check of a choice, in the icon column of every choice so their titles line up.
struct PageCheck: View {
    let checked: Bool

    var body: some View {
        PageGlyph(icon: "check", color: checked ? MobileStyle.text : .clear)
    }
}

/// Room without a title: above the first row of a page that starts without one, or between two groups.
struct PageGap: View {
    var height = MobileSpacing.small

    var body: some View {
        Color.clear.frame(height: height).accessibilityHidden(true).pageListLoose()
    }
}

/// A small round play button beside a sound.
struct SoundPlayButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            LucideIcon(name: "play", size: 14).frame(width: 36, height: 36).background(MobileStyle.fill, in: .circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Play \(title)"))
    }
}

extension View {
    /// Opens a menu from anywhere on a row. The menu lies over the row within the page's margin, since iOS 27 hides a
    /// whole sheet while a menu is open whose label is as wide as the sheet.
    func rowMenu(title: String, value: String, @ViewBuilder items: () -> some View) -> some View {
        accessibilityHidden(true)
            .overlay {
                Menu(content: items) {
                    Color.clear.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, PageMetrics.margin)
                .accessibilityLabel(Text(verbatim: title))
                .accessibilityValue(Text(verbatim: value))
            }
    }

    /// A text field as a page of settings draws it, filled and on the page's margin.
    func pageField() -> some View {
        padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(MobileStyle.fill, in: .rect(cornerRadius: 12))
            .padding(.horizontal, PageMetrics.margin)
            .pageListLoose()
    }
}
