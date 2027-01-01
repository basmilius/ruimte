import Foundation
import RuimtePulsar
import Testing

@testable import RuimteTransport

/// What `directChannel` of the daemon sent on `deflate-raw-windows`, one piece each: chats that take turns, three
/// frames deflated in one pass, and at last a ninth chat, which took over the window of `b`.
private let pieces = [
    "BgABU6pWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSopKOUklqBUhtxuGVOTn5Ch/m9/Qq1dYCAA==",
    "BgEBTapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSkpKOUklqBUhtfklGapFSbS0A",
    "BgABVKKmkYnpiZl5SrW1AAA=",
    "BgABS6KKmfl5qUq1tQAA",
    "BgACS02iilEl5flUMyqjKBXkLgAA",
    "BgIBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGcKSIGSjlJJagVIbYVSbS0A",
    "BgMBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSipKOUklqBUhthVJtLQA=",
    "BgQBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGcKSIOSjlJJagVIbYVSbS0A",
    "BgUBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSmpKOUklqBUhthVJtLQA=",
    "BgYBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSupKOUklqBUhthVJtLQA=",
    "BgcBSapWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVShpKOUklqBUhthVJtLQA=",
    "BgEBTQAAAP//qlYqqSxIVbJSSi1LzStR0oHSVkrJGYklejDBgsTKnPzEFCWrarC4Z4qSlVKmko5SSWoFSG1JYnZqnlJtLQA=",
].map { DirectPiece(data: Data(base64Encoded: $0)!, isBinary: true) }

private let texts = [
    ("a", "héllo 🌍"), ("b", "other"), ("a", "héllo again"), ("a", "one"), ("a", "two"), ("a", "three"), ("c", "x"),
    ("d", "x"), ("e", "x"), ("f", "x"), ("g", "x"), ("h", "x"), ("i", "taken"),
].map { #"{"type":"event","event":"chat.event","payload":{"chatId":"\#($0)","text":"\#($1)"}}"# }

@Suite struct StreamInflaterTests {
    private func policy(_ compression: DirectCompression?) -> DirectReceivePolicy {
        DirectReceivePolicy(authenticated: true, compression: compression)
    }

    @Test func everyStreamReadsAgainstItsOwnEarlierFrames() async {
        let results = await DirectFrameDecoder().push(pieces, policy: policy(.windows))
        #expect(results == texts.map { .text($0, units: $0.utf16.count, deflated: true) })
    }

    @Test func aMachineWithOneStreamNamesNone() async {
        let only = [pieces[0], pieces[2]].map { piece in
            DirectPiece(data: piece.data.prefix(1) + piece.data.dropFirst(2), isBinary: true)
        }
        let results = await DirectFrameDecoder().push(only, policy: policy(.stream))
        #expect(results == [texts[0], texts[2]].map { .text($0, units: $0.utf16.count, deflated: true) })
    }

    @Test(arguments: [DirectCompression.frames, nil]) func aStreamNobodyAgreedToIsRefused(_ agreed: DirectCompression?)
        async
    {
        let results = await DirectFrameDecoder().push([pieces[0]], policy: policy(agreed))
        #expect(results == [.failure(.unreadable)])
    }

    /// In order: a stream past the last, a length above what the bytes hold and one below, no bytes at all, and more
    /// text than a stream frame holds.
    @Test(arguments: [
        "BggBU6pW",
        "BgABVKpWKqksSFWyUkotS80rUdKB0lZKyRmJJXowwYLEypz8xBQlq2qwuGeKkpVSopKOUklqBUhtxuGVOTn5Ch/m9/Qq1dYCAA==",
        "BgABAaKmkYnpiZl5SrW1AAA=", "BgABVA==", "BgABgYAEqlY=",
    ])
    func aMalformedStreamFrameIsRefused(_ encoded: String) async throws {
        let piece = DirectPiece(data: try #require(Data(base64Encoded: encoded)), isBinary: true)
        #expect(await DirectFrameDecoder().push([piece], policy: policy(.windows)) == [.failure(.unreadable)])
    }

    @Test func theBestCompressionBothKnowIsChosen() {
        func chosen(_ offer: [String]) -> DirectCompression? { .chosen(from: .array(offer.map(JSONValue.string))) }
        #expect(chosen(["zstd", "deflate-raw", "deflate-raw-stream", "deflate-raw-windows"]) == .windows)
        #expect(chosen(["deflate-raw-stream", "deflate-raw"]) == .stream)
        #expect(chosen(["deflate-raw"]) == .frames)
        #expect(chosen(["zstd"]) == nil)
        #expect(DirectCompression.chosen(from: nil) == nil)
    }

    @Test func aFrameThatShrinksGoesDeflatedOnlyToAMachineThatReadsIt() throws {
        let frame = #"{"id":"1","type":"chat.send","payload":{"text":"\#(String(repeating: "héllo ", count: 100))"}}"#
        let plain = [Data("=\(frame)".utf8)]
        let sent = DirectFraming.outgoing(frame, compression: .windows)
        #expect(sent.count == 1 && sent[0].first == 0x04 && sent[0].count < 200)
        #expect(try DirectFraming.inflate(Data(sent[0].dropFirst()), maxBytes: 4_096) == frame)
        #expect(DirectFraming.outgoing(frame, compression: .frames) == plain)
        #expect(DirectFraming.outgoing(frame, compression: nil) == plain)
        #expect(DirectFraming.outgoing("{}", compression: .windows) == [Data("={}".utf8)])
    }
}
