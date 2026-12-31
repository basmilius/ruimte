import { GALAXY } from './settings.ts';
import {
    DISK_VERTEX,
    FLIGHT_VERTEX,
    FULLSCREEN_VERTEX,
    GAS_FRAGMENT,
    GLOW_FRAGMENT,
    MAP_EXTENT,
    MAP_FRAGMENT,
    POINT_FRAGMENT,
    TONE_FRAGMENT
} from './shaders.ts';

const MAP_SIZE = 2048;

/* Half the canvas's pixels are plenty for gas, which has no sharp edges; the stars over it are drawn at full size. */
const GAS_SHARE = 0.5;
const FLOATS_PER_STAR = 8;

/* Where the galaxy stands on its canvas, in CSS pixels and degrees. */
export interface GalaxyFraming {
    /* Its center, from the top left corner. */
    readonly center: readonly [x: number, y: number];

    /* Pixels per unit of the galaxy, which is about 2.3 units from its center to its edge. */
    readonly scale: number;

    /* How far it turns on the screen. */
    readonly roll: number;

    /* The height of the sky, below which near stars dim behind the words. */
    readonly sky: number;
    readonly diskStars: number;
    readonly flightStars: number;
}

export interface GalaxyFrame {
    /* Seconds the galaxy has been moving. */
    readonly time: number;

    /* Seconds the camera has flown, where it flies faster than the galaxy turns; `time` by default. */
    readonly travel?: number;

    /* From 0 (dark) to 1 (there). */
    readonly reveal: number;
}

export interface GalaxyRenderer {
    /** Fits the canvas to its box in CSS pixels. */
    resize(width: number, height: number, framing: GalaxyFraming, ratio: number): void;
    draw(frame: GalaxyFrame): void;
    dispose(): void;
}

interface Program {
    readonly handle: WebGLProgram;
    readonly uniform: (name: string) => WebGLUniformLocation | null;
}

interface Stars {
    readonly array: WebGLVertexArrayObject;
    readonly buffer: WebGLBuffer;
    readonly count: number;
}

interface Fields {
    readonly disk: Stars;
    readonly flight: Stars;
    readonly backdrop: Stars;
}

/* The same stars on every visit. */
function createRandom(seed: number): () => number {
    let state = seed;

    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

function diskStars(count: number, thickness: number): Float32Array {
    const random = createRandom(7);
    const stars = new Float32Array(count * FLOATS_PER_STAR);

    for (let i = 0; i < count; i++) {
        const radius = Math.min(MAP_EXTENT * 0.96, -Math.log(1 - random() * 0.965) * 0.86 + 0.015);
        const height = (random() + random() + random() - 1.5) * thickness * (1 + 1.6 * Math.exp(-radius * 5));
        const size = 0.75 + 0.6 * random() + 1.5 * random() ** 14;
        const light = 0.25 + 0.75 * random() ** 2 + 1.6 * random() ** 24;
        stars.set([radius, random() * Math.PI * 2, height, 0, size, light, random() - 0.5, 0], i * FLOATS_PER_STAR);
    }

    return stars;
}

function flightStars(count: number): Float32Array {
    const random = createRandom(11);
    const stars = new Float32Array(count * FLOATS_PER_STAR);

    for (let i = 0; i < count; i++) {
        const radius = 0.12 + 1.6 * random() ** 0.7;
        const arm = (Math.floor(random() * 3) / 3) * Math.PI * 2;
        const angle = arm + (random() + random() - 1) * 1.5;
        const size = 0.1 + 0.22 * random() + 1.5 * random() ** 9;
        stars.set([radius, angle, random(), 0, size, 0.35 + 0.65 * random(), random(), 0], i * FLOATS_PER_STAR);
    }

    return stars;
}

/* Rolls the tilted disk on the screen; the columns are where the galaxy's own axes point. */
function viewMatrix(tilt: number, roll: number): Float32Array {
    const lean = (tilt * Math.PI) / 180;
    const turn = (roll * Math.PI) / 180;
    const [cosLean, sinLean, cosTurn, sinTurn] = [Math.cos(lean), Math.sin(lean), Math.cos(turn), Math.sin(turn)];

    return new Float32Array([cosTurn, sinTurn, 0, -sinTurn * cosLean, cosTurn * cosLean, -sinLean, -sinTurn * sinLean, cosTurn * sinLean, cosLean]);
}

/**
 * Draws the galaxy on a canvas, or returns null where WebGL 2 is missing or runs without a graphics card. The disk is
 * drawn from above once, into a texture, so a frame only looks that up.
 */
export function createGalaxy(canvas: HTMLCanvasElement): GalaxyRenderer | null {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });

    if (!gl) {
        return null;
    }

    const programs: WebGLProgram[] = [];

    const compile = (vertex: string, fragment: string): Program | null => {
        const handle = gl.createProgram();

        for (const [type, source] of [
            [gl.VERTEX_SHADER, vertex],
            [gl.FRAGMENT_SHADER, fragment]
        ] as const) {
            const shader = gl.createShader(type);

            if (shader === null) {
                return null;
            }

            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(handle, shader);
            gl.deleteShader(shader);
        }

        gl.linkProgram(handle);
        programs.push(handle);

        if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
            return null;
        }

        const locations = new Map<string, WebGLUniformLocation | null>();

        return {
            handle,
            uniform: (name) => {
                if (!locations.has(name)) {
                    locations.set(name, gl.getUniformLocation(handle, name));
                }

                return locations.get(name) ?? null;
            }
        };
    };

    const createStars = (data: Float32Array): Stars => {
        const array = gl.createVertexArray();
        const buffer = gl.createBuffer();
        gl.bindVertexArray(array);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

        for (const slot of [0, 1]) {
            gl.enableVertexAttribArray(slot);
            gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, FLOATS_PER_STAR * 4, slot * 16);
        }

        return { array, buffer, count: data.length / FLOATS_PER_STAR };
    };

    const { gas, disk, flight, colors, arms } = GALAXY;
    const mapProgram = compile(FULLSCREEN_VERTEX, MAP_FRAGMENT);
    const gasProgram = compile(FULLSCREEN_VERTEX, GAS_FRAGMENT);
    const toneProgram = compile(FULLSCREEN_VERTEX, TONE_FRAGMENT);
    const diskProgram = compile(DISK_VERTEX, POINT_FRAGMENT);
    const flightProgram = compile(FLIGHT_VERTEX, GLOW_FRAGMENT);

    if (mapProgram === null || gasProgram === null || toneProgram === null || diskProgram === null || flightProgram === null) {
        programs.forEach((program) => gl.deleteProgram(program));

        return null;
    }

    const fullscreen = gl.createVertexArray();
    const target = gl.createFramebuffer();
    const map = gl.createTexture();
    const light = gl.createTexture();
    const smooth = gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;

    const texture = (handle: WebGLTexture, minify: number) => {
        gl.bindTexture(gl.TEXTURE_2D, handle);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minify);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };

    const drawMap = () => {
        texture(map, gl.LINEAR_MIPMAP_LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MAP_SIZE, MAP_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
        gl.viewport(0, 0, MAP_SIZE, MAP_SIZE);
        gl.useProgram(mapProgram.handle);
        gl.uniform1f(mapProgram.uniform('uSize'), MAP_SIZE);
        gl.uniform1f(mapProgram.uniform('uPitch'), arms.pitch);
        gl.uniform1f(mapProgram.uniform('uArms'), arms.count);
        gl.uniform1f(mapProgram.uniform('uArmWidth'), arms.width);
        gl.bindVertexArray(fullscreen);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.generateMipmap(gl.TEXTURE_2D);

        const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');

        if (anisotropic) {
            gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        }
    };

    drawMap();
    texture(light, gl.LINEAR);

    let size = { width: 1, height: 1, ratio: 1 };
    let framing: GalaxyFraming = { center: [0, 0], scale: 1, roll: 0, sky: 1, diskStars: 0, flightStars: 0 };
    let gasSize = { width: 1, height: 1 };
    let fields: Fields | null = null;

    const releaseFields = () => {
        for (const stars of fields === null ? [] : [fields.disk, fields.flight, fields.backdrop]) {
            gl.deleteBuffer(stars.buffer);
            gl.deleteVertexArray(stars.array);
        }

        fields = null;
    };

    const backdropStars = (width: number, height: number): Float32Array => {
        const random = createRandom(23);
        const count = Math.round((GALAXY.backdrop * width * height) / (1440 * 900));
        const stars = new Float32Array(count * FLOATS_PER_STAR);

        for (let i = 0; i < count; i++) {
            const x = (random() - 0.5) * width;
            const y = (random() - 0.5) * height;
            stars.set([Math.hypot(x, y), Math.atan2(y, x), 0, 0, 0.9 + random(), 0.12 + 0.75 * random() ** 5, random() - 0.2, 0], i * FLOATS_PER_STAR);
        }

        return stars;
    };

    const fillFields = () => {
        const { width, height } = size;
        releaseFields();

        fields = {
            disk: createStars(diskStars(framing.diskStars, disk.thickness)),
            flight: createStars(flightStars(framing.flightStars)),
            backdrop: createStars(backdropStars(width, height))
        };
    };

    const resize = (width: number, height: number, next: GalaxyFraming, ratio: number) => {
        const refill = width !== size.width || fields === null;
        size = { width, height, ratio };
        framing = next;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        gasSize = { width: Math.ceil(canvas.width * GAS_SHARE), height: Math.ceil(canvas.height * GAS_SHARE) };
        gl.bindTexture(gl.TEXTURE_2D, light);

        if (smooth) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gasSize.width, gasSize.height, 0, gl.RGBA, gl.HALF_FLOAT, null);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gasSize.width, gasSize.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        }

        if (refill) {
            fillFields();
        }
    };

    const draw = ({ time, travel = time, reveal }: GalaxyFrame) => {
        if (fields === null) {
            return;
        }

        const { width, height, ratio } = size;
        const scale = framing.scale * (0.94 + 0.06 * reveal);
        const center = [framing.center[0], height - framing.center[1]] as const;
        const view = viewMatrix(GALAXY.tilt, framing.roll);
        // The arms trail behind the turn, as they do in a real spiral.
        const turn = GALAXY.spin * time;

        const place = (program: Program) => {
            gl.useProgram(program.handle);
            gl.uniform2f(program.uniform('uCenter'), center[0], center[1]);
            gl.uniform1f(program.uniform('uScale'), scale);
            gl.uniform1f(program.uniform('uDistance'), GALAXY.distance);
            gl.uniformMatrix3fv(program.uniform('uView'), false, view);
            gl.uniform2f(program.uniform('uSpin'), Math.cos(turn), Math.sin(turn));
            gl.uniform3fv(program.uniform('uArmColor'), colors.arm);
            gl.uniform3fv(program.uniform('uYoungColor'), colors.young);
            gl.uniform3fv(program.uniform('uCoreColor'), colors.core);
            gl.uniform2f(program.uniform('uViewport'), width, height);
            gl.uniform1f(program.uniform('uRatio'), ratio);
            gl.uniform1f(program.uniform('uReveal'), reveal);
        };

        const points = (stars: Stars) => {
            gl.bindVertexArray(stars.array);
            gl.drawArrays(gl.POINTS, 0, stars.count);
        };

        gl.disable(gl.BLEND);
        gl.bindTexture(gl.TEXTURE_2D, map);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, light, 0);
        gl.viewport(0, 0, gasSize.width, gasSize.height);
        place(gasProgram);
        gl.uniform1f(gasProgram.uniform('uPixel'), height / gasSize.height);
        gl.uniform1i(gasProgram.uniform('uSteps'), gas.steps);
        gl.uniform1f(gasProgram.uniform('uThickness'), gas.thickness);
        gl.uniform1f(gasProgram.uniform('uGas'), gas.light);
        gl.uniform1f(gasProgram.uniform('uSoftness'), gas.softness);
        gl.uniform1f(gasProgram.uniform('uDust'), gas.dust);
        gl.uniform1f(gasProgram.uniform('uBulge'), gas.bulge);
        gl.uniform1f(gasProgram.uniform('uBulgeSize'), gas.bulgeSize);
        gl.bindVertexArray(fullscreen);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.bindTexture(gl.TEXTURE_2D, light);
        gl.useProgram(toneProgram.handle);
        gl.uniform2f(toneProgram.uniform('uResolution'), canvas.width, canvas.height);
        gl.uniform1f(toneProgram.uniform('uGamma'), gas.gamma);
        gl.uniform1f(toneProgram.uniform('uReveal'), reveal);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindTexture(gl.TEXTURE_2D, map);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        place(diskProgram);
        gl.uniform1f(diskProgram.uniform('uFollow'), 1);
        gl.uniform1f(diskProgram.uniform('uBrightness'), disk.brightness);
        gl.uniform1f(diskProgram.uniform('uSize'), disk.size);
        points(fields.disk);

        // The disk's shader with the galaxy taken out: flat on the screen, a unit is a pixel, and every star shines.
        gl.uniform2f(diskProgram.uniform('uCenter'), width / 2, height / 2);
        gl.uniform1f(diskProgram.uniform('uScale'), 1);
        gl.uniform1f(diskProgram.uniform('uDistance'), 1e6);
        gl.uniformMatrix3fv(diskProgram.uniform('uView'), false, viewMatrix(0, 0));
        gl.uniform1f(diskProgram.uniform('uFollow'), 0);
        gl.uniform1f(diskProgram.uniform('uBrightness'), 1);
        gl.uniform1f(diskProgram.uniform('uSize'), 1.2);
        points(fields.backdrop);

        place(flightProgram);
        // It arrives a little faster and slows down, which is the calm half of a jump.
        gl.uniform1f(flightProgram.uniform('uTravel'), travel * flight.speed + reveal * 0.09);
        gl.uniform1f(flightProgram.uniform('uTurn'), time * flight.turn);
        gl.uniform1f(flightProgram.uniform('uSky'), framing.sky);
        gl.uniform1f(flightProgram.uniform('uSize'), flight.size);
        gl.uniform1f(flightProgram.uniform('uBrightness'), flight.brightness);
        points(fields.flight);
    };

    const dispose = () => {
        releaseFields();
        programs.forEach((program) => gl.deleteProgram(program));
        gl.deleteTexture(map);
        gl.deleteTexture(light);
        gl.deleteFramebuffer(target);
        gl.deleteVertexArray(fullscreen);
    };

    return { resize, draw, dispose };
}
