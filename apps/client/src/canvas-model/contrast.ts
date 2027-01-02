/* Every color here is six-digit hex. */
export function channelsOf(hex: string): [number, number, number] {
    const value = Number.parseInt(hex.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/* The relative luminance of WCAG, 0 for black and 1 for white. */
export function luminanceOf(hex: string): number {
    const [red, green, blue] = channelsOf(hex).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function contrastOf(first: string, second: string): number {
    const [lighter, darker] = [luminanceOf(first), luminanceOf(second)].sort((a, b) => b - a);
    return (lighter! + 0.05) / (darker! + 0.05);
}
