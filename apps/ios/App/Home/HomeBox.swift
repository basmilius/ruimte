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

/// How much room the box has. While it rests in the tab bar the bars come and go under it, and following them would draw
/// a composer nobody sees on every frame.
@MainActor @Observable final class HomeBoxSpace {
    private(set) var height: CGFloat = 0
    @ObservationIgnored private var latest: CGFloat = 0

    func measured(_ height: CGFloat, resting: Bool) {
        latest = height
        settle(resting: resting && self.height > 0)
    }

    func settle(resting: Bool) {
        if !resting, height != latest { height = latest }
    }
}

/// Keeps the box where it stood while the line in the tab bar is on its way back, or it would drop to the tabs and jump
/// up again once the line is there.
private struct HomeFieldRoom: ViewModifier {
    let rests: Bool
    /// What the bars took of the page when the line last stood there.
    @State private var taken: CGFloat = 0
    @Environment(\.homeFieldInTabBar) private var inTabBar
    @Environment(\.homeFieldStands) private var stands

    func body(content: Content) -> some View {
        GeometryReader { page in
            content.padding(.bottom, inTabBar && rests && !stands ? max(0, taken - page.safeAreaInsets.bottom) : 0)
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.safeAreaInsets.bottom
        } action: { bottom in
            if stands { taken = bottom }
        }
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
    let room: HomeBoxRoom
    let turning: HomeTurning
    /// The bars show when the app starts and while a person turns a page.
    @State private var showsBars = true
    @State private var available = HomeBoxSpace()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.clear.allowsHitTesting(false)
            if home.typing { typingShield }
            box
        }
        .modifier(HomeFieldRoom(rests: home.store?.resting == true))
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: {
            available.measured($0, resting: home.store?.resting == true)
        }
        .onChange(of: home.store?.resting) { _, resting in available.settle(resting: resting == true) }
        .onChange(of: home.typing) { _, typing in if !typing { room.settle() } }
        // The field may go with the machine, and then nothing else says that the typing ended.
        .onChange(of: home.typing && !home.takesQuestions) { _, stray in if stray { home.typing = false } }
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
            runtime: runtime, now: now, home: home, focused: $home.typing, availableHeight: available.height
        )
        .frame(maxWidth: MobileMetrics.chatColumn)
        .padding(.horizontal, HomeRowMetrics.margin).padding(.top, MobileSpacing.medium).padding(
            .bottom, MobileSpacing.small
        )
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
                HomeBars(home: home, waiting: now.waiting(with: scheduled.board(now: .now), of: home.standing))
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: showsBars && !home.typing)
    }
}
