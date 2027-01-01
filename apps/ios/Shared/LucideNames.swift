import Foundation
import LucideSwift

/// Lucide icons by the name a project stores, such as `triangle-alert`.
@MainActor enum LucideNames {
    private static let icons: [String: LucideIconName] = {
        var icons = Dictionary(
            LucideIconName.allCases.map { ($0.rawValue.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
        icons["package"] = .packageIcon
        icons["repeat"] = .repeatIcon
        // Projects and older machines still use the names that Lucide renamed after 1.46.
        icons["accessibility"] = .personWheelchairMobility
        icons["archiverestore"] = .archiveArrowUp
        icons["badgealert"] = .badgeExclamationPoint
        icons["batterywarning"] = .batteryExclamationPoint
        icons["bike"] = .personCycling
        icons["bold"] = .letterB
        icons["bookalert"] = .bookExclamationPoint
        icons["circlealert"] = .circleExclamationPoint
        icons["circlearrowoutdownleft"] = .circleArrowDownLeftExit
        icons["circlearrowoutdownright"] = .circleArrowDownRightExit
        icons["circlearrowoutupleft"] = .circleArrowUpLeftExit
        icons["circlearrowoutupright"] = .circleArrowUpRightExit
        icons["circleparking"] = .circleLetterP
        icons["circleparkingoff"] = .circleLetterPOff
        icons["clockalert"] = .clockExclamationPoint
        icons["cloudalert"] = .cloudExclamationPoint
        icons["copyright"] = .circleLetterC
        icons["foldhorizontal"] = .arrowsToAxisDashedVertical
        icons["foldvertical"] = .arrowsToAxisDashedHorizontal
        icons["heading"] = .letterH
        icons["link2"] = .linkHorizontal
        icons["link2off"] = .linkHorizontalOff
        icons["mailwarning"] = .mailExclamationPoint
        icons["messagecirclewarning"] = .messageCircleExclamationPoint
        icons["messagesquarewarning"] = .messageSquareExclamationPoint
        icons["music"] = .eighthNotes
        icons["music2"] = .eighthNote
        icons["music3"] = .halfNote
        icons["music4"] = .sixteenthNotes
        icons["navigation2"] = .navigationVertical
        icons["navigation2off"] = .navigationVerticalOff
        icons["octagonalert"] = .octagonExclamationPoint
        icons["personstanding"] = .personArmsSpread
        icons["searchalert"] = .searchExclamationPoint
        icons["shieldalert"] = .shieldExclamationPoint
        icons["squarearrowoutdownleft"] = .squareArrowDownLeftExit
        icons["squarearrowoutdownright"] = .squareArrowDownRightExit
        icons["squarearrowoutupleft"] = .squareArrowUpLeftExit
        icons["squarearrowoutupright"] = .squareArrowUpRightExit
        icons["squarecenterlinedashedhorizontal"] = .squareAxisDashedVertical
        icons["squarecenterlinedashedvertical"] = .squareAxisDashedHorizontal
        icons["squarem"] = .squareLetterM
        icons["squareparking"] = .squareLetterP
        icons["squareparkingoff"] = .squareLetterPOff
        icons["squaresplithorizontal"] = .squareAxisVertical
        icons["squaresplitvertical"] = .squareAxisHorizontal
        icons["trianglealert"] = .triangleExclamationPoint
        icons["trianglescenterlinedashedhorizontal"] = .caretsToAxisDashedHorizontal
        icons["trianglescenterlinedashedvertical"] = .caretsToAxisDashedVertical
        icons["unfoldhorizontal"] = .arrowsFromAxisDashedVertical
        icons["unfoldvertical"] = .arrowsFromAxisDashedHorizontal
        icons["unlink"] = .linkBroken
        icons["unlink2"] = .linkHorizontalBroken
        return icons
    }()

    static func icon(named name: String) -> LucideIconName? {
        icons[name.replacingOccurrences(of: "-", with: "").lowercased()]
    }
}
