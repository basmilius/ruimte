import ComputerUseCore
import CoreGraphics

/// A sign beside the arrow, grown out of its notch.
public enum PhantomMark: Hashable, Sendable {
    /// Four white rounded corners that focus from outside in.
    case look
    /// A white wheel with a dot that runs the way it scrolls.
    case scroll
    /// A disc in the tone of its state, with a white sign in it.
    case disc(PhantomDisc)
}

public enum PhantomDisc: String, Sendable {
    /// Ruimte's blue, with white dots that wave.
    case dots
    /// Amber, with a white dot that pulses.
    case waiting
    /// Amber, with a white question mark.
    case permission
    /// Red, with a white exclamation mark.
    case alert
    /// Gray, with two white bars.
    case paused
    /// Green, with a white check that draws itself.
    case done
}

/// How the form itself moves.
public enum PhantomBeat: Sendable {
    case press
    case nudge
    /// The text cursor steps on, as letters that appear.
    case typing
    case fade
}

/// The state table of the design (8a): form, mark, ring and motion of every state.
public struct PhantomLook: Sendable {
    public var form: PhantomForm
    /// The lines between the fingers and along the thumb of the hand.
    public var handLines = false
    public var mark: PhantomMark?
    /// The radius of the white ring around the hotspot.
    public var ring: CGFloat?
    public var beat: PhantomBeat?
    /// The hand drifts to and fro, as something being dragged.
    public var drift = false
    /// Hollow and a little smaller: present, but it touches nothing.
    public var ghost = false
    public var scale: CGFloat = 1
    public var rimWidth = OverlayStyle.Cursor.rimWidth

    public static func of(_ state: PhantomState) -> PhantomLook {
        let style = OverlayStyle.Cursor.self
        switch state {
        case .idle, .move:
            return PhantomLook(form: .arrow)
        case .hover:
            return PhantomLook(form: .arrow, scale: style.hoverScale)
        case .click:
            return PhantomLook(form: .arrow, ring: style.clickRing, beat: .press)
        case .drag:
            return PhantomLook(form: .hand, handLines: true, drift: true, rimWidth: style.handRimWidth)
        case .type:
            return PhantomLook(form: .beam, beat: .typing, rimWidth: style.beamRimWidth)
        case .scroll:
            return PhantomLook(form: .arrow, mark: .scroll)
        case .look:
            return PhantomLook(form: .arrow, mark: .look)
        case .think:
            return PhantomLook(form: .arrow, mark: .disc(.dots))
        case .waiting:
            return PhantomLook(form: .arrow, mark: .disc(.waiting))
        case .permission:
            return PhantomLook(form: .arrow, mark: .disc(.permission))
        case .error:
            return PhantomLook(form: .arrow, mark: .disc(.alert), beat: .nudge)
        case .done:
            return PhantomLook(form: .arrow, mark: .disc(.done), beat: .fade)
        case .takeover:
            return PhantomLook(form: .arrow, ghost: true, scale: style.takeoverScale, rimWidth: style.rimWidth * style.ghostRimScale)
        case .paused:
            return PhantomLook(form: .arrow, mark: .disc(.paused))
        }
    }
}
