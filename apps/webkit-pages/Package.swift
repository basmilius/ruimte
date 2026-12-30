// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "WebKitPages",
    platforms: [.macOS("14.0")],
    targets: [
        .target(name: "WebKitPagesCore"),
        .executableTarget(name: "webkit-pages", dependencies: ["WebKitPagesCore"]),
        .testTarget(name: "WebKitPagesCoreTests", dependencies: ["WebKitPagesCore"]),
    ]
)
