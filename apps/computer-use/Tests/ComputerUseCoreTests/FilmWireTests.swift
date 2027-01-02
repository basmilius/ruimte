import ComputerUseCore
import Foundation
import Testing

struct FilmWireTests {
    @Test func aFrameHasItsKindItsLengthAndTheHeaderOfALiveStream() {
        #expect(
            FilmWire.frame(sequence: 258, width: 1280, height: 800, data: Data([9, 8]))
                == Data([2, 0, 0, 0, 14, 0, 0, 0, 2, 0, 0, 1, 2, 5, 0, 3, 32, 9, 8])
        )
        #expect(FilmWire.alive == Data([3, 0, 0, 0, 0]))
    }

    @Test func unitsGoBehindStartCodesWithTheParameterSetsFirst() {
        let encoded = Data([0, 0, 0, 2, 0x65, 1, 0, 0, 0, 1, 0x41])
        #expect(
            AnnexB.accessUnit(lengthPrefixed: encoded, lengthBytes: 4, parameterSets: [Data([0x67, 5])])
                == Data([0, 0, 0, 1, 0x67, 5, 0, 0, 0, 1, 0x65, 1, 0, 0, 0, 1, 0x41])
        )
        // A slice does not start at index 0.
        #expect(AnnexB.accessUnit(lengthPrefixed: encoded.dropFirst(6), lengthBytes: 4, parameterSets: []) == Data([0, 0, 0, 1, 0x41]))
        #expect(AnnexB.accessUnit(lengthPrefixed: encoded.dropLast(), lengthBytes: 4, parameterSets: []) == nil)
    }

    @Test func aSeeThroughCornerGetsTheWindowsOwnPixels() {
        let side = 12
        // A blue window whose four outermost pixels are clear.
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        for i in 0..<side * side {
            pixels[i * 4] = 200
            pixels[i * 4 + 3] = 255
        }
        let corners = [0, side - 1, side * (side - 1), side * side - 1]
        for corner in corners {
            pixels[corner * 4] = 0
            pixels[corner * 4 + 3] = 0
        }
        pixels.withUnsafeMutableBufferPointer {
            CornerFill.apply(to: $0.baseAddress!, width: side, height: side, bytesPerRow: side * 4, reach: 2)
        }
        for i in 0..<side * side {
            #expect(pixels[i * 4] == 200)
            #expect(pixels[i * 4 + 3] == 255)
        }
    }
}
