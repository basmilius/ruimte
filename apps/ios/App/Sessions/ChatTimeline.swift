import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit
import os

// TODO(Bas): remove once the blank chat screen behind a menu or a sheet is explained.
/// What the chat's UIKit container goes through around a presentation. In Console.app: subsystem `app.ruimte.mobile`,
/// category `chat-presentation`; the layout lines are debug messages.
let chatPresentationLog = Logger(subsystem: "app.ruimte.mobile", category: "chat-presentation")

struct ChatTimeline: UIViewControllerRepresentable {
    static let rowInset: CGFloat = 20

    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    var uiModels: ChatUiModels?
    var workspace: MobileWorkspace?
    var topInset: CGFloat = 0
    var bottomInset: CGFloat = 0
    var composer: AnyView?
    /// Whether the last row of the composer is folded away.
    var composerFolded = false
    var latestButton: AnyView?
    var status: AnyView?
    var onViewportHeightChanged: (CGFloat) -> Void = { _ in }
    var dismissKeyboard: () -> Void = {}
    var onMessagesBelowChanged: (Bool) -> Void = { _ in }
    var onReadsBackChanged: (Bool) -> Void = { _ in }
    /// Called on every pass that finds the reader near the top with nothing waiting to go in.
    var onNearTop: () -> Void = {}

    func makeUIViewController(context: Context) -> ChatTimelineController {
        chatPresentationLog.notice("timeline made for \(chatID, privacy: .public)")
        return ChatTimelineController(
            client: client, chatID: chatID, presentation: presentation, uiModels: uiModels, workspace: workspace)
    }

    static func dismantleUIViewController(_ controller: ChatTimelineController, coordinator: ()) {
        chatPresentationLog.notice("timeline dismantled")
    }

    func updateUIViewController(_ controller: ChatTimelineController, context: Context) {
        controller.bind(presentation, uiModels: uiModels)
        controller.dismissKeyboard = dismissKeyboard
        controller.onMessagesBelowChanged = onMessagesBelowChanged
        controller.onReadsBackChanged = onReadsBackChanged
        controller.onNearTop = onNearTop
        controller.onViewportHeightChanged = onViewportHeightChanged
        controller.setComposer(composer, folded: composerFolded, latestButton: latestButton)
        controller.setStatus(status)
        context.animate {
            controller.setViewportInsets(top: topInset, bottom: bottomInset)
        }
        controller.update(entries: presentation.entries, revision: presentation.revision)
        controller.askForEarlierNearTop()
        controller.scrollToLatest(command: presentation.latestRequest)
        controller.scrollToItem(presentation.requestedItemID, command: presentation.scrollRequest)
    }
}

/// Hands this device's "Show what an agent reads and runs" to a thread; like the desktop's, the setting is the
/// client's own and never the machine's.
struct ChatToolCallsSetting: ViewModifier {
    static let key = "ruimte.chat.hideToolCalls"

    let presentation: ChatPresentation
    @AppStorage(Self.key) private var hides = false

    func body(content: Content) -> some View {
        content.onChange(of: hides, initial: true) { _, hides in presentation.setHidesToolCalls(hides) }
    }
}

struct ChatViewportGeometry: Equatable {
    let contentHeight: CGFloat
    let height: CGFloat
    var topInset: CGFloat = 0
    var bottomInset: CGFloat = 0

    var bottom: CGFloat { max(-topInset, contentHeight - height + bottomInset) }
    func clamped(_ offset: CGFloat) -> CGFloat { min(bottom, max(-topInset, offset)) }
    /// Within one and a half screens of the top, so the page before is there before the reader reaches the edge.
    func isNearTop(_ offset: CGFloat) -> Bool { offset + topInset < height * 1.5 }
    func isNearBottom(_ offset: CGFloat) -> Bool { bottom - offset <= 80 }
    /// Whether the reader left the end for good. It leaves the inset out and turns back later than it starts, since the
    /// composer that folds on it changes the inset and would turn it back by itself.
    func readsBack(_ offset: CGFloat, before: Bool) -> Bool { contentHeight - height - offset > (before ? -40 : 40) }

    func revealing(_ frame: CGRect, from offset: CGFloat) -> CGFloat {
        let available = max(0, height - topInset - bottomInset - 16)
        let top = offset + topInset + 8
        let bottom = offset + height - bottomInset - 8
        if frame.height > available || frame.minY < top {
            return clamped(frame.minY - topInset - 8)
        }
        if frame.maxY > bottom { return clamped(frame.maxY - height + bottomInset + 8) }
        return clamped(offset)
    }
}

struct ChatViewportState {
    private(set) var followsLatest = true
    private(set) var isInteracting = false
    private(set) var interactionRevision = 0

    mutating func beginInteraction() {
        interactionRevision += 1
        isInteracting = true
        followsLatest = false
    }

    mutating func finishInteraction(geometry: ChatViewportGeometry, offset: CGFloat) {
        isInteracting = false
        followsLatest = geometry.isNearBottom(offset)
    }

    mutating func readHere() {
        isInteracting = false
        interactionRevision += 1
        followsLatest = false
    }

    mutating func followLatest() {
        interactionRevision += 1
        isInteracting = false
        followsLatest = true
    }

    func offset(geometry: ChatViewportGeometry, readingAnchor: CGFloat?) -> CGFloat? {
        guard !isInteracting else { return nil }
        if followsLatest { return geometry.bottom }
        return readingAnchor.map(geometry.clamped)
    }
}

/// Where the reader is, by the rows on screen from the top down. An earlier page can fold the turn the first of them
/// stood in, so a later one that is still there holds the place instead.
struct ChatReadingAnchor {
    struct Row {
        let id: String
        let distanceFromTop: CGFloat
    }

    let rows: [Row]

    func offset(inset: CGFloat, itemTop: (String) -> CGFloat?) -> CGFloat? {
        for row in rows {
            if let top = itemTop(row.id) { return top - row.distanceFromTop - inset }
        }
        return nil
    }
}

struct ChatExpansionAnchor {
    let id: String
    let followingID: String?
    let throughEnd: Bool
    let headerOffset: CGFloat
    let initialHeight: CGFloat
    let animated: Bool
}

@MainActor
final class ChatTimelineCollection: UICollectionView {
    override init(frame: CGRect, collectionViewLayout layout: UICollectionViewLayout) {
        super.init(frame: frame, collectionViewLayout: layout)
        // Streaming and disclosures resize the hosted view without reconfiguring its collection cell.
        selfSizingInvalidation = .enabledIncludingConstraints
        NotificationCenter.default.addObserver(
            self, selector: #selector(returnsToForeground), name: UIApplication.willEnterForegroundNotification,
            object: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    private(set) var viewport = ChatViewportState()
    var captureReadingAnchor: (() -> ChatReadingAnchor?)?
    var itemTop: ((String) -> CGFloat?)?
    var itemFrame: ((String) -> CGRect?)?
    private var expansion: ChatExpansionAnchor?
    var viewportChanged: (() -> Void)?
    private var readingAnchor: ChatReadingAnchor?
    private var adjustingOffset = false
    private var scrollingToTarget = false
    private var measuredGeometry: ChatViewportGeometry?
    private var contentChangePending = true
    /// How long rows that just came on screen take to measure themselves.
    static let settling = 0.6
    /// The same after a jump to the end, short enough to leave an answer that starts right after it its motion.
    static let arriving = 0.25
    private static let followKey = "follow"
    private var follow = ChatFollow()
    /// When the list goes on to its end, while that is still to come.
    private var followDue: Double?
    /// Where the rows on screen started when the list last followed its end; nil while something else moves it.
    private var followedTops: [String: CGFloat]?
    /// Until then the end is taken at once: rows that just came on screen still measure themselves, and what was missed
    /// in the background is there already.
    private var jumpsUntil = 0.0
    /// Replaced by a test, which has no frames of its own.
    var clock: () -> Double = CACurrentMediaTime

    /// The offset the list is at or, while it follows its end, on its way to.
    var settledOffset: CGFloat {
        viewport.followsLatest && followedTops != nil ? geometry.bottom : contentOffset.y
    }

    var geometry: ChatViewportGeometry {
        ChatViewportGeometry(
            contentHeight: contentSize.height, height: bounds.height,
            topInset: adjustedContentInset.top, bottomInset: adjustedContentInset.bottom)
    }
    var userIsScrolling: Bool { isTracking || isDragging || isDecelerating || viewport.isInteracting }

    func prepareForContentChange() {
        contentChangePending = true
        if !viewport.followsLatest && !userIsScrolling { readingAnchor = captureReadingAnchor?() }
    }

    func beginUserScroll() {
        expansion = nil
        scrollingToTarget = false
        viewport.beginInteraction()
        readingAnchor = nil
        stopFollowing()
    }

    /// `staying` leaves the reader there while more comes in below, also where the end is in view.
    func finishUserScroll(staying: Bool = false) {
        guard viewport.isInteracting else { return }
        viewport.finishInteraction(geometry: geometry, offset: contentOffset.y)
        if staying { viewport.readHere() }
        readingAnchor = viewport.followsLatest ? nil : captureReadingAnchor?()
        setNeedsLayout()
    }

    /// Puts what stands `top` points under the top of a row at the top of the list, and leaves the reader there.
    func showInside(_ id: String, top: CGFloat) {
        guard let frame = itemFrame?(id) else { return }
        beginUserScroll()
        let start = -adjustedContentInset.top
        let end = max(start, contentSize.height + adjustedContentInset.bottom - bounds.height)
        contentOffset.y = min(max(frame.minY + top - adjustedContentInset.top, start), end)
        finishUserScroll(staying: true)
    }

    func changeDisclosure(
        id: String, followingID: String? = nil, throughEnd: Bool = false, expanding: Bool, headerOffset: CGFloat,
        animated: Bool
    ) {
        cancelProgrammaticScroll()
        viewport.readHere()
        contentChangePending = true
        readingAnchor = captureReadingAnchor?()
        expansion = nil
        guard expanding, let frame = itemFrame?(id) else { return }
        let end = expansionEnd(frame, followingID: followingID, throughEnd: throughEnd)
        expansion = ChatExpansionAnchor(
            id: id, followingID: followingID, throughEnd: throughEnd, headerOffset: headerOffset,
            initialHeight: end - frame.minY, animated: animated)
    }

    /// Where an opened row's content ends: at the row after it, at the end of the thread, or at its own end.
    private func expansionEnd(_ frame: CGRect, followingID: String?, throughEnd: Bool) -> CGFloat {
        followingID.flatMap { itemTop?($0) } ?? (throughEnd ? contentSize.height : frame.maxY)
    }

    private func cancelProgrammaticScroll() {
        scrollingToTarget = false
        stopFollowing()
        stopScrollingAndZooming()
    }

    /// Stands at the end from the next layout pass on, wherever it was. Rows that come on screen for it measure themselves
    /// only then, and the end they move is taken at once too.
    func goToLatest() {
        cancelProgrammaticScroll()
        expansion = nil
        readingAnchor = nil
        viewport.followLatest()
        jumpToEnd(for: Self.arriving)
        setNeedsLayout()
    }

    func scrollToTop(animated: Bool) {
        cancelProgrammaticScroll()
        expansion = nil
        readingAnchor = nil
        viewport.readHere()
        scroll(to: -adjustedContentInset.top, animated: animated)
    }

    private func scroll(to offset: CGFloat, animated: Bool) {
        scrollingToTarget = animated && abs(contentOffset.y - offset) >= 1
        setContentOffset(CGPoint(x: contentOffset.x, y: offset), animated: scrollingToTarget)
        if !scrollingToTarget && !viewport.followsLatest { readingAnchor = captureReadingAnchor?() }
        setNeedsLayout()
    }

    func finishProgrammaticScroll() {
        guard scrollingToTarget else { return }
        scrollingToTarget = false
        if !viewport.followsLatest { readingAnchor = captureReadingAnchor?() }
        contentChangePending = true
        setNeedsLayout()
    }

    private func revealExpansion() -> Bool {
        guard let expansion else { return false }
        guard let frame = itemFrame?(expansion.id) else {
            self.expansion = nil
            return false
        }
        let end = expansionEnd(frame, followingID: expansion.followingID, throughEnd: expansion.throughEnd)
        guard end - frame.minY > expansion.initialHeight + 1 else { return false }
        self.expansion = nil
        let top = frame.minY + expansion.headerOffset
        let target = CGRect(x: frame.minX, y: top, width: frame.width, height: max(0, end - top))
        scroll(to: geometry.revealing(target, from: contentOffset.y), animated: expansion.animated)
        return true
    }

    /// A page that went in above while the reader drags or the thread glides leaves the rows they see where they were.
    /// The anchor names every row in view, since loading the rest of a turn can fold the first ones away. The layout
    /// attributes say where they went without a layout pass, which would build cells at the old offset first. Then
    /// the scroll goes on from there at its own speed.
    func keepInPlace(_ anchor: ChatReadingAnchor) {
        guard let itemTop, let offset = anchor.offset(inset: adjustedContentInset.top, itemTop: itemTop),
            abs(contentOffset.y - offset) >= 0.5
        else { return }
        adjustingOffset = true
        contentOffset = CGPoint(x: contentOffset.x, y: offset)
        adjustingOffset = false
    }

    /// A picture that loads above the reader grows its row upwards, so what they read under it stays where it is.
    func holdEnd(of cell: UICollectionViewCell, while resize: () -> Void) {
        guard !viewport.followsLatest, !scrollingToTarget, let index = indexPath(for: cell) else { return resize() }
        let end = cell.frame.maxY - contentOffset.y
        resize()
        layoutIfNeeded()
        guard let frame = layoutAttributesForItem(at: index)?.frame else { return }
        adjustingOffset = true
        contentOffset = CGPoint(x: contentOffset.x, y: frame.maxY - end)
        adjustingOffset = false
        if !userIsScrolling { readingAnchor = captureReadingAnchor?() }
    }

    func targetOffset(_ proposed: CGPoint) -> CGPoint {
        guard !userIsScrolling, !scrollingToTarget, !viewport.followsLatest, let itemTop,
            let offset = readingAnchor?.offset(inset: adjustedContentInset.top, itemTop: itemTop)
        else { return proposed }
        return CGPoint(x: proposed.x, y: geometry.clamped(offset))
    }

    /// The rows may have been measured anew since the offset was last set. They stay where they are on screen, and from
    /// there the list goes to its end on the curve the words are written on.
    private func followEnd(moved: Bool) {
        let end = geometry.bottom
        let now = clock()
        var shift: CGFloat? = 0
        var shifts: [String: CGFloat] = [:]
        if let tops = followedTops {
            // The row that moved up the most holds its place: under one that grows the list has yet to go on, under one
            // that folds away it is at its end already.
            if moved {
                for (id, top) in tops { shifts[id] = itemTop?(id).map { $0 - top } }
                shift = shifts.values.min()
            }
        } else {
            follow.rest(at: contentOffset.y)
            followedTops = [:]
        }
        let drawn = follow.drawn(at: now).position
        if let shift, abs(end - drawn - shift) <= bounds.height, now >= jumpsUntil,
            easesFollowing
        {
            let before = (position: follow.position + shift, end: follow.end + shift)
            let wait = follow.go(to: end, shift: shift, lead: lead(from: drawn + shift), now: now)
            if let wait { goOn(after: wait) }
            place(follow.position)
            if (follow.position, follow.end) != before { visibleCells.forEach(drawBehind) }
            if let held = shifts.filter({ $0.value == shift }).keys.compactMap({ itemTop?($0) }).min() {
                closeGap(above: held, shift: shift, shifts: shifts)
            }
        } else {
            if now >= jumpsUntil { jumpsUntil = now + Self.settling }
            follow.rest(at: end)
            place(end)
            visibleCells.forEach(drawBehind)
        }
        let inset = contentOffset.y + adjustedContentInset.top
        followedTops = Dictionary(
            captureReadingAnchor?()?.rows.map { ($0.id, $0.distanceFromTop + inset) } ?? [],
            uniquingKeysWith: { first, _ in first })
    }

    /// How far the list may stand ahead of `drawn`: it drops a row it has passed, which is still on screen there. Under a
    /// long answer it can stand at the end right away, since every offset it takes costs SwiftUI a pass through that row.
    private func lead(from drawn: CGFloat) -> CGFloat {
        // What is under the header may go.
        let least = max(60, adjustedContentInset.top)
        let bottom = visibleCells.lazy.map(\.frame.maxY).filter { $0 > drawn + least + 1 }.min()
        return max(least, (bottom ?? 0) - 1 - drawn)
    }

    /// Text that moves while VoiceOver reads it would move under its cursor.
    private var easesFollowing: Bool {
        window != nil && !UIAccessibility.isReduceMotionEnabled && !UIAccessibility.isVoiceOverRunning
    }

    private func place(_ offset: CGFloat) {
        guard abs(contentOffset.y - offset) >= 0.1 else { return }
        adjustingOffset = true
        UIView.performWithoutAnimation { contentOffset = CGPoint(x: contentOffset.x, y: offset) }
        adjustingOffset = false
    }

    private func goOn(after wait: Double) {
        let due = clock() + wait
        if let followDue, followDue <= due { return }
        followDue = due
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
            // An earlier one took its place.
            guard let self, followDue == due else { return }
            followDue = nil
            setNeedsLayout()
        }
    }

    /// Draws a row as far behind its place as the list is ahead, and has Core Animation close that. An offset set on
    /// every frame would have SwiftUI go through every row on screen each time.
    func drawBehind(_ cell: UICollectionViewCell) {
        let now = clock()
        let drawn = follow.drawn(at: now)
        guard followedTops != nil, abs(follow.end - drawn.position) >= 0.1 else {
            return cell.layer.removeAnimation(forKey: Self.followKey)
        }
        // Past its place while the list has yet to go on, and held there, so a late frame shows no step back.
        let motion = spring(
            from: follow.position - drawn.position, to: follow.position - follow.end,
            velocity: drawn.velocity / (follow.end - drawn.position))
        motion.fillMode = .forwards
        motion.isRemovedOnCompletion = follow.position == follow.end
        motion.beginTime = cell.layer.convertTime(now, from: nil)
        cell.layer.add(motion, forKey: Self.followKey)
    }

    /// A row that goes away between two others leaves the ones above it where they were too, and they go to their place
    /// from there. Held to the row below, a question would jump down and come back up once its answer is done.
    private func closeGap(above held: CGFloat, shift: CGFloat, shifts: [String: CGFloat]) {
        for case let cell as ChatHostingCell in visibleCells {
            guard let id = cell.entryID, let own = shifts[id], own - shift >= 0.5, let top = itemTop?(id), top < held
            else { continue }
            let motion = spring(from: shift - own, to: 0)
            motion.beginTime = cell.layer.convertTime(clock(), from: nil)
            cell.layer.add(motion, forKey: nil)
        }
    }

    /// Moves a layer on the curve of the words, on top of where it is.
    private func spring(from: CGFloat, to: CGFloat, velocity: CGFloat = 0) -> CASpringAnimation {
        let motion = CASpringAnimation(keyPath: "position.y")
        motion.isAdditive = true
        motion.fromValue = from
        motion.toValue = to
        motion.mass = 1
        motion.stiffness = ChatSpring.pace * ChatSpring.pace
        motion.damping = 2 * ChatSpring.pace
        motion.initialVelocity = velocity
        motion.duration = motion.settlingDuration
        motion.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        return motion
    }

    /// Stops where the rows are drawn now, so whatever moves the list next starts from what a person sees.
    func stopFollowing() {
        guard followedTops != nil else { return }
        place(follow.drawn(at: clock()).position)
        followedTops = nil
        visibleCells.forEach(drawBehind)
    }

    /// A touch lands on what is drawn, which is not where the list has its rows while they move.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let behind = followedTops == nil ? 0 : follow.position - follow.drawn(at: clock()).position
        return super.hitTest(CGPoint(x: point.x, y: point.y - behind), with: event)
    }

    func jumpToEnd(for seconds: Double) { jumpsUntil = clock() + seconds }

    @objc private func returnsToForeground() { jumpToEnd(for: ChatPacer.missedWindow) }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stopFollowing() } else { jumpToEnd(for: Self.settling) }
    }

    override func layoutSubviews() {
        let resizingViewport =
            measuredGeometry.map {
                $0.height != bounds.height || $0.topInset != adjustedContentInset.top
                    || $0.bottomInset != adjustedContentInset.bottom
            } ?? false
        let animatesViewport = resizingViewport && !UIAccessibility.isReduceMotionEnabled
        // Keyboard and composer resizing inherit their enclosing animation; streamed row sizing stays immediate, also
        // for a row of an earlier page that takes its real height while the reader scrolls past it.
        if scrollingToTarget || animatesViewport {
            super.layoutSubviews()
        } else {
            UIView.performWithoutAnimation { super.layoutSubviews() }
        }
        defer { viewportChanged?() }
        // A blocked pass leaves what it saw for the first idle one, so a change during a drag is not forgotten.
        guard !adjustingOffset, !userIsScrolling, !scrollingToTarget, bounds.height > 0 else {
            contentChangePending = true
            return
        }
        let currentGeometry = geometry
        // Following holds on every idle pass, so a native offset change while typing returns to the latest message.
        let moved = contentChangePending || measuredGeometry != currentGeometry
        let needsRestoration = viewport.followsLatest || moved
        measuredGeometry = currentGeometry
        contentChangePending = false
        if revealExpansion() { return }
        guard needsRestoration else { return }
        if viewport.followsLatest && !animatesViewport { return followEnd(moved: moved) }
        stopFollowing()
        let anchorOffset = itemTop.flatMap { readingAnchor?.offset(inset: adjustedContentInset.top, itemTop: $0) }
        if let offset = viewport.offset(geometry: geometry, readingAnchor: anchorOffset),
            abs(contentOffset.y - offset) >= 1
        {
            adjustingOffset = true
            let target = CGPoint(x: contentOffset.x, y: offset)
            if animatesViewport {
                contentOffset = target
            } else {
                UIView.performWithoutAnimation { contentOffset = target }
            }
            adjustingOffset = false
        }
        // Hosted text can finish measuring after a snapshot. Keep the same reading position on those later passes too.
        if !viewport.followsLatest { readingAnchor = captureReadingAnchor?() }
    }
}

@MainActor
final class ChatTimelineController: UIViewController, UICollectionViewDelegate, UIGestureRecognizerDelegate {
    var dismissKeyboard: () -> Void = {}
    var onReadsBackChanged: (Bool) -> Void = { _ in }
    var onMessagesBelowChanged: (Bool) -> Void = { _ in }
    var onNearTop: () -> Void = {}
    var onViewportHeightChanged: (CGFloat) -> Void = { _ in }
    private var lastScrollCommand = 0
    private var lastItemScrollCommand = 0
    private var requestedItem: String?
    private var messagesBelow = false
    private var readsBack = false
    private var composerFolded = false
    private var foldingComposer: AnyView?
    private var composerMoves = false
    private var foldedHeight: CGFloat = 0
    private let client: any MachineRequesting
    private let chatID: String
    private var uiModels: ChatUiModels?
    private let workspace: MobileWorkspace?
    private var presentation: ChatPresentation
    init(
        client: any MachineRequesting, chatID: String, presentation: ChatPresentation, uiModels: ChatUiModels? = nil,
        workspace: MobileWorkspace? = nil
    ) {
        self.presentation = presentation
        self.lastItemScrollCommand = presentation.scrollRequest
        lastScrollCommand = presentation.latestRequest
        messagesShown = presentation.messagesAdded
        self.client = client
        self.chatID = chatID
        self.uiModels = uiModels
        self.workspace = workspace
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    private var collection: ChatTimelineCollection!
    private var source: UICollectionViewDiffableDataSource<Int, String>!
    private var items: [String: ChatTimelineEntry] = [:]
    private var shownRows = ChatShownRows()
    private var paddings: [String: ChatRowPadding] = [:]
    private var lastRevision = -1
    private var messagesShown = 0
    private var pendingUpdate: ([ChatTimelineEntry], Int)?
    private var displayLink: CADisplayLink?
    private var applyingSnapshot = false
    private var composerHost: ChatComposerHost?
    /// The composer on the keyboard, or half the home indicator's area up while none is up.
    private var composerBottom: NSLayoutConstraint?
    /// How far a docked keyboard reaches up into the view, read from the keyboard's own frame. This view's keyboard
    /// layout guide could be an empty rect at the window's top before and while a keyboard showed, and held to it the
    /// timeline folded away and the composer went under the navigation bar or the keyboard.
    private var keyboardOverlap: CGFloat = 0
    /// Where a finger has dragged the keyboard down to, until the notification of its way out or back up.
    private var draggedOverlap: CGFloat?
    private var latestButtonHost: UIHostingController<AnyView>?
    private var statusHost: UIHostingController<AnyView>?
    private var statusContainer: UIView?
    private var statusTopConstraint: NSLayoutConstraint?
    private var statusBottomConstraint: NSLayoutConstraint?
    private var viewportInsets = UIEdgeInsets.zero
    private var reportedViewportHeight: CGFloat = 0
    private var timelineBottom: NSLayoutConstraint!
    private var loggedLayout = ""

    override func loadView() {
        view = ChatTimelineRootView()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        KeyboardPresence.watch()
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillMove), name: name, object: nil)
        }
        var configuration = UICollectionLayoutListConfiguration(appearance: .plain)
        configuration.showsSeparators = false
        configuration.backgroundColor = MobileStyle.surfaceColor
        let layout = UICollectionViewCompositionalLayout { _, environment in
            NSCollectionLayoutSection.list(using: configuration, layoutEnvironment: environment)
        }
        layout.configuration.contentInsetsReference = .none
        collection = ChatTimelineCollection(frame: .zero, collectionViewLayout: layout)
        collection.keyboardDismissMode = .interactive
        collection.contentInsetAdjustmentBehavior = .never
        collection.alwaysBounceVertical = true
        collection.translatesAutoresizingMaskIntoConstraints = false
        collection.accessibilityIdentifier = "chat.timeline"
        collection.delegate = self
        collection.viewportChanged = { [weak self] in self?.reportViewportPosition() }
        answerVisibleEntries()
        let tap = UITapGestureRecognizer(target: self, action: #selector(dismissComposerKeyboard))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        collection.addGestureRecognizer(tap)
        let touch = UILongPressGestureRecognizer(target: self, action: #selector(holdTimeline))
        touch.minimumPressDuration = 0
        touch.cancelsTouchesInView = false
        touch.delaysTouchesEnded = false
        touch.delegate = self
        collection.addGestureRecognizer(touch)
        collection.captureReadingAnchor = { [weak self] in self?.visibleAnchor() }
        collection.itemFrame = { [weak self] id in
            guard let self, let index = self.source.indexPath(for: id) else { return nil }
            return self.collection.layoutAttributesForItem(at: index)?.frame
        }
        collection.itemTop = { [weak self] id in self?.collection.itemFrame?(id)?.minY }
        view.addSubview(collection)
        setContentScrollView(collection, for: .top)
        timelineBottom = collection.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        NSLayoutConstraint.activate([
            collection.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collection.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collection.topAnchor.constraint(equalTo: view.topAnchor),
            timelineBottom,
        ])
        collection.panGestureRecognizer.addTarget(self, action: #selector(followDraggedKeyboard))
        let registration = UICollectionView.CellRegistration<ChatHostingCell, String> {
            [weak self] cell, _, id in
            guard let self, let item = self.items[id] else { return }
            cell.entryID = id
            self.shownRows.build(item)
            cell.host(in: self) {
                ChatEntryView(
                    entry: item, presentation: self.presentation, client: self.client, chatID: self.chatID,
                    workspace: self.workspace
                )
                .environment(\.chatUiModels, self.uiModels)
                .environment(\.chatTimelineID, self.shownRows.timeline)
                .environment(
                    \.chatPictureWillDraw, ChatPictureWillDrawAction { [weak cell] in cell?.pictureWillDraw(top: $0) }
                )
                .environment(
                    \.chatRevealInside,
                    ChatPictureWillDrawAction { [weak self] in self?.collection.showInside(id, top: $0) }
                )
                .id(id)
                .environment(
                    \.chatWillExpand,
                    ChatWillExpandAction(id: id) { [weak self] expanding, headerOffset in
                        guard let self else { return }
                        // A turn and a run of calls open rows of their own under theirs.
                        let opensRows = item.kind == .turnFold || item.kind == .tools
                        let ids = self.source.snapshot().itemIdentifiers
                        let next = ids.firstIndex(of: id).flatMap { index in
                            ids.indices.contains(index + 1) ? ids[index + 1] : nil
                        }
                        self.collection.changeDisclosure(
                            id: id, followingID: opensRows ? next : nil, throughEnd: opensRows && next == nil,
                            expanding: expanding, headerOffset: headerOffset,
                            animated: !UIAccessibility.isReduceMotionEnabled)
                    }
                )
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .fixedSize(horizontal: false, vertical: true)
                // The collection owns toolbar and keyboard insets; individual messages must scroll through them.
                .ignoresSafeArea()
                .transaction { transaction in
                    transaction.animation = nil
                    transaction.disablesAnimations = true
                }
                .padding(.horizontal, ChatTimeline.rowInset)
                .padding(.top, self.paddings[id]?.top ?? ChatRowPadding.prose)
                .padding(.bottom, self.paddings[id]?.bottom ?? ChatRowPadding.prose)
                .coordinateSpace(name: "chat.row")
            }
            cell.backgroundConfiguration = .clear()
        }
        source = UICollectionViewDiffableDataSource<Int, String>(collectionView: collection) { collection, index, id in
            collection.dequeueConfiguredReusableCell(using: registration, for: index, item: id)
        }
    }

    func bind(_ presentation: ChatPresentation, uiModels: ChatUiModels?) {
        guard self.presentation !== presentation else { return }
        self.presentation = presentation
        self.uiModels = uiModels
        collection?.jumpToEnd(for: ChatTimelineCollection.settling)
        lastItemScrollCommand = presentation.scrollRequest
        lastScrollCommand = presentation.latestRequest
        messagesShown = presentation.messagesAdded
        requestedItem = nil
        lastRevision = -1
        items = [:]
        answerVisibleEntries()
    }

    private func answerVisibleEntries() {
        presentation.visibleEntryIDs = { [weak self] in
            guard let self, self.collection != nil else { return [] }
            return self.visibleRows().rows.map(\.id)
        }
    }

    /// The rows that show between the insets, top to bottom, and where that visible part starts.
    private func visibleRows() -> (top: CGFloat, rows: [(id: String, frame: CGRect)]) {
        let top = collection.contentOffset.y + collection.adjustedContentInset.top
        let bottom = collection.contentOffset.y + collection.bounds.height - collection.adjustedContentInset.bottom
        let rows = collection.indexPathsForVisibleItems.sorted().compactMap { index -> (id: String, frame: CGRect)? in
            guard let id = source.itemIdentifier(for: index),
                let frame = collection.layoutAttributesForItem(at: index)?.frame, frame.maxY > top, frame.minY < bottom
            else { return nil }
            return (id, frame)
        }
        return (top, rows)
    }

    func setViewportInsets(top: CGFloat, bottom: CGFloat) {
        loadViewIfNeeded()
        viewportInsets = UIEdgeInsets(top: max(0, top), left: 0, bottom: max(0, bottom), right: 0)
        updateViewportInsets()
    }

    private func updateViewportInsets() {
        var insets = viewportInsets
        if let composerCover { insets.bottom = composerCover }
        statusTopConstraint?.constant = insets.top
        statusBottomConstraint?.constant = -insets.bottom
        guard collection.contentInset != insets else { return }
        collection.prepareForContentChange()
        collection.contentInset = insets
        collection.verticalScrollIndicatorInsets = insets
        collection.setNeedsLayout()
        collection.layoutIfNeeded()
    }

    /// How much of the timeline's bottom the composer covers, the gap under it included, as if nothing of it were
    /// folded: the messages stay where they are while it folds.
    private var composerCover: CGFloat? {
        composerHost.map { max(0, collection.frame.maxY - $0.view.frame.minY) + foldedHeight }
    }

    /// Slides the composer to its new height as one move of its layer. The messages take no part in it.
    private func foldComposer() {
        guard let content = foldingComposer, let host = composerHost else { return }
        foldingComposer = nil
        let before = host.view.frame.height + foldedHeight
        composerMoves = true
        let move = {
            host.content = content
            host.view.layoutIfNeeded()
            host.view.invalidateIntrinsicContentSize()
            self.view.layoutIfNeeded()
        }
        if view.window == nil || UIAccessibility.isReduceMotionEnabled {
            move()
        } else {
            UIView.animate(
                springDuration: 0.35, bounce: 0, options: [.allowUserInteraction, .beginFromCurrentState],
                animations: move)
        }
        composerMoves = false
        foldedHeight = composerFolded ? max(0, before - host.view.frame.height) : 0
        updateComposerCover()
    }

    func setComposer(_ content: AnyView?, folded: Bool = false, latestButton: AnyView?) {
        loadViewIfNeeded()
        guard let content else {
            removeHost(&latestButtonHost)
            if let composerHost { remove(composerHost) }
            composerHost = nil
            composerBottom = nil
            applyKeyboard()
            view.keyboardLayoutGuide.keyboardDismissPadding = 0
            return
        }
        if composerHost != nil {
            if folded != composerFolded {
                composerFolded = folded
                foldingComposer = content
                // Out of the update that brought it, or the host renders later and jumps to its new size.
                DispatchQueue.main.async { [weak self] in self?.foldComposer() }
            } else if foldingComposer != nil {
                foldingComposer = content
            } else {
                composerHost?.content = content
            }
        } else {
            composerFolded = folded
            let host = ChatComposerHost(content: content, width: view.bounds.width)
            host.laidOut = { [weak self] in self?.updateComposerCover() }
            install(host)
            composerHost = host
            chatPresentationLog.notice("composer host added")
            // On the keyboard while it is up, and half the home indicator's area up while it is down, which sits the
            // pills close to the edge without meeting its corners. The timeline keeps running behind the composer.
            let bottom = host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
            composerBottom = bottom
            NSLayoutConstraint.activate([
                host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                bottom,
            ])
            applyKeyboard()
        }
        if let latestButton, let composerHost {
            if let latestButtonHost {
                latestButtonHost.rootView = latestButton
            } else {
                let host = addHost(latestButton)
                latestButtonHost = host
                NSLayoutConstraint.activate([
                    host.view.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                    // The dock carries 12 pt of padding above its first row, so this leaves 16 pt to what shows.
                    host.view.bottomAnchor.constraint(equalTo: composerHost.view.topAnchor, constant: -4),
                    host.view.widthAnchor.constraint(equalToConstant: 44),
                    host.view.heightAnchor.constraint(equalToConstant: 44),
                ])
            }
        } else {
            removeHost(&latestButtonHost)
        }
    }

    func setStatus(_ content: AnyView?) {
        loadViewIfNeeded()
        guard let content else {
            removeHost(&statusHost)
            statusContainer?.removeFromSuperview()
            statusContainer = nil
            statusTopConstraint = nil
            statusBottomConstraint = nil
            return
        }
        // Keep SwiftUI at its intrinsic height so UIKit animates its position with the keyboard.
        let sizedContent = AnyView(content.fixedSize(horizontal: false, vertical: true))
        if let statusHost {
            statusHost.rootView = sizedContent
        } else {
            let container = UIView()
            container.translatesAutoresizingMaskIntoConstraints = false
            container.isUserInteractionEnabled = false
            container.clipsToBounds = true
            view.addSubview(container)
            statusContainer = container
            let top = container.topAnchor.constraint(equalTo: collection.topAnchor)
            let bottom = container.bottomAnchor.constraint(equalTo: collection.bottomAnchor)
            statusTopConstraint = top
            statusBottomConstraint = bottom
            let host = addHost(sizedContent, in: container)
            statusHost = host
            NSLayoutConstraint.activate([
                container.leadingAnchor.constraint(equalTo: collection.leadingAnchor),
                container.trailingAnchor.constraint(equalTo: collection.trailingAnchor),
                top, bottom,
                host.view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                host.view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
                host.view.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            ])
        }
        updateViewportInsets()
    }

    private func addHost(_ content: AnyView, in container: UIView? = nil) -> UIHostingController<AnyView> {
        let host = UIHostingController(rootView: content)
        install(host, in: container)
        return host
    }

    private func install(_ host: UIHostingController<AnyView>, in container: UIView? = nil) {
        host.safeAreaRegions = []
        host.sizingOptions = [.intrinsicContentSize]
        host.view.backgroundColor = .clear
        host.view.tintColor = MobileStyle.accentColor
        host.view.translatesAutoresizingMaskIntoConstraints = false
        addChild(host)
        (container ?? view).addSubview(host.view)
        host.didMove(toParent: self)
    }

    private func removeHost(_ host: inout UIHostingController<AnyView>?) {
        guard let removing = host else { return }
        remove(removing)
        host = nil
    }

    private func remove(_ host: UIViewController) {
        host.willMove(toParent: nil)
        host.view.removeFromSuperview()
        host.removeFromParent()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        applyKeyboard()
    }

    /// The timeline ends on the keyboard and the composer sits on it; while none is up, the composer stands half the
    /// home indicator's area up, close to the edge without meeting its corners, and the timeline runs on behind it.
    /// Without a composer nothing here takes text, so the timeline keeps its full height under a keyboard.
    private func applyKeyboard() {
        let overlap = composerHost == nil ? 0 : draggedOverlap ?? keyboardOverlap
        timelineBottom.constant = -overlap
        composerBottom?.constant = -max(overlap, view.safeAreaInsets.bottom / 2)
    }

    /// A keyboard under a finger posts no notification until it is let go, so the edge the composer left on it says
    /// where it is meanwhile.
    @objc private func followDraggedKeyboard() {
        guard collection.isTracking else { return }
        let dragged = draggedKeyboardOverlap
        guard dragged != draggedOverlap else { return }
        draggedOverlap = dragged
        applyKeyboard()
    }

    private var draggedKeyboardOverlap: CGFloat? {
        guard let edge = ComposerKeyboardEdge.onKeyboard, let screen = view.window?.windowScene?.screen else {
            return nil
        }
        let top = view.convert(edge.convert(edge.bounds, to: screen.coordinateSpace), from: screen.coordinateSpace).minY
        let overlap = max(0, view.bounds.maxY - top)
        return overlap < keyboardOverlap - 0.5 ? overlap : nil
    }

    /// Moves along with the keyboard, in its own duration and curve.
    @objc private func keyboardWillMove(_ notification: Notification) {
        let overlap = keyboardOverlap(of: KeyboardPresence.frame)
        guard overlap != keyboardOverlap || draggedOverlap != nil else { return }
        keyboardOverlap = overlap
        draggedOverlap = nil
        guard view.window != nil else {
            applyKeyboard()
            return
        }
        let info = notification.userInfo ?? [:]
        let duration = (info[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        let curve = (info[UIResponder.keyboardAnimationCurveUserInfoKey] as? Int) ?? 7
        view.layoutIfNeeded()
        applyKeyboard()
        UIView.animate(
            withDuration: duration, delay: 0,
            options: [UIView.AnimationOptions(rawValue: UInt(curve) << 16), .beginFromCurrentState]
        ) {
            self.view.layoutIfNeeded()
        }
    }

    /// How far a keyboard, in screen coordinates, reaches up into this view. A floating or undocked keyboard leaves
    /// the bottom free and covers nothing here.
    private func keyboardOverlap(of frame: CGRect?) -> CGFloat {
        guard let frame, !frame.isEmpty, let screen = view.window?.windowScene?.screen else { return 0 }
        let local = view.convert(frame, from: screen.coordinateSpace)
        guard local.maxY >= view.bounds.maxY - 1 else { return 0 }
        return min(view.bounds.height, max(0, view.bounds.maxY - local.minY))
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        composerHost?.width = view.bounds.width
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // A chat that comes on screen while a keyboard is up, or a view that changed its size under one.
        let overlap = keyboardOverlap(of: KeyboardPresence.frame)
        if overlap != keyboardOverlap {
            keyboardOverlap = overlap
            draggedOverlap = nil
            applyKeyboard()
            view.setNeedsLayout()
        }
        updateComposerCover()
        let height = max(0, collection.bounds.height - viewportInsets.top)
        // A finger that drags the keyboard away changes it on every frame, and each report draws the whole screen again.
        if height != reportedViewportHeight, !collection.isTracking {
            reportedViewportHeight = height
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.onViewportHeightChanged(self.reportedViewportHeight)
            }
        }
        logLayout()
    }

    private func updateComposerCover() {
        guard !composerMoves else { return }
        updateViewportInsets()
        // The cover differs by a rounding error from one layout to the next, which set the padding anew on nearly
        // every frame of a dragged keyboard.
        if let composerCover, abs(view.keyboardLayoutGuide.keyboardDismissPadding - composerCover) > 0.5 {
            view.keyboardLayoutGuide.keyboardDismissPadding = composerCover
        }
    }

    /// Every frame the screen is made of, logged when it moved; a collapse is an error, so it shows without debug
    /// messages.
    private func logLayout() {
        let composer = composerHost?.view.frame ?? .zero
        let safe = view.safeAreaInsets
        let line =
            "view \(Int(view.bounds.width))x\(Int(view.bounds.height)) window \(view.window != nil) "
            + "safe \(Int(safe.top))/\(Int(safe.bottom)) keyboard \(Int(keyboardOverlap)) "
            + "timeline \(Int(collection.frame.minY))+\(Int(collection.frame.height)) "
            + "composer \(Int(composer.minY))+\(Int(composer.height)) inset \(Int(collection.contentInset.bottom))"
        guard line != loggedLayout else { return }
        loggedLayout = line
        let collapsed =
            view.window == nil || view.bounds.height < 1 || collection.frame.height < view.bounds.height / 3
            || (composerHost != nil && (composer.minY < safe.top || composer.height < 1))
        if collapsed {
            chatPresentationLog.error("layout collapsed: \(line, privacy: .public)")
        } else {
            chatPresentationLog.debug("layout \(line, privacy: .public)")
        }
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        let name = parent.map { String(describing: type(of: $0)) } ?? "no parent"
        chatPresentationLog.notice("timeline moved to \(name, privacy: .public)")
    }

    func scrollToLatest(command: Int) {
        guard command != lastScrollCommand else { return }
        lastScrollCommand = command
        loadViewIfNeeded()
        collection.goToLatest()
        collection.layoutIfNeeded()
    }

    func scrollToItem(_ id: String?, command: Int) {
        guard command != lastItemScrollCommand else { return }
        lastItemScrollCommand = command
        requestedItem = id
        fulfillItemScroll()
    }

    private func fulfillItemScroll() {
        guard pendingUpdate == nil, !applyingSnapshot, let id = requestedItem,
            let index = source.indexPath(for: id)
        else { return }
        requestedItem = nil
        collection.beginUserScroll()
        collection.layoutIfNeeded()
        collection.scrollToItem(at: index, at: .top, animated: false)
        collection.finishUserScroll(staying: presentation.revealStays)
    }

    /// A page that waits to go in has not moved the reader away from the top yet, so it asks for none.
    func askForEarlierNearTop() {
        guard pendingUpdate == nil, !applyingSnapshot, collection.geometry.isNearTop(collection.contentOffset.y) else {
            return
        }
        DispatchQueue.main.async { [weak self] in self?.onNearTop() }
    }

    private func reportViewportPosition() {
        askForEarlierNearTop()
        let back = collection.geometry.readsBack(collection.settledOffset, before: readsBack)
        if back != readsBack {
            readsBack = back
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.onReadsBackChanged(self.readsBack)
            }
        }
        let below = !collection.geometry.isNearBottom(collection.settledOffset)
        guard below != messagesBelow else { return }
        messagesBelow = below
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.onMessagesBelowChanged(self.messagesBelow)
        }
    }

    /// A finger on the list stops it at once, and following goes on when it leaves without a scroll.
    @objc private func holdTimeline(_ touch: UILongPressGestureRecognizer) {
        switch touch.state {
        case .began: collection.stopFollowing()
        case .ended, .cancelled, .failed: collection.setNeedsLayout()
        default: break
        }
    }

    @objc private func dismissComposerKeyboard() {
        dismissKeyboard()
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool { true }

    func update(entries values: [ChatTimelineEntry], revision: Int) {
        guard revision != lastRevision else { return }
        loadViewIfNeeded()
        pendingUpdate = (values, revision)
        scheduleUpdate()
    }

    private func scheduleUpdate() {
        guard displayLink == nil, !applyingSnapshot, pendingUpdate != nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(flushUpdate))
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func flushUpdate() {
        displayLink?.invalidate()
        displayLink = nil
        guard let (values, revision) = pendingUpdate, !applyingSnapshot else { return }
        // Idle passes of the layout restore the reading anchor, and a scroll blocks them, so a page that goes in
        // above during one holds the rows in view itself.
        let first = source.snapshot().itemIdentifiers.first
        let prepends = first != nil && values.first?.id != first
        let held = collection.userIsScrolling && prepends ? visibleAnchor() : nil
        pendingUpdate = nil
        collection.prepareForContentChange()
        // Whoever sent it, a message shows right away to a reader at the end. One who reads back stays where they are.
        let sent = presentation.messagesAdded != messagesShown && collection.viewport.followsLatest
        messagesShown = presentation.messagesAdded
        if sent { collection.goToLatest() }
        let interactionRevision = collection.viewport.interactionRevision
        let previous = items
        let previousPaddings = paddings
        let entries = values
        items = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { _, newest in newest })
        paddings = Dictionary(
            zip(entries.map(\.id), ChatRowPadding.rows(entries.map(\.rhythm))),
            uniquingKeysWith: { _, newest in newest })
        let ids = entries.map(\.id)
        let existingIDs = source.snapshot().itemIdentifiers
        var snapshot = source.snapshot()
        if snapshot.sectionIdentifiers.isEmpty { snapshot.appendSections([0]) }
        if ids.starts(with: existingIDs) {
            snapshot.appendItems(Array(ids.dropFirst(existingIDs.count)))
        } else {
            snapshot.deleteAllItems()
            snapshot.appendSections([0])
            snapshot.appendItems(ids)
        }
        let existing = Set(existingIDs)
        let changed = ids.filter {
            existing.contains($0) && (previous[$0] != items[$0] || previousPaddings[$0] != paddings[$0])
        }
        snapshot.reconfigureItems(changed)
        lastRevision = revision
        applyingSnapshot = true
        UIView.performWithoutAnimation {
            source.apply(snapshot, animatingDifferences: false) { [weak self] in
                guard let self else { return }
                self.applyingSnapshot = false
                if self.lastRevision == revision,
                    self.collection.viewport.interactionRevision == interactionRevision,
                    !self.collection.userIsScrolling
                {
                    self.collection.setNeedsLayout()
                    UIView.performWithoutAnimation { self.collection.layoutIfNeeded() }
                }
                self.fulfillItemScroll()
                self.scheduleUpdate()
            }
            // Right after the apply, which a main-queue caller gets synchronously: the completion can come a frame
            // later, and that frame would show the shifted rows. While the snapshot still counts as applying, so the
            // offset of the moment before the shift asks for no page.
            if let held { collection.keepInPlace(held) }
            if sent { collection.layoutIfNeeded() }
        }
    }

    private func visibleAnchor() -> ChatReadingAnchor? {
        let visible = visibleRows()
        guard !visible.rows.isEmpty else { return nil }
        return ChatReadingAnchor(
            rows: visible.rows.map { ChatReadingAnchor.Row(id: $0.id, distanceFromTop: $0.frame.minY - visible.top) })
    }

    func collectionView(
        _ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath
    ) {
        collection.drawBehind(cell)
        rowShows(true, in: cell)
    }

    func collectionView(
        _ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt indexPath: IndexPath
    ) {
        // A row that is built again may show in its new cell before the old one goes.
        let id = (cell as? ChatHostingCell)?.entryID
        guard !collection.visibleCells.contains(where: { $0 !== cell && ($0 as? ChatHostingCell)?.entryID == id })
        else { return }
        rowShows(false, in: cell)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        for cell in collection.visibleCells { rowShows(true, in: cell) }
    }

    /// Told from here, since the view in a cell that left the screen is kept for the next row and does not disappear.
    private func rowShows(_ shows: Bool, in cell: UICollectionViewCell) {
        guard let id = (cell as? ChatHostingCell)?.entryID else { return }
        if !shows {
            shownRows.leave(id)
        } else if let entry = items[id] {
            shownRows.enter(entry)
        }
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { collection.beginUserScroll() }
    func scrollViewDidScroll(_ scrollView: UIScrollView) { reportViewportPosition() }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { collection.finishProgrammaticScroll() }
    /// The system's own scroll to the top is no scroll the timeline knows of, so its layout passes would put the
    /// reader back where they read; the timeline runs it as one of its own.
    func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
        collection.scrollToTop(animated: !UIAccessibility.isReduceMotionEnabled)
        return false
    }
    func collectionView(
        _ collectionView: UICollectionView, targetContentOffsetForProposedContentOffset proposedContentOffset: CGPoint
    ) -> CGPoint {
        collection.targetOffset(proposedContentOffset)
    }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        // Reports the height the drag left out.
        view.setNeedsLayout()
        if !decelerate {
            collection.finishUserScroll()
            scheduleUpdate()
        }
    }
    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
        collection.finishUserScroll()
        scheduleUpdate()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        chatPresentationLog.notice("timeline appeared")
        scheduleUpdate()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        chatPresentationLog.notice("timeline disappeared")
        displayLink?.invalidate()
        displayLink = nil
        for cell in collection.visibleCells { rowShows(false, in: cell) }
    }
}

/// Where the keyboard ends up, in screen coordinates, or nil while none is up; also for a chat that opens while one
/// already is. Watched before any chat's own observer, so a chat reads the new frame when it hears of it.
@MainActor private enum KeyboardPresence {
    private(set) static var frame: CGRect?
    private static var observers: [NSObjectProtocol] = []

    static func watch() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) {
                notification in
                let end = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                MainActor.assumeIsolated { frame = end }
            },
            center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { frame = nil }
            },
        ]
    }
}

/// The composer's host, which tells the timeline each time it laid itself out: the composer can settle its height
/// after the timeline's own pass, and the latest message would then sit under the field until the next one.
private final class ChatComposerHost: UIHostingController<AnyView> {
    var laidOut: (() -> Void)?
    var content: AnyView { didSet { show() } }
    /// SwiftUI reports a new intrinsic size only when the size at no given width changes, and there a draft is one line
    /// however long it is. At a width of its own the content has one height, so the host always takes that.
    var width: CGFloat { didSet { if width != oldValue { show() } } }

    init(content: AnyView, width: CGFloat) {
        self.content = content
        self.width = width
        super.init(rootView: Self.sized(content, width))
    }

    @available(*, unavailable) required dynamic init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    private func show() { rootView = Self.sized(content, width) }

    private static func sized(_ content: AnyView, _ width: CGFloat) -> AnyView {
        AnyView(content.frame(width: width > 0 ? width : nil))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        laidOut?()
    }
}

/// Logs the tint going dim and back, which is how the chat sees a menu, sheet or alert open over it, with what the
/// window presents at that moment.
private final class ChatTimelineRootView: UIView {
    override func tintColorDidChange() {
        super.tintColorDidChange()
        var presented: [String] = []
        var next = window?.rootViewController?.presentedViewController
        while let controller = next {
            presented.append(String(describing: type(of: controller)))
            next = controller.presentedViewController
        }
        let tint = tintAdjustmentMode == .dimmed ? "dimmed" : "normal"
        let over = presented.isEmpty ? "nothing" : presented.joined(separator: " > ")
        chatPresentationLog.notice("tint \(tint, privacy: .public), presented: \(over, privacy: .public)")
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        chatPresentationLog.notice("timeline \(self.window == nil ? "left" : "entered", privacy: .public) the window")
    }
}

final class ChatHostingCell: UICollectionViewListCell {
    var entryID: String?
    private let hosting = UIHostingController(rootView: AnyView(EmptyView()))
    private var resizePending = false
    private var growsUpwards = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        // Scroll cells own their insets. Window safe areas must never reposition a message inside its cell.
        hosting.safeAreaRegions = []
        hosting.view.backgroundColor = .clear
        // Not by constraints, for which Auto Layout asks a view its ideal size and baselines on every change of its
        // height, and an answer lays out every block it has to say those.
        hosting.view.frame = contentView.bounds
        hosting.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        contentView.addSubview(hosting.view)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    /// Called right before a picture takes the place of its smaller stand-in, `top` points under the top of the row.
    func pictureWillDraw(top: CGFloat) {
        guard let list = superview as? ChatTimelineCollection else { return }
        growsUpwards = frame.minY + top < list.contentOffset.y + list.adjustedContentInset.top
    }

    func host<Content: View>(in parent: UIViewController, @ViewBuilder content: () -> Content) {
        if hosting.parent !== parent {
            hosting.willMove(toParent: nil)
            hosting.removeFromParent()
            parent.addChild(hosting)
            hosting.didMove(toParent: parent)
        }
        growsUpwards = false
        hosting.rootView = AnyView(
            ChatRowTop {
                content()
                    .fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGSize.self) {
                        $0.size
                    } action: { [weak self] size in
                        self?.contentSizeChanged(size)
                    }
            }
        )
    }

    override func preferredLayoutAttributesFitting(_ layoutAttributes: UICollectionViewLayoutAttributes)
        -> UICollectionViewLayoutAttributes
    {
        let attributes = layoutAttributes.copy() as! UICollectionViewLayoutAttributes
        let size = hosting.sizeThatFits(in: CGSize(width: attributes.size.width, height: .greatestFiniteMagnitude))
        attributes.size.height = ceil(size.height)
        return attributes
    }

    private func contentSizeChanged(_ size: CGSize) {
        // Intrinsic sizing uses an unspecified width, so wrapping can grow without changing that ideal height.
        guard abs(size.width - contentView.bounds.width) < 1,
            abs(ceil(size.height) - bounds.height) >= 1, !resizePending
        else { return }
        resizePending = true
        // SwiftUI can report several sizes while parsing Markdown. Invalidate outside its current layout pass.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.resizePending = false
            let resize = {
                self.contentView.invalidateIntrinsicContentSize()
                self.invalidateIntrinsicContentSize()
            }
            let list = self.growsUpwards ? self.superview as? ChatTimelineCollection : nil
            self.growsUpwards = false
            UIView.performWithoutAnimation {
                if let list { list.holdEnd(of: self, while: resize) } else { resize() }
            }
        }
    }
}

/// Holds a row to the top of its cell. The cell takes the height of what it shows a pass later, and SwiftUI would center
/// it in there until then, half a line too high while an answer grows.
private struct ChatRowTop: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews.first?.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)) ?? .zero
        guard let height = proposal.height, height < .greatestFiniteMagnitude else { return size }
        return CGSize(width: size.width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
    }
}

extension EnvironmentValues {
    @Entry var chatWillExpand = ChatWillExpandAction()
    @Entry var chatPictureWillDraw = ChatPictureWillDrawAction()
    /// Scrolls to what stands this many points under the top of the row.
    @Entry var chatRevealInside = ChatPictureWillDrawAction()
}

struct ChatPictureWillDrawAction: Equatable {
    private let action: (CGFloat) -> Void

    init(action: @escaping (CGFloat) -> Void = { _ in }) { self.action = action }

    func callAsFunction(top: CGFloat) { action(top) }

    /// Every action does the same for the row it stands in, so a new one draws no picture again.
    static func == (lhs: Self, rhs: Self) -> Bool { true }
}

struct ChatWillExpandAction: Equatable {
    private let id: String?
    private let action: (Bool, CGFloat) -> Void

    init(id: String? = nil, action: @escaping (Bool, CGFloat) -> Void = { _, _ in }) {
        self.id = id
        self.action = action
    }

    func callAsFunction(_ expanding: Bool, _ headerOffset: CGFloat) {
        action(expanding, headerOffset)
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id
    }
}

struct ChatExpansionButton<Label: View>: View {
    let expanding: Bool
    let action: () -> Void
    @ViewBuilder var label: () -> Label
    @Environment(\.chatWillExpand) private var willExpand
    @State private var headerOffset: CGFloat = 0

    var body: some View {
        Button {
            willExpand(expanding, headerOffset)
            action()
        } label: {
            label()
                .onGeometryChange(for: CGFloat.self) {
                    $0.frame(in: .named("chat.row")).minY
                } action: {
                    headerOffset = $0
                }
        }
    }
}

struct ChatEntryView: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    var workspace: MobileWorkspace?
    @Environment(\.chatUiModels) private var uiModels

    var body: some View {
        Group {
            switch entry.kind {
            case .activity: ChatWorkingRow(entry: entry, presentation: presentation)
            case .turnFold: ChatTurnFoldRow(entry: entry, presentation: presentation)
            case .call:
                if let tool = entry.items.first?.item.toolItem {
                    ChatToolRow(
                        item: tool, awaitingApproval: presentation.awaitingApproval.contains(tool.toolUseId),
                        nested: entry.nested,
                        fold: ChatCallFold(open: entry.expanded) {
                            presentation.toggleCall(entry.id, holds: entry.expanded ? entry.holds : nil)
                        })
                }
            case .tools: ChatToolGroupRow(entry: entry, presentation: presentation)
            case .forks:
                if let turn = entry.items.first {
                    ChatForksRow(forkIDs: presentation.forks[turn.id] ?? [], presentation: presentation)
                }
            case .turnStart:
                if let turn = entry.items.first?.item.turnItem {
                    let task = turn.taskToolUseId ?? ""
                    ChatLine(press: task.isEmpty ? .none : .leads { presentation.openSubagent(toolUseID: task) }) {
                        Image(lucide: turn.wakeup == true ? "clock" : "bot", size: ChatLineMetrics.icon)
                    } words: {
                        Text(ChatPresentation.agentTurnLabel(turn)).lineLimit(1)
                    } side: {
                        Text(verbatim: ChatLineWords.clock(turn.createdAt)).monospacedDigit()
                    }
                }
            case .selectionSwitch:
                if let from = entry.switchedFrom, let to = entry.items.first?.item.turnItem?.selection {
                    ChatSelectionSwitchRow(
                        from: from, to: to, models: presentation.chatModels(), provider: presentation.provider)
                }
            case .changedFiles:
                if let turn = entry.items.first {
                    ChatChangedFilesRow(
                        turn: turn, tools: Array(entry.items.dropFirst()), client: client, chatID: chatID)
                }
            case .subagent:
                if let branch = entry.branch {
                    ChatSubagentRow(branch: branch, presentation: presentation)
                }

            case .message:
                if let item = entry.items.first {
                    if let tool = item.item.toolItem, let thought = entry.thought?.item.thinkingItem {
                        GeneratedImageRow(item: tool, thought: thought)
                    } else {
                        ChatObservedRow(record: item, client: client, chatID: chatID, presentation: presentation)
                    }
                }
            case .visual:
                if let visual = entry.visual {
                    ChatVisualCard(visual: visual, presentation: presentation, client: client, chatID: chatID)
                }
            case .output:
                if let card = entry.output {
                    ChatOutputCardView(card: card, presentation: presentation, client: client)
                }
            case .todos:
                if let list = entry.todos { ChatTodosRow(list: list, presentation: presentation) }
            case .computer:
                ChatComputerCard(
                    entry: entry, presentation: presentation, client: client, chatID: chatID, workspace: workspace)
            case .browser:
                ChatBrowserCard(
                    entry: entry, presentation: presentation, client: client, chatID: chatID, workspace: workspace)
            case .limit:
                if let run = entry.limit {
                    ChatLimitRunRow(run: run, expanded: entry.expanded, presentation: presentation)
                }
            }
        }
        .modifier(
            ChatLinkRouting(
                context: ChatContentContext(
                    client: client, chatID: chatID, cwd: presentation.cwd, workspace: workspace,
                    connected: presentation.connected, blocksReady: presentation.blocksReady,
                    scopeID: uiModels?.scopeID,
                    referenced: presentation.referenced, output: presentation.projectOutput, home: presentation.home,
                    commits: presentation.commits))
        )
        .background { ChatRowFlashLight(presentation: presentation, entryID: entry.id) }
        .frame(maxWidth: entry.visual?.wide == true ? .infinity : MobileMetrics.chatColumn, alignment: .leading)
        .frame(maxWidth: .infinity)
    }
}

/// The light over a row a jump landed on, which fades as the desktop's does. Its own view, so only the row it lights
/// draws again when a jump lands.
private struct ChatRowFlashLight: View {
    let presentation: ChatPresentation
    let entryID: String
    @State private var lit = false

    var body: some View {
        let flash = presentation.flash?.entryID == entryID ? presentation.flash : nil
        RoundedRectangle(cornerRadius: 10)
            .fill(MobileStyle.accent.opacity(lit ? 0.18 : 0))
            .padding(-4)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .task(id: flash?.nonce) {
                guard let flash, flash.fresh else { return }
                lit = true
                try? await Task.sleep(for: .milliseconds(100))
                withAnimation(.easeOut(duration: 1.6)) { lit = false }
            }
    }
}

struct ChatObservedRow: View {
    let record: ChatItemState
    let client: any MachineRequesting
    let chatID: String
    let presentation: ChatPresentation
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let bookmark = bookmarkable ? presentation.bookmarks[record.id] : nil {
                ChatBookmarkMarker(bookmark: bookmark).frame(maxWidth: MobileMetrics.chatColumn).frame(
                    maxWidth: .infinity)
            }
            ChatTimelineRow(record: record, client: client, chatID: chatID, presentation: presentation)
                .modifier(
                    ChatMessageMenu(
                        text: ChatSubagents.handbackReport(record.item) ?? text,
                        presentation: forkable ? presentation : nil, turnID: record.item.turnId ?? "",
                        bookmarks: bookmarkable ? presentation : nil, itemID: record.id,
                        quotes: quotable ? presentation : nil))
        }
    }

    private var text: String {
        switch record.item {
        case .user(let message): message.text
        case .assistant(let reply): reply.text
        case .thinking(let thought): thought.text
        case .note(let note):
            note.message?.text
                ?? (note.said == true ? ChatRuimteSaid.words(note.text) : ChatForking.noteText(note.text))
        default: ""
        }
    }

    /// Whether this row can carry a bookmark: a message of the chat's own thread.
    private var bookmarkable: Bool { presentation.ownThread && ChatBookmarks.markable(record.item) }

    private var quotable: Bool {
        guard presentation.ownThread, case .assistant = record.item else { return false }
        return record.item.parentToolUseID == nil
    }

    /// Whether "Fork from here" belongs on this row: what the person asked or the answer of a turn.
    private var forkable: Bool {
        switch record.item {
        case .user, .assistant: record.item.turnId != nil && record.item.parentToolUseID == nil
        default: false
        }
    }
}

private struct ChatTimelineRow: View {
    let record: ChatItemState
    let client: any MachineRequesting
    let chatID: String
    let presentation: ChatPresentation
    @Environment(\.chatUiModels) private var uiModels
    @Environment(\.chatContent) private var context
    @Environment(\.chatTimelineID) private var timelineID
    var body: some View {
        content
            .frame(maxWidth: MobileMetrics.chatColumn, alignment: record.item.userItem != nil ? .trailing : .leading)
            .frame(maxWidth: .infinity)
    }

    private var isAway: Bool { timelineID.map { !record.shownIn.contains($0) } ?? false }

    private var imageSave: (@MainActor (JSONValue) async throws -> String?)? {
        // The sheet that saves stands over the chat's own screen.
        guard !presentation.isReadBack, let uiModels, uiModels.chatID == chatID, context?.workspace != nil,
            context?.connected == true
        else { return nil }
        return { attachment in
            try await uiModels.imageSave.open(attachmentID: attachment.text("id"))
        }
    }

    /// Only the chat's own reply can hand a command to a terminal, never a sub-agent's text.
    private func replySource(_ reply: ChatAssistantItem) -> ChatReplySource? {
        guard !presentation.isReadBack, record.item.parentToolUseID == nil else { return nil }
        return ChatReplySource(itemID: reply.id, streaming: reply.streaming)
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch record.item {
            case .user(let message):
                ChatUserMessage(item: message, client: client, chatID: chatID, presentation: presentation)
            case .assistant(let reply):
                let models = uiModels?.chatID == chatID ? uiModels : nil
                let trees = record.replyTrees
                UiReplyView(
                    item: reply, trees: models == nil ? nil : trees,
                    pacer: models == nil && trees != nil ? nil : record.pacer, presentation: presentation
                ) { block in
                    models?.cache.model(itemID: reply.id, block: block)
                }
                .environment(\.markdownTableBleed, ChatTimeline.rowInset)
                .environment(\.chatNamesReferences, true)
                // Asked only for a reply with blocks, so scrolling draws no other row again.
                .environment(\.chatRowIsAway, trees != nil && isAway)
                // A message sent since changes no older reply.
                .transformEnvironment(\.chatReferenceLookup) { lookup in
                    lookup.referenced.removeAll { $0.at > reply.createdAt }
                }
                .environment(\.chatReplySource, replySource(reply))
                .accessibilityElement(children: .contain).accessibilityLabel("Agent")
            case .thinking(let thought):
                ChatThinkingRow(item: thought)
            case .tool(let tool):
                if let report = ChatSubagents.handbackReport(record.item) {
                    ChatReportCard(text: report)
                } else if let sent = RuimteCommandLook.sent(of: tool) {
                    ChatAgentSentMessage(item: tool, sent: sent)
                } else if UiGeneratedImage.isGeneration(tool) {
                    GeneratedImageRow(item: tool, saveToProject: imageSave)
                } else if let workflow = tool.workflow {
                    ChatWorkflowRow(item: tool, workflow: workflow, presentation: presentation)
                } else {
                    ChatToolRow(item: tool)
                }
            // The timeline draws a sub-agent as an entry of its own and a turn not at all.
            case .subagent, .turn: EmptyView()
            case .approval(let approval):
                ChatApprovalHistoryLine(approval: approval)
            case .question(let asked):
                ChatQuestionHistoryLines(asked: asked)
            case .note(let note):
                if let message = note.message {
                    ChatSentMessage(
                        message: message, at: note.createdAt, client: client, chatID: chatID, presentation: presentation
                    )
                } else if note.said == true {
                    ChatRuimteSaid(text: note.text, at: note.createdAt)
                } else {
                    ChatNoteRow(item: note, presentation: presentation)
                }
            case .compaction(let compaction):
                ChatCompactionRow(
                    preTokens: compaction.preTokens.map(Double.init), postTokens: compaction.postTokens.map(Double.init)
                )
            case .secret(let secret):
                ChatSecretHistoryLine(item: secret)
            case .unknown(let unknown):
                ChatLine(tone: ChatUnknownItem.waitsForAnswer(unknown) ? .waiting : nil) {
                    Image(lucide: "info", size: ChatLineMetrics.icon)
                } words: {
                    Text(ChatUnknownItem.words(unknown))
                }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// An item a newer machine sent that this app cannot read. It is never answered from here, so a request among them
/// sends the person to the machine.
enum ChatUnknownItem {
    static func words(_ item: ChatItemUnknown) -> String {
        waitsForAnswer(item)
            ? String(localized: "Answer this in Ruimte on the machine, or update Ruimte to answer here.")
            : String(localized: "Update Ruimte to see this.")
    }

    static func waitsForAnswer(_ item: ChatItemUnknown) -> Bool {
        switch item.kind {
        case "approval": item.raw["decision"] == .string("pending")
        case "question": item.raw["state"] == .string("pending")
        default: false
        }
    }
}

/// What became of a secret card, one quiet line in the work log. It names the card and never a value.
enum ChatSecretRecord {
    static func words(_ outcome: ChatSecretItemOutcome) -> String {
        switch outcome {
        case .saved: String(localized: "saved", comment: "What became of a request for a secret, lowercase")
        case .declined: String(localized: "declined", comment: "What became of a request for a secret, lowercase")
        case .timedOut:
            String(localized: "not answered in time", comment: "What became of a request for a secret, lowercase")
        case .cancelled: String(localized: "no longer needed", comment: "What became of a request, lowercase")
        }
    }
}

private struct ChatSecretHistoryLine: View {
    let item: ChatSecretItem

    var body: some View {
        let declined = item.outcome == .declined
        ChatLine(tone: declined ? .failed : nil) {
            Image(lucide: "shield", size: ChatLineMetrics.icon)
        } words: {
            Text(item.label).lineLimit(1)
        } side: {
            Text(ChatSecretRecord.words(item.outcome))
                .foregroundStyle(declined ? MobileStyle.statusError : MobileStyle.muted)
        }
    }
}

/// The report a sub-agent handed back: the result of its conversation, so a card that stands open.
struct ChatReportCard: View {
    let text: String
    @State private var open = true

    var body: some View {
        ChatLineCard(open: open, press: .folds { open.toggle() }) {
            Image(lucide: "file-text", size: ChatLineMetrics.icon)
        } words: {
            Text("Report").chatLineName().accessibilityAddTraits(.isHeader)
        } side: {
        } content: {
            MarkdownMessage(text: text).padding(.horizontal, ChatLineMetrics.cardPadding).padding(.bottom, 12)
        }
    }
}

/// The questions the person was asked and what they answered, a line each; the form itself lived on the composer.
private struct ChatQuestionHistoryLines: View {
    let asked: ChatQuestionItem

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(asked.questions.enumerated()), id: \.offset) { _, question in
                ChatLine {
                    Image(lucide: "message-circle-question-mark", size: ChatLineMetrics.icon)
                } words: {
                    Text(words(question)).textSelection(.enabled)
                } side: {
                    if asked.state == .cancelled {
                        Text("not answered", comment: "A question of an agent, lowercase")
                    } else if asked.state == .dismissed {
                        Text("dismissed", comment: "A question of an agent, lowercase")
                    }
                }
            }
        }
    }

    private func words(_ question: ChatQuestionItemQuestionsItem) -> AttributedString {
        var words = AttributedString(question.question)
        if asked.state == .answered, let answer = asked.answers?[question.id], !answer.isEmpty {
            var said = AttributedString("  \(answer)")
            said.foregroundColor = MobileStyle.text
            words += said
        }
        return words
    }
}

/// The outcome of a permission request, one quiet line with what the call was about; the request itself lived on the
/// composer. Only a refusal has a color.
private struct ChatApprovalHistoryLine: View {
    let approval: ChatApprovalItem

    var body: some View {
        let denied = approval.decision == .deny
        let allowed = approval.decision == .allow || approval.decision == .allowAlways
        let summary = ChatLineWords.flat(
            ChatToolPresentation.line(name: approval.toolName, input: approval.input))
        ChatLine(tone: denied ? .failed : nil) {
            Image(lucide: "hand", size: ChatLineMetrics.icon)
        } words: {
            if allowed { Text(Self.decisionWord(approval.decision)).lineLimit(1).layoutPriority(1) }
            // A command or a file says itself what was asked; anything else is named after its tool.
            if summary.isEmpty || !ChatToolPresentation.known(approval.toolName) {
                Text(approval.toolName).lineLimit(1).layoutPriority(1)
            }
            if !summary.isEmpty {
                Text(summary).chatLineCode()
                    .truncationMode(
                        ChatToolPresentation.summaryIsPath(name: approval.toolName, input: approval.input)
                            ? .middle : .tail)
            }
        } side: {
            if !allowed {
                Text(Self.decisionWord(approval.decision))
                    .foregroundStyle(denied ? MobileStyle.statusError : MobileStyle.muted)
            }
        }
    }

    private static func decisionWord(_ decision: ChatApprovalDecision) -> String {
        switch decision {
        case .allow: String(localized: "Allowed")
        case .allowAlways: String(localized: "Always allowed")
        case .deny: String(localized: "denied", comment: "What became of a permission request, lowercase")
        case .cancelled: String(localized: "no longer needed", comment: "What became of a request, lowercase")
        case .pending: decision.rawValue
        }
    }
}
