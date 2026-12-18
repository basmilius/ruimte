// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "RuimteComputerUse",
    platforms: [.macOS("26.0")],
    targets: [
        .target(name: "ComputerUseCore"),
        .target(name: "Phantom", dependencies: ["ComputerUseCore"]),
        .target(name: "GuardianUI", dependencies: ["ComputerUseCore", "Phantom"]),
        .executableTarget(name: "RuimteComputerUse", dependencies: ["ComputerUseCore", "Phantom", "GuardianUI"]),
        .executableTarget(name: "cu", dependencies: ["ComputerUseCore", "Phantom"]),
        .target(name: "GuardianTrialHost"),
        .executableTarget(name: "GuardianPreview", dependencies: ["ComputerUseCore", "GuardianUI", "GuardianTrialHost"]),
        .testTarget(name: "ComputerUseCoreTests", dependencies: ["ComputerUseCore"]),
        .testTarget(name: "PhantomTests", dependencies: ["ComputerUseCore", "Phantom"]),
    ]
)
