import RuimtePulsar
import SwiftUI

/// Where the picture of a window stands in the room it has, as `stage-layout.ts` on the desktop.
enum ComputerStageLayout {
    /// Room around a whole window, so its corners show.
    private static let margin: CGFloat = 12
    /// A close-up a little under the size the app draws at, which stays readable and shows more of the window.
    private static let closeUpScale: CGFloat = 0.85

    /// The whole window, never larger than it is on the Mac, or the part around the cursor.
    static func box(in room: CGSize, of picture: ComputerFramePicture, closeUp: Bool) -> CGRect {
        guard picture.scale > 0, picture.width > 0, picture.height > 0 else { return .zero }
        let points = CGSize(width: picture.width / picture.scale, height: picture.height / picture.scale)
        let fit =
            closeUp
            ? closeUpScale
            : max(0, min(1, (room.width - margin * 2) / points.width, (room.height - margin * 2) / points.height))
        let size = CGSize(width: (points.width * fit).rounded(), height: (points.height * fit).rounded())
        return CGRect(
            origin: CGPoint(
                x: along(room.width, size.width, at: picture.cursor?.x ?? 0),
                y: along(room.height, size.height, at: picture.cursor?.y ?? 0)),
            size: size)
    }

    private static func along(_ room: CGFloat, _ length: CGFloat, at fraction: CGFloat) -> CGFloat {
        guard length > room else { return ((room - length) / 2).rounded() }
        return min(0, max(room - length, room / 2 - fraction * length)).rounded()
    }
}

/// The window an agent works in, whole or as a close-up that follows its cursor.
struct ComputerStage: View {
    let window: ComputerWindow?
    let closeUp: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            if let shot = window?.shot {
                let box = ComputerStageLayout.box(in: geometry.size, of: shot.picture, closeUp: closeUp)
                picture(shot)
                    .overlay(alignment: .topLeading) {
                        if let cursor = shot.picture.cursor, window?.locked != true {
                            ComputerCursor(thinking: cursor.state == "think")
                                .offset(x: cursor.x * box.width - 3, y: cursor.y * box.height - 3)
                        }
                    }
                    .frame(width: box.width, height: box.height)
                    .clipShape(.rect(cornerRadius: closeUp ? 0 : 6))
                    .opacity(window?.locked == true ? 0.4 : 1)
                    .offset(x: box.minX, y: box.minY)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: box)
            }
        }
        .background { Rectangle().fill(MobileStyle.inset) }
        .clipped()
        .overlay {
            if window?.locked == true {
                Label(
                    String(localized: "The Mac is locked, so the agent can't use its apps."), lucideIcon: "lock",
                    iconSize: 14
                )
                .font(.footnote).foregroundStyle(MobileStyle.text)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(MobileStyle.panel, in: .rect(cornerRadius: MobileMetrics.tileRadius))
                .padding(16)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if window?.shot?.picture.still == true, window?.locked != true {
                Text("The picture stands still").font(.caption).foregroundStyle(MobileStyle.muted)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(MobileStyle.panel, in: .rect(cornerRadius: 6))
                    .padding(8)
            }
        }
    }
}

extension ComputerStage {
    @ViewBuilder fileprivate func picture(_ shot: ComputerWindow.Shot) -> some View {
        if let image = shot.image {
            Image(uiImage: image).resizable().interpolation(.high)
        } else if let screen = window?.screen {
            ComputerVideo(screen: screen)
        }
    }
}

/// The agent's cursor over the picture, drawn apart from it so it stays sharp. Its tip is the point.
private struct ComputerCursor: View {
    let thinking: Bool

    var body: some View {
        Arrow().fill(Color(white: 0.2))
            .overlay { Arrow().stroke(.white, style: StrokeStyle(lineWidth: 1.7, lineJoin: .round)) }
            .frame(width: 20, height: 20)
            .overlay(alignment: .topLeading) {
                if thinking {
                    HStack(spacing: 2) {
                        ForEach(0..<3, id: \.self) { _ in Circle().fill(.white).frame(width: 2.5, height: 2.5) }
                    }
                    .padding(4).background(MobileStyle.statusRunning, in: .capsule).offset(x: 18, y: 15)
                }
            }
            .accessibilityHidden(true)
    }

    private struct Arrow: Shape {
        func path(in rect: CGRect) -> Path {
            let point = { (x: CGFloat, y: CGFloat) in CGPoint(x: x / 24 * rect.width, y: y / 24 * rect.height) }
            var path = Path()
            path.addLines([point(4, 3.5), point(20.5, 10.5), point(13.5, 13.5), point(10.5, 20.5)])
            path.closeSubpath()
            return path
        }
    }
}

/// The whole window over the screen, live, with the zoom of any other picture.
struct ComputerWindowPage: View {
    let window: ComputerWindow?
    let close: () -> Void

    var body: some View {
        NavigationStack {
            Group {
                if let shot = window?.shot {
                    let name = shot.picture.title ?? String(localized: "The agent's window")
                    if let image = shot.image {
                        FileImageView(image: image, name: name)
                    } else if let window {
                        ComputerVideoZoom(
                            screen: window.screen, name: name,
                            size: CGSize(width: shot.picture.width, height: shot.picture.height))
                    }
                } else {
                    ContentUnavailableView {
                        Label(String(localized: "The agent's window is closed"), lucideIcon: "app-window")
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(MobileStyle.canvas)
            .ignoresSafeArea(edges: .bottom)
            .navigationTitle(window?.shot?.picture.title ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(role: .close, action: close) }
            }
        }
    }
}
