import { describe, expect, test } from 'bun:test';
import { NODE_ACCENT_COLORS, NODE_ACCENT_NAMES } from '@ruimte/contracts';
import { accentHeaderStyle, accentInk, boldHeaderStyle, notePaperFill } from './accents';
import { channelsOf, contrastOf } from './contrast';

/* `color-mix(in srgb, first share%, second)`, which is how a bold header writes its tokens. */
function mixed(value: string): string {
    const [, first, share, second] = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, (#[0-9a-f]{6})\)$/.exec(value)!;
    const [from, to] = [channelsOf(first!), channelsOf(second!)];
    return `#${from
        .map((channel, i) =>
            Math.round(channel * (Number(share) / 100) + to[i]! * (1 - Number(share) / 100))
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`;
}

describe('the header of a bold node', () => {
    test.each([...NODE_ACCENT_NAMES])('reads its title and its icons on %s, under the pointer too', (name) => {
        const accent = NODE_ACCENT_COLORS[name];
        const style = boldHeaderStyle(accent) as Record<string, string>;
        const title = style['--text']!;
        const icon = mixed(style['--text-muted']!);

        expect(style.backgroundColor).toBe(accent);
        expect(contrastOf(title, accent)).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf(icon, accent)).toBeGreaterThanOrEqual(3);

        for (const ground of ['--surface-hover', '--surface-active', '--surface-raised', '--field']) {
            expect(contrastOf(title, mixed(style[ground]!))).toBeGreaterThanOrEqual(4.5);
        }
    });

    test('takes light ink on a dark accent and dark ink on a light one', () => {
        const light = NODE_ACCENT_NAMES.filter((name) => accentInk(NODE_ACCENT_COLORS[name]) === '#ffffff');
        expect(light).toEqual(['red', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose']);
    });
});

test('a note keeps its paper, a mix with the surface, while a quiet header is a tint of the color alone', () => {
    expect(notePaperFill('teal')).toBe('color-mix(in srgb, #009689 20%, var(--surface-raised))');
    expect(accentHeaderStyle(NODE_ACCENT_COLORS.teal).backgroundColor).not.toContain('--surface');
});
