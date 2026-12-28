// swift-tools-version: 6.4
import PackageDescription

// What the iPhone and the Apple Watch say to each other. It depends on nothing, since RuimtePulsar and RuimteTransport
// would bring the wire schemas and WebRTC to the watch, which never links to a machine.
let package = Package(
    name: "RuimteWatchLink",
    platforms: [.iOS("27.0"), .watchOS("27.0"), .macOS(.v15)],
    products: [
        .library(name: "RuimteWatchLink", targets: ["RuimteWatchLink"]),
        .library(name: "RuimteWatchModel", targets: ["RuimteWatchModel"]),
    ],
    targets: [
        .target(name: "RuimteWatchLink"),
        .target(name: "RuimteWatchModel", dependencies: ["RuimteWatchLink"]),
        .testTarget(name: "RuimteWatchLinkTests", dependencies: ["RuimteWatchLink"]),
        .testTarget(name: "RuimteWatchModelTests", dependencies: ["RuimteWatchModel"]),
    ]
)
