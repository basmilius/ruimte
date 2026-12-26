/* Adapted from React Bits Galaxy: https://github.com/DavidHDev/react-bits/tree/main/src/ts-default/Backgrounds/Galaxy
   Copyright (c) 2026 David Haz. License: ./LICENSE.md (MIT + Commons Clause). */

import { useEffect, useRef } from 'react';

interface GalaxySettings {
    focal: [number, number];
    density: number;
    starColors: [string, string, string];
}

interface GalaxyProps extends GalaxySettings {
    onUnavailable: () => void;
}

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> };

type Variant = { program: WebGLProgram | null; linked: Program | null; done: boolean };

const LAYERS = 4;
const COLORS = 3;
const FRAME_MS = 1000 / 60;
const INTRO_SECONDS = 2.2;
const FLIGHT_SPEED = 0.05;
const ROTATION_SPEED = 0.1;
const GLOW = 0.3;

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uFocal;
uniform float uGloss;
uniform float uDepth;
uniform float uDensity;
uniform vec2 uMouse;
uniform float uStarGlow;
uniform float uSquash;
uniform float uRotationAngle;
uniform float uMouseActiveFactor;
uniform vec3 uColors[${COLORS}];
uniform float uWarp;
uniform float uReveal;
out vec4 outColor;

#define MAT45 mat2(0.7071, -0.7071, 0.7071, 0.7071)
#define PERIOD 3.0
#define FLARE_GAIN ${GLOW}
#define TWINKLE 0.3
#define REPEL_PUSH 0.1
#define REPEL_RADIUS 0.24

float Hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float tri(float x) {
  return abs(fract(x) * 2.0 - 1.0);
}

float tris(float x) {
  float t = fract(x);
  return 1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0));
}

float trisn(float x) {
  float t = fract(x);
  return 2.0 * (1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0))) - 1.0;
}

float Star(vec2 uv, float flare, vec2 radial, float invReach) {
#ifdef WARP
  float along = dot(uv, radial);
  float d = sqrt(max(dot(uv, uv) - uSquash * along * along, 0.0));
#else
  float d = length(uv);
#endif
  float m = uStarGlow / d;
  float rays = smoothstep(0.0, 1.0, 1.0 - abs(uv.x * uv.y * 1000.0));
  m += rays * flare * FLARE_GAIN;
  uv *= MAT45;
  rays = smoothstep(0.0, 1.0, 1.0 - abs(uv.x * uv.y * 1000.0));
  m += rays * 0.3 * flare * FLARE_GAIN;
  m *= smoothstep(1.0, 0.2, d * invReach);
#ifdef WARP
  m *= mix(1.0, smoothstep(1.0, 0.55, length(uv) * invReach), min(uWarp * 4.0, 1.0));
#endif
  return m;
}

vec3 StarLayer(vec2 uv, vec2 radial, vec2 repelAt, float pushCells, float spread) {
  vec3 col = vec3(0.0);
  vec2 gv = fract(uv) - 0.5;
  vec2 id = floor(uv);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 offset = vec2(float(x), float(y));
      vec2 si = id + offset;
      float seed = Hash21(si);
      float size = fract(seed * 345.32);
      float glossLocal = tri(uGloss / (PERIOD * seed + 1.0));
      float flareSize = smoothstep(0.9, 1.0, size) * glossLocal;

      float pick = Hash21(si + 7.0) * ${COLORS}.0;
      vec3 base = uColors[int(min(floor(pick), ${COLORS - 1}.0))];
      vec2 pad = vec2(tris(seed * 34.0 + uTime / 10.0), tris(seed * 38.0 + uTime / 30.0)) - 0.5;
      vec2 shift = vec2(0.0);
      float invReach = 1.0;
#ifdef REPEL
      vec2 away = si + 0.5 + pad - repelAt;
      float dist = length(away);
      float q = dist * spread;
      float cells = pushCells * exp(-q * q);
      float moved = cells * inversesqrt(1.0 + cells * cells * 2.78);
      shift = away * (moved / max(dist, 0.0001));
      invReach = 1.0 / (1.0 - moved);
#endif
      float star = Star(gv - offset - pad - shift, flareSize, radial, invReach);
      float twinkle = trisn(uTime + seed * 6.2831) * 0.5 + 1.0;
      twinkle = mix(1.0, twinkle, TWINKLE);
      col += star * twinkle * size * base;
    }
  }
  return col;
}

void main() {
  vec2 focalPx = uFocal * uResolution;
  vec2 uv = (gl_FragCoord.xy - focalPx) / uResolution.y;
  vec2 repelAt = (uMouse * uResolution - focalPx) / uResolution.y;
  float push = REPEL_PUSH * uMouseActiveFactor;

  vec2 radial = length(uv) > 0.0001 ? normalize(uv) : vec2(1.0, 0.0);
  mat2 turn = mat2(cos(uRotationAngle), -sin(uRotationAngle), sin(uRotationAngle), cos(uRotationAngle));
  uv = turn * uv;
  radial = turn * radial;
  repelAt = turn * repelAt;

  vec3 col = vec3(0.0);
  for (int k = 0; k < ${LAYERS}; k++) {
    float i = float(k) / ${LAYERS}.0;
    float depth = fract(i + uDepth);
    float scale = mix(20.0 * uDensity, 0.5 * uDensity, depth);
    float fade = depth * smoothstep(1.0, 0.9, depth);
    vec2 offset = vec2(i * 453.32);
    col += StarLayer(uv * scale + offset, radial, repelAt * scale + offset, push * scale, 1.0 / (scale * REPEL_RADIUS)) * fade;
  }
  col *= uReveal;

  float energy = max(max(col.r, col.g), col.b);
  vec3 tint = col / max(energy, 0.0001);
  // Match coverage to radiance so dim stars cannot carry an opaque black halo.
  float alpha = min(energy * smoothstep(0.0, 0.3, length(col)), 1.0);
  outColor = vec4(tint * alpha, alpha);
}`;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function keyOf(repel: boolean, warp: boolean): number {
    return (repel ? 2 : 0) + (warp ? 1 : 0);
}

function start(gl: WebGL2RenderingContext, repel: boolean, warp: boolean): WebGLProgram | null {
    const defines = `${repel ? '#define REPEL\n' : ''}${warp ? '#define WARP\n' : ''}`;
    const program = gl.createProgram();
    const vertex = gl.createShader(gl.VERTEX_SHADER);
    const fragment = gl.createShader(gl.FRAGMENT_SHADER);
    if (!program || !vertex || !fragment) {
        return null;
    }
    gl.shaderSource(vertex, VERTEX);
    gl.shaderSource(fragment, FRAGMENT.replace('\n', `\n${defines}`));
    gl.compileShader(vertex);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return program;
}

function finish(gl: WebGL2RenderingContext, program: WebGLProgram): Program | null {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        return null;
    }
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(program, i);
        if (info) {
            uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
        }
    }
    return { program, uniforms };
}

// WebGL's `useProgram` reads as a hook to the React Compiler, which would leave the component as written.
function bindProgram(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    gl.useProgram(program);
}

function Galaxy({ focal, density, starColors, onUnavailable }: GalaxyProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const wakeRef = useRef<(() => void) | null>(null);
    const settings: GalaxySettings = { focal, density, starColors };
    const settingsRef = useRef(settings);
    // Read when the context fails, so a caller's new function never tears down and rebuilds the WebGL scene.
    const unavailableRef = useRef(onUnavailable);

    useEffect(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        const gl = canvas?.getContext('webgl2', {
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            depth: false,
            stencil: false
        });
        if (!container || !canvas || !gl) {
            unavailableRef.current();
            return undefined;
        }

        const parallel = gl.getExtension('KHR_parallel_shader_compile');
        const programs = new Map<number, Variant>();
        const entry = (repel: boolean, warp: boolean) => {
            const key = keyOf(repel, warp);
            let found = programs.get(key);
            if (!found) {
                found = { program: start(gl, repel, warp), linked: null, done: false };
                programs.set(key, found);
            }
            return found;
        };
        const variant = (repel: boolean, warp: boolean, wait: boolean) => {
            const found = entry(repel, warp);
            if (!found.done && found.program) {
                if (!wait && parallel && !gl.getProgramParameter(found.program, parallel.COMPLETION_STATUS_KHR)) {
                    return null;
                }
                found.linked = finish(gl, found.program);
                found.done = true;
            }
            return found.linked;
        };
        if (!variant(false, false, true)) {
            programs.forEach((found) => found.program && gl.deleteProgram(found.program));
            unavailableRef.current();
            return undefined;
        }

        const buffer = gl.createBuffer();
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
        let reduce = motionPreference.matches;
        const cache = new Map<string, number[]>();
        const parse = (value: string): number[] => {
            const cached = cache.get(value);
            if (cached) {
                return cached;
            }
            let rgb = [1, 1, 1];
            if (probe) {
                probe.clearRect(0, 0, 1, 1);
                probe.fillStyle = '#000000';
                probe.fillStyle = value;
                probe.fillRect(0, 0, 1, 1);
                const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
                rgb = [r / 255, g / 255, b / 255];
            }
            cache.set(value, rgb);
            return rgb;
        };
        const colors = new Float32Array(COLORS * 3);

        const pointer = { x: 0.5, y: 0.5, inside: false };
        const state = {
            time: 0,
            gloss: 0,
            depth: 0,
            angle: 0,
            mx: 0.5,
            my: 0.5,
            active: 0,
            boost: 0,
            reveal: reduce ? 1 : 0
        };
        let raf = 0;
        let last = 0;
        let visible = true;

        const render = () => {
            const s = settingsRef.current;
            s.starColors.forEach((value, index) => colors.set(parse(value), index * 3));
            const repel = state.active > 0;
            const warp = state.boost > 0;
            const base = variant(false, false, true);
            if (!base) {
                return;
            }
            const program = (repel || warp ? variant(repel, warp, false) : null) ?? base;
            const u = program.uniforms;
            gl.viewport(0, 0, canvas.width, canvas.height);
            bindProgram(gl, program.program);
            gl.bindVertexArray(vao);
            gl.uniform1f(u.uTime, state.time);
            gl.uniform2f(u.uResolution, canvas.width, canvas.height);
            gl.uniform2f(u.uFocal, s.focal[0], s.focal[1]);
            gl.uniform1f(u.uGloss, state.gloss);
            gl.uniform1f(u.uDepth, state.depth);
            gl.uniform1f(u.uDensity, s.density);
            gl.uniform2f(u.uMouse, state.mx, state.my);
            const stretch = 1 + state.boost * 5;
            gl.uniform1f(u.uStarGlow, (0.05 * GLOW) / Math.pow(stretch, 0.6));
            gl.uniform1f(u.uSquash, 1 - 1 / (stretch * stretch));
            gl.uniform1f(u.uRotationAngle, state.angle);
            gl.uniform1f(u.uMouseActiveFactor, state.active);
            gl.uniform3fv(u.uColors, colors);
            gl.uniform1f(u.uWarp, state.boost);
            const fade = Math.min(1, state.reveal / 0.35);
            gl.uniform1f(u.uReveal, fade * fade * (3 - 2 * fade));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        };

        const frame = (now: number) => {
            raf = 0;
            if (!visible || document.hidden) {
                return;
            }
            if (last && now - last < FRAME_MS - 0.5) {
                raf = requestAnimationFrame(frame);
                return;
            }
            const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
            last = now;
            const motion = reduce ? 0 : 1;
            if (state.reveal < 1) {
                state.reveal = Math.min(1, state.reveal + dt / INTRO_SECONDS);
                state.boost = Math.max(state.boost, Math.pow(1 - state.reveal, 2) * 1.4);
            }
            state.time += dt * motion;
            state.gloss += dt * FLIGHT_SPEED * motion;
            state.depth += dt * FLIGHT_SPEED * motion * (1 + state.boost * 14);
            state.angle += dt * ROTATION_SPEED * motion;
            state.boost *= Math.exp(-dt * 1.3);
            if (state.boost < 0.001) {
                state.boost = 0;
            }

            const follow = 1 - Math.exp(-dt / 0.325);
            const engaged = pointer.inside && !reduce;
            if (engaged) {
                state.mx += (pointer.x - state.mx) * follow;
                state.my += (pointer.y - state.my) * follow;
            }
            const target = engaged ? 1 : 0;
            state.active += (target - state.active) * follow;
            if (Math.abs(target - state.active) < 0.001) {
                state.active = target;
            }

            render();
            const busy = motion > 0 || state.boost > 0 || state.active !== target || state.reveal < 1;
            if (busy) {
                raf = requestAnimationFrame(frame);
            } else {
                last = 0;
            }
        };

        const wake = () => {
            if (!raf && visible && !document.hidden) {
                raf = requestAnimationFrame(frame);
            }
        };

        const resize = () => {
            const width = Math.max(1, container.clientWidth);
            const height = Math.max(1, container.clientHeight);
            const ratio = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.max(1, Math.round(width * ratio));
            canvas.height = Math.max(1, Math.round(height * ratio));
            render();
            wake();
        };

        const locate = (event: PointerEvent) => {
            const rect = container.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
            pointer.x = x / Math.max(1, rect.width);
            pointer.y = 1 - y / Math.max(1, rect.height);
        };

        const onPointerMove = (event: PointerEvent) => {
            if (reduce) {
                return;
            }
            locate(event);
            wake();
        };

        const onPointerDown = (event: PointerEvent) => {
            if (reduce) {
                return;
            }
            locate(event);
            if (!pointer.inside) {
                return;
            }
            state.boost = Math.min(1.6, state.boost + 1);
            wake();
        };

        const onPointerUp = (event: PointerEvent) => {
            if (event.pointerType !== 'mouse') {
                pointer.inside = false;
            }
        };

        const onPointerLeave = () => {
            pointer.inside = false;
        };

        const onVisibility = () => {
            last = 0;
            wake();
        };

        const onMotionChange = () => {
            reduce = motionPreference.matches;
            if (reduce) {
                state.boost = 0;
                state.active = 0;
                state.reveal = 1;
            }
            last = 0;
            wake();
        };
        const onContextLost = () => {
            cancelAnimationFrame(raf);
            unavailableRef.current();
        };
        canvas.addEventListener('webglcontextlost', onContextLost);
        motionPreference.addEventListener('change', onMotionChange);
        const resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(container);
        const intersection = new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
            if (visible) {
                last = 0;
                wake();
            }
        });
        intersection.observe(container);
        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('pointerdown', onPointerDown, { passive: true });
        window.addEventListener('pointerup', onPointerUp, { passive: true });
        window.addEventListener('pointercancel', onPointerUp, { passive: true });
        document.documentElement.addEventListener('pointerleave', onPointerLeave);
        document.addEventListener('visibilitychange', onVisibility);
        resize();

        entry(false, true);
        entry(true, false);
        entry(true, true);

        wakeRef.current = () => {
            if (!raf) {
                render();
            }
            wake();
        };

        return () => {
            cancelAnimationFrame(raf);
            wakeRef.current = null;
            canvas.removeEventListener('webglcontextlost', onContextLost);
            motionPreference.removeEventListener('change', onMotionChange);
            resizeObserver.disconnect();
            intersection.disconnect();
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
            document.documentElement.removeEventListener('pointerleave', onPointerLeave);
            document.removeEventListener('visibilitychange', onVisibility);
            programs.forEach((found) => found.program && gl.deleteProgram(found.program));
            gl.deleteBuffer(buffer);
            gl.deleteVertexArray(vao);
            // Leave the context alive for React Strict Mode's second setup on the same canvas.
        };
    }, []);

    useEffect(() => {
        settingsRef.current = settings;
        unavailableRef.current = onUnavailable;
        wakeRef.current?.();
    });

    return (
        <div ref={containerRef} className="galaxy-container">
            <canvas ref={canvasRef} className="galaxy-canvas" aria-hidden="true" />
        </div>
    );
}

export default Galaxy;
