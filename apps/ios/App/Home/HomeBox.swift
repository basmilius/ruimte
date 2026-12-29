import SwiftUI

/// How much room the prompt box takes, for the page behind it. While a person types the page keeps the room of the box
/// at rest, since it lies out of reach then and laying it out along with the keyboard costs the box its frames.
@MainActor @Observable final class HomeBoxRoom {
    private(set) var height: CGFloat = 0
    private(set) var top: CGFloat?
    /// The columns the box stands over.
    var columns = CGRect.zero
    @ObservationIgnored private var frame = CGRect.zero

    /// How much of the columns the box covers, with what stands under it.
    var covered: CGFloat { max(0, columns.maxY - (top ?? columns.maxY)) }

    func measured(_ frame: CGRect, typing: Bool) {
        self.frame = frame
        if !typing { settle() }
    }

    func settle() {
        if height != frame.height { height = frame.height }
        if top != frame.minY { top = frame.minY }
    }
}

/// Whether a person turns a page, which the bars over the box show.
@MainActor @Observable final class HomeTurning {
    var now = false
}

/// What stands over the columns: the prompt box, the bars over it, and what keeps the page still while a person types.
struct HomeBox: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    @Bindable var home: HomeModel
    let doors: HomeDoors
    let room: HomeBoxRoom
    let turning: HomeTurning
    /// The bars show when the app starts and while a person turns a page.
    @State private var showsBars = true
    @State private var available: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.clear.allowsHitTesting(false)
            if home.typing { typingShield }
            box
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: {
            available = $0
        }
        .onChange(of: home.typing) { _, typing in if !typing { room.settle() } }
        .task(id: turning.now) {
            if turning.now {
                showsBars = true
            } else {
                try? await Task.sleep(for: .seconds(1.5))
                if !Task.isCancelled { showsBars = false }
            }
        }
    }

    /// While a person types, a tap or drag on the columns only puts the keyboard away.
    private var typingShield: some View {
        Color.clear
            .contentShape(Rectangle())
            .ignoresSafeArea()
            .onTapGesture { home.typing = false }
            .gesture(DragGesture(minimumDistance: 10).onChanged { _ in home.typing = false })
            .accessibilityLabel("Close the keyboard")
            .accessibilityAddTraits(.isButton)
    }

    private var box: some View {
        HomePromptBox(
            runtime: runtime, now: now, home: home, focused: $home.typing, availableHeight: available,
            openConversation: doors.openConversation
        )
        // With all columns in view it stands under the ones it changes.
        .frame(maxWidth: home.pager.showsAll ? .infinity : MobileMetrics.chatColumn)
        .padding(.horizontal, HomeRowMetrics.margin).padding(.top, MobileSpacing.medium).padding(
            .bottom, MobileSpacing.small
        )
        .padding(.leading, home.pager.showsAll ? home.pager.ownWidth : 0)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: {
            room.measured($0, typing: home.typing)
        }
        .overlay(alignment: .top) { bars.alignmentGuide(.top) { $0[.bottom] } }
    }

    /// Over the page, so nothing under them moves when they come and go. VoiceOver goes by them, so there they stay.
    private var bars: some View {
        ZStack {
            // With every column in view there is none to go to, and with the keyboard up the box needs the room.
            if !home.pager.showsAll && !home.typing && (showsBars || voiceOver) {
                HomeBars(home: home, waiting: now.waiting(with: scheduled)).transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: showsBars && !home.typing)
    }
}
