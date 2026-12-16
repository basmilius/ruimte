import RuimtePulsar
import SwiftUI

/// The folders of one walk through the files, each page of it under its path, so a step of the path above a page
/// goes back to that folder at once: closing what it pushed pops every page above it.
@MainActor final class FilesTrail {
    private var pops: [String: () -> Void] = [:]

    func register(_ path: String, pop: @escaping () -> Void) {
        pops[path] = pop
    }

    func pop(to path: String) {
        pops[path]?()
    }
}

extension EnvironmentValues {
    @Entry var filesTrail: FilesTrail?
}

/// A row of a folder: the desktop's file icon, the name, and what git says of it. A changed folder carries a dot,
/// a file its letter in the color of its state.
struct FileRowLabel: View {
    let entry: FsEntry
    let mark: String?

    private var directory: Bool { entry.kind == .directory }

    var body: some View {
        PageRow(title: entry.name, subtitle: nil) {
            Group {
                if directory {
                    LucideIcon(name: "folder", size: 16).foregroundStyle(MobileStyle.muted)
                } else {
                    FileIcon(path: entry.name, size: 16)
                }
            }
            .frame(width: PageMetrics.glyph)
        } trailing: {
            HStack(spacing: 7) {
                if let mark {
                    if directory {
                        Circle().fill(MobileStyle.text).frame(width: 6, height: 6)
                            .accessibilityLabel(GitFileMarks.spoken(mark))
                    } else {
                        Text(verbatim: mark).font(.footnote.monospaced().weight(.semibold))
                            .foregroundStyle(mark == "!" ? MobileStyle.statusNeedsYou : gitStatusColor(mark))
                            .accessibilityLabel(GitFileMarks.spoken(mark))
                    }
                }
                if directory {
                    PageChevron()
                } else if let size = entry.size {
                    Text(verbatim: mobileByteCount(size)).font(.footnote)
                }
            }
        }
    }
}
