#if DEBUG
    import RuimteWatchLink
    import RuimteWatchModel
    import SwiftUI

    /// How long the last commands took on both sides, to measure on a real watch. The words are not translated, since
    /// no build a person gets has this page.
    struct WatchTimingList: View {
        @State private var log = WatchTimingLog()

        var body: some View {
            List {
                #if VOICE_RTC
                    NavigationLink(value: WatchRoute.voiceProbe) { Text(verbatim: "Voice probe") }
                #endif
                ForEach(log.entries) { timing in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: "\(timing.kind) · \(timing.side.rawValue)").font(.headline)
                        Text(verbatim: timing.outcome ?? "no outcome").font(.caption)
                        ForEach(Array(timing.marks.dropFirst().enumerated()), id: \.offset) { _, mark in
                            HStack {
                                Text(verbatim: mark.stage.rawValue)
                                Spacer()
                                Text(verbatim: seconds(mark, in: timing)).monospacedDigit()
                            }
                            .font(.caption2).foregroundStyle(WatchStyle.muted)
                        }
                        if let foreground = timing.foreground {
                            Text(verbatim: foreground ? "iPhone app on screen" : "iPhone app in the background")
                                .font(.caption2).foregroundStyle(WatchStyle.muted)
                        }
                    }
                }
                if !log.entries.isEmpty {
                    Button(role: .destructive) {
                        log.clear()
                        log = WatchTimingLog()
                    } label: {
                        Text(verbatim: "Clear")
                    }
                }
            }
            .overlay { if log.entries.isEmpty { Text(verbatim: "No commands yet").foregroundStyle(WatchStyle.muted) } }
            .navigationTitle(Text(verbatim: "Timings"))
        }

        private func seconds(_ mark: WatchTiming.Mark, in timing: WatchTiming) -> String {
            let seconds = timing.startedAt.map { mark.at.timeIntervalSince($0) } ?? 0
            return "\(seconds.formatted(.number.precision(.fractionLength(2)))) s"
        }
    }
#endif
