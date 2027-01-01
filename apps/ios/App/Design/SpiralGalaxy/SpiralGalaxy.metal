// The website's galaxy (`packages/galaxy/src/shaders.ts`), with its settings (`settings.ts`) as constants. The screen
// counts up from the bottom, as it does there.
#include <metal_stdlib>
using namespace metal;

constant float3 spiralArm(0.5, 0.72, 1.25);
constant float3 spiralYoung(0.62, 0.5, 1.25);
constant float3 spiralCore(1.2, 0.88, 0.62);
constant float spiralExtent = 2.5;

/// The layout of `SpiralGalaxyRenderer.Frame`.
struct SpiralFrame {
    float3x3 view;
    /// The center, points per unit and the distance of the camera.
    float4 place;
    /// Width and height in points, pixels per point and how far it has come up out of the dark.
    float4 box;
    /// Cosine and sine of the turn of the arms, how far the camera flew and the turn of the flight.
    float4 motion;
    /// Brightness, size, whether a star shines as the map does, and the height of the sky.
    float4 look;
    /// The ground of the page.
    float4 ground;
};

struct SpiralStar {
    float4 place;
    float4 look;
};

struct SpiralPoint {
    float4 position [[position]];
    float size [[point_size]];
    float3 color;
    float sharp;
    float focus;
};

static float spiralHash(float2 p) {
    float3 q = fract(p.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

static float spiralNoise(float2 p) {
    float2 cell = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(spiralHash(cell), spiralHash(cell + float2(1, 0)), u.x),
               mix(spiralHash(cell + float2(0, 1)), spiralHash(cell + float2(1, 1)), u.x), u.y);
}

static float spiralClouds(float2 p) {
    float value = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 6; i++) {
        value += weight * spiralNoise(p);
        p = float2x2(float2(1.62, 1.22), float2(-1.22, 1.62)) * p + 13.7;
        weight *= 0.5;
    }
    return value;
}

static float spiralAround(float phase, float at, float width) {
    float distance = abs(fract(phase - at + 0.5) - 0.5) / width;
    return exp(-distance * distance);
}

static float spiralDither(float2 at) {
    return fract(52.9829189 * fract(dot(at, float2(0.06711056, 0.00583715))));
}

vertex float4 spiralFullscreen(uint index [[vertex_id]]) {
    return float4(index == 1 ? 3.0 : -1.0, index == 2 ? 3.0 : -1.0, 0.0, 1.0);
}

/// The galaxy seen from straight above, drawn once: light in red, dust in green, young stars in blue. The square root
/// keeps the faint outskirts apart in eight bits.
fragment float4 spiralMap(float4 at [[position]], constant float &size [[buffer(0)]]) {
    const float pitch = 2.2;
    const float armWidth = 0.26;
    float2 p = (at.xy / size * 2.0 - 1.0) * spiralExtent;
    float radius = length(p) + 1e-4;
    float angle = atan2(p.y, p.x);

    // Turned back along part of the spiral, so the clouds stretch out along the arms.
    float shear = pitch * 0.7 * log(radius + 0.12);
    float2 q = float2x2(float2(cos(shear), -sin(shear)), float2(sin(shear), cos(shear))) * p;

    float cloud = spiralClouds(q * 2.6 + 40.0);
    float middle = spiralClouds(q * 6.5 + float2(cloud * 2.0, 17.0));
    float fine = spiralClouds(mix(q, p, 0.35) * 21.0 + 90.0 + middle * 2.0);
    float phase = (angle - pitch * log(radius + 0.06) + (cloud - 0.5) * 2.6) * 3.0 / 6.2831853;
    float arm = spiralAround(phase, 0.5, armWidth);
    float lane = spiralAround(phase, 0.5 + armWidth * 1.05, armWidth * 0.42);

    float disk = exp(-radius * 1.25) * (1.0 - smoothstep(0.9, 2.4, radius));
    float knots = smoothstep(0.3, 0.72, middle) * 0.75 + smoothstep(0.4, 0.75, fine) * 0.75;
    float light = disk * (0.16 + arm * (0.18 + 1.5 * knots));
    float veins = smoothstep(0.46, 0.66, spiralClouds(mix(q, p, 0.2) * 11.0 + 7.0 + cloud * 3.0));
    float dust = (lane * (0.35 + middle) + veins * 0.5) * (1.0 - smoothstep(0.5, 2.1, radius))
        * smoothstep(0.08, 0.35, radius);
    float young = arm * smoothstep(0.52, 0.75, fine) * smoothstep(0.4, 0.62, middle) * smoothstep(0.25, 0.8, radius)
        * (1.0 - smoothstep(1.2, 2.3, radius));

    return float4(sqrt(saturate(float3(light, dust, young))), 1.0);
}

constexpr sampler spiralSampler(filter::linear, mip_filter::linear, address::clamp_to_edge);

/// Light through the disk, from the camera to the back: every step adds what glows there and takes off what dust in
/// front of it swallows. It fills half the pixels, which is plenty for gas.
fragment float4 spiralGas(float4 position [[position]], constant SpiralFrame &frame [[buffer(0)]],
                          texture2d<float> map [[texture(0)]]) {
    const int steps = 10;
    const float thickness = 0.02;
    const float gas = 0.24;
    const float bulgeSize = 0.075;
    float2 screen = position.xy * 2.0 / frame.box.z;
    float2 at = (float2(screen.x, frame.box.y - screen.y) - frame.place.xy) / frame.place.z;
    float distance = frame.place.w;
    float3 origin = float3(0.0, 0.0, distance) * frame.view;
    float3 ray = normalize(float3(at, -distance)) * frame.view;

    float nearest = -dot(origin, ray);
    float3 closest = origin + ray * nearest;
    float miss = length(closest * float3(1.0, 1.0, 1.35));
    float3 bulge = spiralCore * (exp(-miss / bulgeSize) + 0.09 * exp(-miss / (bulgeSize * 2.6))) * 3.0;

    float reach = spiralExtent * spiralExtent - dot(closest, closest);
    float slab = thickness * 2.6;
    float slope = abs(ray.z) < 1e-4 ? 1e-4 : ray.z;
    float first = (-slab - origin.z) / slope;
    float second = (slab - origin.z) / slope;
    float start = max(min(first, second), nearest - sqrt(max(reach, 0.0)));
    float end = min(max(first, second), nearest + sqrt(max(reach, 0.0)));

    float3 light = 0.0;
    float3 through = 1.0;
    float3 beforeCore = 1.0;

    if (reach > 0.0 && end > start) {
        float size = (end - start) / float(steps);
        float dither = spiralDither(position.xy);
        for (int i = 0; i < steps; i++) {
            float along = start + (float(i) + dither) * size;
            float3 p = origin + ray * along;
            // A little drift with height, or the clouds would stand up straight like a cutout.
            float2 flat = p.xy + p.z * float2(0.5, -0.35);
            float2 turned = float2(flat.x * frame.motion.x - flat.y * frame.motion.y,
                                   flat.x * frame.motion.y + flat.y * frame.motion.x);
            // A level of its own choosing, since the dither would make neighboring pixels pick different ones.
            float3 found = map.sample(spiralSampler, turned / (2.0 * spiralExtent) + 0.5,
                                      level(2.5 * (1.0 + 0.45 * length(flat)))).rgb;
            found *= found;
            float height = p.z / thickness;
            float layer = exp(-height * height);
            float warm = exp(-length(p.xy) * 2.4);
            float3 glow = found.r * mix(spiralArm, spiralCore, warm) * gas + found.b * spiralYoung * gas * 0.55;
            float soot = found.g * exp(-height * height * 5.0);
            light += through * glow * layer * size / thickness;
            through *= exp(-soot * float3(0.72, 1.0, 1.32) * size / thickness);
            if (along < nearest) {
                beforeCore = through;
            }
        }
    }

    return float4(light + bulge * beforeCore, 1.0);
}

/// The gas on the screen, laid over the page's ground as CSS's `screen` lays the desktop's.
fragment float4 spiralTone(float4 position [[position]], constant SpiralFrame &frame [[buffer(0)]],
                           texture2d<float> gas [[texture(0)]]) {
    float2 pixels = frame.box.xy * frame.box.z;
    float3 light = gas.sample(spiralSampler, position.xy / pixels).rgb * frame.box.w;
    float3 tone = pow(1.0 - exp(-light), float3(1.05)) + (spiralDither(position.xy) - 0.5) / 160.0;
    return float4(1.0 - (1.0 - saturate(tone)) * (1.0 - frame.ground.rgb), 1.0);
}

static float4 spiralClip(float2 screen, constant SpiralFrame &frame) {
    return float4(screen / frame.box.xy * 2.0 - 1.0, 0.0, 1.0);
}

/// Stars that belong to the disk. They stand still, and each shines as bright as the map is where it stands, so the
/// arms turn through them.
vertex SpiralPoint spiralDiskStar(uint index [[vertex_id]], constant SpiralStar *stars [[buffer(0)]],
                                  constant SpiralFrame &frame [[buffer(1)]], texture2d<float> map [[texture(0)]]) {
    SpiralStar star = stars[index];
    float radius = star.place.x;
    float3 p = float3(cos(star.place.y) * radius, sin(star.place.y) * radius, star.place.z);
    float2 turned = float2(p.x * frame.motion.x - p.y * frame.motion.y, p.x * frame.motion.y + p.y * frame.motion.x);
    float3 found = map.sample(spiralSampler, turned / (2.0 * spiralExtent) + 0.5, level(0.0)).rgb;
    found *= found;
    // Against the falloff of the disk, since the stars already thin out toward the edge.
    float place = (found.r * 1.3 + found.b * 0.5) / (exp(-radius * 1.25) + 0.05);
    float shine = mix(1.0, (0.07 + pow(place, 1.5) * 1.5) / (found.g * 1.5 + 0.7), frame.look.z);

    float3 view = frame.view * p;
    float perspective = frame.place.w / max(frame.place.w - view.z, 0.02);

    // Below this size a point flickers as it crosses pixels, so a smaller star gets dimmer instead.
    float wanted = frame.look.y * star.look.x * frame.box.z * clamp(perspective, 0.6, 2.6);
    float size = max(wanted, 2.4);
    float faint = (wanted / size) * (wanted / size);
    float3 tint = mix(spiralArm, spiralCore, saturate(exp(-radius * 1.9) + star.look.z * 0.35));

    SpiralPoint out;
    out.position = spiralClip(frame.place.xy + view.xy * frame.place.z * perspective, frame);
    out.size = size;
    out.color = tint * star.look.y * shine * faint * frame.look.x * frame.box.w;
    out.sharp = 0.0;
    out.focus = 0.0;
    if (dot(out.color, float3(1.0)) < 0.012) {
        out.position = float4(2.0, 2.0, 2.0, 1.0);
    }
    return out;
}

fragment float4 spiralDot(SpiralPoint in [[stage_in]], float2 at [[point_coord]]) {
    float away = length(at - 0.5) * 2.0;
    return float4(in.color * (1.0 - smoothstep(0.15, 1.0, away)), 1.0);
}

/// Stars the camera flies past: a long tube around the line of sight that repeats, so the flight never ends.
vertex SpiralPoint spiralFlightStar(uint index [[vertex_id]], constant SpiralStar *stars [[buffer(0)]],
                                    constant SpiralFrame &frame [[buffer(1)]]) {
    SpiralStar star = stars[index];
    float depth = fract(star.place.z - frame.motion.z);
    float away = 0.16 + depth * 3.4;
    // The twist runs on the star's own depth, so it winds the tube into arms without turning a star as it nears.
    float angle = star.place.y + frame.motion.w + star.place.z * 1.8;
    float2 screen = frame.place.xy + float2(cos(angle), sin(angle) * 0.62) * star.place.x * frame.place.z / away;

    float wanted = frame.look.y * star.look.x * frame.box.z / (away + 0.25);
    float size = clamp(wanted, 3.0, 220.0);
    float faint = min(1.0, (wanted / size) * (wanted / size));
    // A star too near to look at goes out of focus and then out, as in a lens: its core first, its halo last.
    float fade = (1.0 - smoothstep(0.7, 1.0, depth)) * smoothstep(0.0, 0.2, depth);
    float3 tint = star.look.z > 0.74 ? spiralCore : mix(float3(1.0), spiralArm, star.look.z / 0.74);
    // Fainter as it comes behind the words, where a near star would wash out a letter.
    float down = (frame.box.y - screen.y) / frame.look.w;
    float quiet = mix(1.0, 0.38, smoothstep(0.62, 0.86, down));

    SpiralPoint out;
    out.position = spiralClip(screen, frame);
    out.size = size;
    out.color = tint * star.look.y * faint * fade * quiet * frame.look.x * frame.box.w;
    out.sharp = saturate(size / frame.box.z / 26.0);
    out.focus = smoothstep(0.02, 0.3, depth);
    return out;
}

/// A small core in a wide halo, which is what makes a near star glow.
fragment float4 spiralGlow(SpiralPoint in [[stage_in]], float2 at [[point_coord]]) {
    float away = length((at - 0.5) * 2.0);
    float edge = 1.0 - smoothstep(0.2, 1.0, away);
    float width = mix(0.42, 0.055, in.sharp);
    float core = exp(-away * away / (width * width)) * 1.5 * in.focus;
    float halo = 0.012 / (away * away + 0.012) + 0.1 * exp(-away * away * 9.0);
    float3 light = mix(in.color, float3(dot(in.color, float3(0.333))) * 1.25, core * 0.6) * core
        + in.color * halo * in.sharp * 0.75;
    float grain = spiralDither(in.position.xy) - 0.5;
    return float4(max(light * edge + grain * edge / 255.0, 0.0), 1.0);
}
