import Metal
import simd

/// Draws the website's galaxy with Metal. The disk is drawn from above once, into a texture, so a frame only looks that
/// up.
final class SpiralGalaxyRenderer {
    /// Where the galaxy stands in its view, in points from the top left corner and degrees.
    struct Framing: Equatable {
        var center: CGPoint
        /// Points per unit of the galaxy, which is about 2.3 units from its center to its edge.
        var scale: Double
        var roll: Double
        /// The height of the sky, below which near stars dim behind the words.
        var sky: Double
    }

    /// The layout of `SpiralFrame` in the shader.
    private struct Frame {
        var view = matrix_identity_float3x3
        var place = SIMD4<Float>()
        var box = SIMD4<Float>()
        var motion = SIMD4<Float>()
        var look = SIMD4<Float>()
        var ground = SIMD4<Float>()
    }

    private struct Stars {
        let buffer: MTLBuffer
        let count: Int
    }

    static let pixelFormat = MTLPixelFormat.bgra8Unorm

    private static let tilt = 34.0
    private static let distance = 2.6
    private static let mapSize = 2048

    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let gasState: MTLRenderPipelineState
    private let toneState: MTLRenderPipelineState
    private let diskState: MTLRenderPipelineState
    private let flightState: MTLRenderPipelineState
    private let map: MTLTexture
    private let disk: Stars
    private let flight: Stars
    private var gas: MTLTexture?
    private var backdrop: (size: CGSize, stars: Stars)?

    /// Nil where the device has no Metal.
    init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
            let library = device.makeDefaultLibrary()
        else { return nil }

        func state(_ vertex: String, _ fragment: String, _ format: MTLPixelFormat, adds: Bool = false)
            -> MTLRenderPipelineState?
        {
            let descriptor = MTLRenderPipelineDescriptor()
            descriptor.vertexFunction = library.makeFunction(name: vertex)
            descriptor.fragmentFunction = library.makeFunction(name: fragment)
            let attachment = descriptor.colorAttachments[0]!
            attachment.pixelFormat = format
            attachment.isBlendingEnabled = adds
            attachment.destinationRGBBlendFactor = adds ? .one : .zero
            return try? device.makeRenderPipelineState(descriptor: descriptor)
        }

        guard let mapState = state("spiralFullscreen", "spiralMap", .rgba8Unorm),
            let gasState = state("spiralFullscreen", "spiralGas", .rgba16Float),
            let toneState = state("spiralFullscreen", "spiralTone", Self.pixelFormat),
            let diskState = state("spiralDiskStar", "spiralDot", Self.pixelFormat, adds: true),
            let flightState = state("spiralFlightStar", "spiralGlow", Self.pixelFormat, adds: true),
            let map = Self.drawMap(device: device, queue: queue, state: mapState),
            let disk = Self.stars(SpiralStars.disk(14000), device: device),
            let flight = Self.stars(SpiralStars.flight(220), device: device)
        else { return nil }
        self.device = device
        self.queue = queue
        self.gasState = gasState
        self.toneState = toneState
        self.diskState = diskState
        self.flightState = flightState
        self.map = map
        self.disk = disk
        self.flight = flight
    }

    /// Draws one frame into `target`: `time` seconds after the galaxy started to move, with the camera `travel` seconds
    /// on its way, `reveal` from 0 (dark) to 1 (there), over `ground` in sRGB. Hands back the buffer to commit.
    func draw(
        into target: MTLTexture, scale: Double, framing: Framing, ground: SIMD3<Float>, time: Double, travel: Double,
        reveal: Double
    ) -> MTLCommandBuffer? {
        let size = CGSize(width: Double(target.width) / scale, height: Double(target.height) / scale)
        guard let command = queue.makeCommandBuffer(), let gas = gasTexture(for: target),
            let backdrop = backdropStars(for: size)
        else { return nil }

        let turn = 0.02 * time
        var frame = Frame()
        frame.view = Self.view(tilt: Self.tilt, roll: framing.roll)
        frame.place = SIMD4(
            Float(framing.center.x), Float(size.height - framing.center.y),
            Float(framing.scale * (0.94 + 0.06 * reveal)), Float(Self.distance))
        frame.box = SIMD4(Float(size.width), Float(size.height), Float(scale), Float(reveal))
        frame.motion = SIMD4(
            Float(cos(turn)), Float(sin(turn)),
            Float((travel * 0.012 + reveal * 0.09).truncatingRemainder(dividingBy: 1)),
            Float(time * 0.012))
        frame.ground = SIMD4(ground, 1)

        guard let gasPass = Self.encoder(command, into: gas) else { return nil }
        gasPass.setRenderPipelineState(gasState)
        gasPass.setFragmentBytes(&frame, length: MemoryLayout<Frame>.stride, index: 0)
        gasPass.setFragmentTexture(map, index: 0)
        gasPass.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        gasPass.endEncoding()

        guard let pass = Self.encoder(command, into: target) else { return nil }
        pass.setRenderPipelineState(toneState)
        pass.setFragmentBytes(&frame, length: MemoryLayout<Frame>.stride, index: 0)
        pass.setFragmentTexture(gas, index: 0)
        pass.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)

        func points(_ stars: Stars, _ frame: Frame) {
            var frame = frame
            pass.setVertexBuffer(stars.buffer, offset: 0, index: 0)
            pass.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
            pass.drawPrimitives(type: .point, vertexStart: 0, vertexCount: stars.count)
        }

        pass.setRenderPipelineState(diskState)
        pass.setVertexTexture(map, index: 0)
        frame.look = SIMD4(0.55, 1, 1, Float(framing.sky))
        points(disk, frame)

        // The disk's shader with the galaxy taken out: flat on the screen, a unit is a point, and every star shines.
        var flat = frame
        flat.view = matrix_identity_float3x3
        flat.place = SIMD4(Float(size.width / 2), Float(size.height / 2), 1, 1e6)
        flat.look = SIMD4(1, 1.2, 0, Float(framing.sky))
        points(backdrop, flat)

        pass.setRenderPipelineState(flightState)
        frame.look = SIMD4(1, 92, 0, Float(framing.sky))
        points(flight, frame)
        pass.endEncoding()
        return command
    }

    /// Rolls the tilted disk on the screen; the columns are where the galaxy's own axes point.
    private static func view(tilt: Double, roll: Double) -> simd_float3x3 {
        let lean = Float(tilt * .pi / 180)
        let turn = Float(roll * .pi / 180)
        return simd_float3x3(
            SIMD3(cos(turn), sin(turn), 0),
            SIMD3(-sin(turn) * cos(lean), cos(turn) * cos(lean), -sin(lean)),
            SIMD3(-sin(turn) * sin(lean), cos(turn) * sin(lean), cos(lean)))
    }

    private static func encoder(_ command: MTLCommandBuffer, into texture: MTLTexture) -> MTLRenderCommandEncoder? {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = texture
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        return command.makeRenderCommandEncoder(descriptor: pass)
    }

    private static func texture(_ device: MTLDevice, _ format: MTLPixelFormat, _ width: Int, _ height: Int, mips: Bool)
        -> MTLTexture?
    {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: format, width: width, height: height, mipmapped: mips)
        descriptor.usage = [.renderTarget, .shaderRead]
        descriptor.storageMode = .private
        return device.makeTexture(descriptor: descriptor)
    }

    private static func drawMap(device: MTLDevice, queue: MTLCommandQueue, state: MTLRenderPipelineState) -> MTLTexture?
    {
        guard let map = texture(device, .rgba8Unorm, mapSize, mapSize, mips: true),
            let command = queue.makeCommandBuffer(), let pass = encoder(command, into: map)
        else { return nil }
        var size = Float(mapSize)
        pass.setRenderPipelineState(state)
        pass.setFragmentBytes(&size, length: MemoryLayout<Float>.stride, index: 0)
        pass.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        pass.endEncoding()
        guard let mips = command.makeBlitCommandEncoder() else { return nil }
        mips.generateMipmaps(for: map)
        mips.endEncoding()
        command.commit()
        return map
    }

    private static func stars(_ stars: [SpiralStars.Star], device: MTLDevice) -> Stars? {
        device.makeBuffer(bytes: stars, length: max(1, stars.count) * MemoryLayout<SpiralStars.Star>.stride)
            .map { Stars(buffer: $0, count: stars.count) }
    }

    private func gasTexture(for target: MTLTexture) -> MTLTexture? {
        let (width, height) = ((target.width + 1) / 2, (target.height + 1) / 2)
        if gas?.width != width || gas?.height != height {
            gas = Self.texture(device, .rgba16Float, width, height, mips: false)
        }
        return gas
    }

    private func backdropStars(for size: CGSize) -> Stars? {
        if backdrop?.size != size {
            backdrop = Self.stars(SpiralStars.backdrop(width: size.width, height: size.height), device: device)
                .map { (size, $0) }
        }
        return backdrop?.stars
    }
}
