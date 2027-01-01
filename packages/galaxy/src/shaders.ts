/* The map covers this many units to each side of the center; one unit is about a quarter of the visible disk. */
export const MAP_EXTENT = 2.5;

const NOISE = `
float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash(cell), hash(cell + vec2(1.0, 0.0)), u.x),
        mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), u.x),
        u.y
    );
}
float fbm(vec2 p) {
    float value = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 6; i++) {
        value += weight * noise(p);
        p = mat2(1.62, 1.22, -1.22, 1.62) * p + 13.7;
        weight *= 0.5;
    }
    return value;
}`;

export const FULLSCREEN_VERTEX = `#version 300 es
void main() {
    vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(corner, 0.0, 1.0);
}`;

/* The galaxy seen from straight above, drawn once: light in red, dust in green, young stars in blue. The square root
   keeps the faint outskirts apart in eight bits. */
export const MAP_FRAGMENT = `#version 300 es
precision highp float;
uniform float uSize;
uniform float uPitch;
uniform float uArms;
uniform float uArmWidth;
out vec4 color;
${NOISE}
float around(float phase, float at, float width) {
    float distance = abs(fract(phase - at + 0.5) - 0.5) / width;
    return exp(-distance * distance);
}
void main() {
    vec2 p = (gl_FragCoord.xy / uSize * 2.0 - 1.0) * ${MAP_EXTENT.toFixed(1)};
    float radius = length(p) + 1e-4;
    float angle = atan(p.y, p.x);

    // Turned back along part of the spiral, so the clouds stretch out along the arms.
    float shear = uPitch * 0.7 * log(radius + 0.12);
    vec2 q = mat2(cos(shear), -sin(shear), sin(shear), cos(shear)) * p;

    float cloud = fbm(q * 2.6 + 40.0);
    float middle = fbm(q * 6.5 + vec2(cloud * 2.0, 17.0));
    float fine = fbm(mix(q, p, 0.35) * 21.0 + 90.0 + middle * 2.0);
    float phase = (angle - uPitch * log(radius + 0.06) + (cloud - 0.5) * 2.6) * uArms / 6.2831853;
    float arm = around(phase, 0.5, uArmWidth);
    float lane = around(phase, 0.5 + uArmWidth * 1.05, uArmWidth * 0.42);

    float disk = exp(-radius * 1.25) * smoothstep(2.4, 0.9, radius);
    float knots = smoothstep(0.3, 0.72, middle) * 0.75 + smoothstep(0.4, 0.75, fine) * 0.75;
    float light = disk * (0.16 + arm * (0.18 + 1.5 * knots));
    float veins = smoothstep(0.46, 0.66, fbm(mix(q, p, 0.2) * 11.0 + 7.0 + cloud * 3.0));
    float dust = (lane * (0.35 + middle) + veins * 0.5) * smoothstep(2.1, 0.5, radius) * smoothstep(0.08, 0.35, radius);
    float young = arm * smoothstep(0.52, 0.75, fine) * smoothstep(0.4, 0.62, middle) * smoothstep(0.25, 0.8, radius) * smoothstep(2.3, 1.2, radius);

    color = vec4(sqrt(clamp(vec3(light, dust, young), 0.0, 1.0)), 1.0);
}`;

/* Light through the disk, from the camera to the back: every step adds what glows there and takes off what dust in
   front of it swallows. */
export const GAS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uMap;
uniform vec2 uCenter;
uniform float uPixel;
uniform float uScale;
uniform float uDistance;
uniform mat3 uView;
uniform vec2 uSpin;
uniform int uSteps;
uniform float uThickness;
uniform float uDust;
uniform float uGas;
uniform float uSoftness;
uniform float uBulge;
uniform float uBulgeSize;
uniform vec3 uArmColor;
uniform vec3 uYoungColor;
uniform vec3 uCoreColor;
out vec4 color;
const float EXTENT = ${MAP_EXTENT.toFixed(1)};
void main() {
    vec2 at = (gl_FragCoord.xy * uPixel - uCenter) / uScale;
    vec3 origin = vec3(0.0, 0.0, uDistance) * uView;
    vec3 ray = normalize(vec3(at, -uDistance)) * uView;

    float nearest = -dot(origin, ray);
    vec3 closest = origin + ray * nearest;
    float miss = length(closest * vec3(1.0, 1.0, 1.35));
    vec3 bulge = uCoreColor * (exp(-miss / uBulgeSize) + 0.09 * exp(-miss / (uBulgeSize * 2.6))) * uBulge;

    float reach = EXTENT * EXTENT - dot(closest, closest);
    float slab = uThickness * 2.6;
    float slope = abs(ray.z) < 1e-4 ? 1e-4 : ray.z;
    float first = (-slab - origin.z) / slope;
    float second = (slab - origin.z) / slope;
    float start = max(min(first, second), nearest - sqrt(max(reach, 0.0)));
    float end = min(max(first, second), nearest + sqrt(max(reach, 0.0)));

    vec3 light = vec3(0.0);
    vec3 through = vec3(1.0);
    vec3 beforeCore = vec3(1.0);

    if (reach > 0.0 && end > start) {
        float size = (end - start) / float(uSteps);
        float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (int i = 0; i < uSteps; i++) {
            float along = start + (float(i) + dither) * size;
            vec3 p = origin + ray * along;
            // A little drift with height, or the clouds would stand up straight like a cutout.
            vec2 flat_ = p.xy + p.z * vec2(0.5, -0.35);
            vec2 turned = vec2(flat_.x * uSpin.x - flat_.y * uSpin.y, flat_.x * uSpin.y + flat_.y * uSpin.x);
            vec2 at_ = turned / (2.0 * EXTENT) + 0.5;
            // A level of its own choosing, since the dither above would make neighboring pixels pick different ones.
            vec3 map = textureLod(uMap, at_, uSoftness * (1.0 + 0.45 * length(flat_))).rgb;
            map *= map;
            float radius = length(p.xy);
            float height = p.z / uThickness;
            float layer = exp(-height * height);
            float warm = exp(-radius * 2.4);
            vec3 glow = map.r * mix(uArmColor, uCoreColor, warm) * uGas + map.b * uYoungColor * uGas * 0.55;
            float soot = map.g * exp(-height * height * 5.0) * uDust;
            light += through * glow * layer * size / uThickness;
            through *= exp(-soot * vec3(0.72, 1.0, 1.32) * size / uThickness);
            if (along < nearest) {
                beforeCore = through;
            }
        }
    }

    color = vec4(light + bulge * beforeCore, 1.0);
}`;

export const TONE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uLight;
uniform vec2 uResolution;
uniform float uGamma;
uniform float uReveal;
out vec4 color;
void main() {
    vec3 light = texture(uLight, gl_FragCoord.xy / uResolution).rgb * uReveal;
    vec3 tone = pow(1.0 - exp(-light), vec3(uGamma));
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    color = vec4(tone + grain / 160.0, 1.0);
}`;

/* Stars that belong to the disk. They stand still, and each shines as bright as the map is where it stands, so the arms
   turn through them. */
export const DISK_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aLook;
uniform sampler2D uMap;
uniform vec2 uCenter;
uniform vec2 uViewport;
uniform float uRatio;
uniform float uScale;
uniform float uDistance;
uniform mat3 uView;
uniform vec2 uSpin;
uniform float uFollow;
uniform float uBrightness;
uniform float uSize;
uniform float uReveal;
uniform vec3 uArmColor;
uniform vec3 uCoreColor;
out vec3 vColor;
void main() {
    float radius = aPlace.x;
    vec3 p = vec3(cos(aPlace.y) * radius, sin(aPlace.y) * radius, aPlace.z);
    vec2 turned = vec2(p.x * uSpin.x - p.y * uSpin.y, p.x * uSpin.y + p.y * uSpin.x);
    vec3 map = textureLod(uMap, turned / ${(MAP_EXTENT * 2).toFixed(1)} + 0.5, 0.0).rgb;
    map *= map;
    // Against the falloff of the disk, since the stars already thin out toward the edge.
    float place = (map.r * 1.3 + map.b * 0.5) / (exp(-radius * 1.25) + 0.05);
    float shine = mix(1.0, (0.07 + pow(place, 1.5) * 1.5) / (map.g * 1.5 + 0.7), uFollow);

    vec3 view = uView * p;
    float perspective = uDistance / max(uDistance - view.z, 0.02);
    vec2 screen = uCenter + view.xy * uScale * perspective;
    gl_Position = vec4(screen / uViewport * 2.0 - 1.0, 0.0, 1.0);

    // Below this size a point flickers as it crosses pixels, so a smaller star gets dimmer instead.
    float wanted = uSize * aLook.x * uRatio * clamp(perspective, 0.6, 2.6);
    float size = max(wanted, 2.4);
    gl_PointSize = size;
    float faint = (wanted / size) * (wanted / size);
    vec3 tint = mix(uArmColor, uCoreColor, clamp(exp(-radius * 1.9) + aLook.z * 0.35, 0.0, 1.0));
    vColor = tint * aLook.y * shine * faint * uBrightness * uReveal;
    if (dot(vColor, vec3(1.0)) < 0.012) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }
}`;

export const POINT_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 vColor;
out vec4 color;
void main() {
    float away = length(gl_PointCoord - 0.5) * 2.0;
    color = vec4(vColor * smoothstep(1.0, 0.15, away), 1.0);
}`;

/* Stars the camera flies past: a long tube around the line of sight that repeats, so the flight never ends. */
export const FLIGHT_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aLook;
uniform vec2 uCenter;
uniform vec2 uViewport;
uniform float uRatio;
uniform float uScale;
uniform float uTravel;
uniform float uTurn;
uniform float uSky;
uniform float uSize;
uniform float uBrightness;
uniform float uReveal;
uniform vec3 uArmColor;
uniform vec3 uCoreColor;
out vec3 vColor;
out float vSharp;
out float vFocus;
void main() {
    float depth = fract(aPlace.z - uTravel);
    float away = 0.16 + depth * 3.4;
    // The twist runs on the star's own depth, so it winds the tube into arms without turning a star as it nears.
    float angle = aPlace.y + uTurn + aPlace.z * 1.8;
    vec2 screen = uCenter + vec2(cos(angle), sin(angle) * 0.62) * aPlace.x * uScale / away;
    gl_Position = vec4(screen / uViewport * 2.0 - 1.0, 0.0, 1.0);

    float wanted = uSize * aLook.x * uRatio / (away + 0.25);
    float size = clamp(wanted, 3.0, 220.0);
    gl_PointSize = size;
    float faint = min(1.0, (wanted / size) * (wanted / size));
    // A star too near to look at goes out of focus and then out, as in a lens: its core first, its halo last.
    float near = smoothstep(0.0, 0.2, depth);
    float fade = smoothstep(1.0, 0.7, depth) * near;
    vec3 tint = aLook.z > 0.74 ? uCoreColor : mix(vec3(1.0), uArmColor, aLook.z / 0.74);
    // Fainter as it comes behind the headline, where a near star would wash out a letter.
    float down = (uViewport.y - screen.y) / uSky;
    float quiet = mix(1.0, 0.38, smoothstep(0.62, 0.86, down));
    vColor = tint * aLook.y * faint * fade * quiet * uBrightness * uReveal;
    vSharp = clamp(size / uRatio / 26.0, 0.0, 1.0);
    vFocus = smoothstep(0.02, 0.3, depth);
}`;

/* A small core in a wide halo, which is what makes a near star glow. */
export const GLOW_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vColor;
in float vSharp;
in float vFocus;
out vec4 color;
void main() {
    vec2 p = (gl_PointCoord - 0.5) * 2.0;
    float away = length(p);
    float edge = smoothstep(1.0, 0.2, away);
    float width = mix(0.42, 0.055, vSharp);
    float core = exp(-away * away / (width * width)) * 1.5 * vFocus;
    float halo = 0.012 / (away * away + 0.012) + 0.1 * exp(-away * away * 9.0);
    vec3 light = mix(vColor, vec3(dot(vColor, vec3(0.333))) * 1.25, core * 0.6) * core + vColor * halo * vSharp * 0.75;
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    color = vec4(max(light * edge + grain * edge / 255.0, 0.0), 1.0);
}`;
