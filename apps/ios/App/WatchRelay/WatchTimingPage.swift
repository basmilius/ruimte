#if DEBUG
    import RuimteWatchLink
    import SwiftUI

    /// How long the last commands of the watch took on this iPhone, to measure with a locked one. The words are not
    /// translated, since no build a person gets has this page.
    struct WatchTimingPage: View {
        @State private var log = WatchTimingLog()
        @State private var entries: [WatchTiming] = []

        var body: some View {
            MobileForm {
                ForEach(entries) { timing in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: "\(timing.kind), \(timing.outcome ?? "no outcome")").font(.headline)
                        Text(verbatim: Self.line(timing)).font(.footnote).monospacedDigit()
                        if let startedAt = timing.startedAt {
                            Text(startedAt, format: .dateTime.day().month().hour().minute().second())
                                .font(.footnote).foregroundStyle(MobileStyle.muted)
                        }
                    }
                }
            }
            .overlay { if entries.isEmpty { Text(verbatim: "No commands yet").foregroundStyle(MobileStyle.muted) } }
            .navigationTitle(Text(verbatim: "Watch timings"))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear(perform: read)
            .refreshable { read() }
        }

        private func read() {
            log = WatchTimingLog()
            entries = log.entries
        }

        private static func line(_ timing: WatchTiming) -> String {
            let stages = timing.marks.dropFirst().map { mark in
                let seconds = timing.startedAt.map { mark.at.timeIntervalSince($0) } ?? 0
                return "\(mark.stage.rawValue) \(seconds.formatted(.number.precision(.fractionLength(2))))s"
            }
            let place = timing.foreground.map { [$0 ? "on screen" : "background"] } ?? []
            return (stages + place).joined(separator: ", ")
        }
    }
#endif
