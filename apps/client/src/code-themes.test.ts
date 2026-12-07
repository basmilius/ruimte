import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { createHighlighter } from 'shiki';
import { CODE_PALETTES, CODE_THEMES, type CodeRole } from './code-themes';

const HERE = fileURLToPath(new URL('.', import.meta.url));

function luminance(hex: string): number {
    const value = Number.parseInt(hex.slice(1, 7), 16);
    const [red, green, blue] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
        const unit = channel / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

function contrast(first: string, second: string): number {
    const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

// WCAG AA for text, and 3:1 for the roles of a side that sit below it, so a tweak cannot drop them further.
const QUIET_ROLES: Readonly<Record<'light' | 'dark', readonly CodeRole[]>> = {
    light: ['comment', 'docComment', 'docTag', 'decorator'],
    dark: ['docComment']
};
function floorOf(mode: 'light' | 'dark', role: CodeRole): number {
    return QUIET_ROLES[mode].includes(role) ? 3 : 4.5;
}

async function tokenIn(path: string, mode: 'light' | 'dark', token: string): Promise<string | undefined> {
    const css = await Bun.file(path).text();
    return new RegExp(`\\[data-theme="${mode}"\\]\\s*\\{[^}]*?${token}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1]?.toLowerCase();
}

/* Where a chat draws code: the terminal ground, which the terminal's stylesheet declares. */
function chatGround(mode: 'light' | 'dark'): Promise<string | undefined> {
    return tokenIn(Bun.resolveSync('@adecore/terminal/terminal.css', HERE), mode, '--term-bg');
}

/* Where a panel draws code: the surface the library's theme gives every panel. */
function panelGround(mode: 'light' | 'dark'): Promise<string | undefined> {
    return tokenIn(Bun.resolveSync('@adecore/ui/theme.css', HERE), mode, '--surface');
}

describe('the colors of our code themes', () => {
    for (const theme of CODE_THEMES) {
        const palette = CODE_PALETTES[theme.type];

        test(`${theme.name} carries the ground a chat draws code on`, async () => {
            expect(palette.background).toBe((await chatGround(theme.type)) ?? '');
            expect(theme.bg).toBe(palette.background);
        });

        test(`${theme.name} reads in every role on the chat's ground and on a panel's`, async () => {
            const panel = await panelGround(theme.type);
            expect(panel).toBeDefined();
            const failing = [palette.background, panel ?? ''].flatMap((ground) =>
                Object.entries(palette.colors)
                    .map(([role, color]) => ({ ground, role, color, ratio: contrast(color, ground) }))
                    .filter(({ role, ratio }) => ratio < floorOf(theme.type, role as CodeRole))
            );
            expect(failing).toEqual([]);
        });

        test(`${theme.name} draws every rule in a color of its palette`, () => {
            const colors = new Set(Object.values(palette.colors));
            for (const entry of theme.tokenColors ?? []) {
                const foreground = entry.settings.foreground;
                if (foreground !== undefined) {
                    expect(colors.has(foreground)).toBe(true);
                }
            }
        });
    }
});

const SAMPLES: readonly { lang: string; code: string; expected: Readonly<Record<string, CodeRole>> }[] = [
    {
        lang: 'tsx',
        code: [
            "import { useState } from 'react';",
            '/** @param start where to begin */',
            '@Component({ selector: 1 })',
            'export class Counter extends Base implements Api {}',
            'const LIMIT = 0x1f;',
            'const pattern = /^q+$/;',
            'export function Button(props: Props): JSX.Element {',
            '    const text = `${props.label}\\n`;',
            '    render(null);',
            '    return <div className="btn">{text}</div>;',
            '}'
        ].join('\n'),
        expected: {
            import: 'keyword',
            react: 'string',
            param: 'docTag',
            Component: 'decorator',
            Counter: 'type',
            Base: 'type',
            '0x1f': 'number',
            q: 'regex',
            Button: 'functionDeclaration',
            props: 'parameter',
            Props: 'type',
            label: 'property',
            '\\n': 'escape',
            render: 'call',
            null: 'keyword',
            div: 'tag',
            className: 'attribute',
            text: 'localVariable'
        }
    },
    {
        lang: 'python',
        code: ['@dataclass', 'class Point(Base):', '    def dist(self, other):', '        print(self.x, None)  # done'].join('\n'),
        expected: {
            dataclass: 'decorator',
            class: 'keyword',
            Point: 'type',
            dist: 'functionDeclaration',
            other: 'parameter',
            print: 'builtin',
            x: 'property',
            None: 'constant',
            done: 'comment'
        }
    },
    {
        lang: 'rust',
        code: ['#[derive(Debug)]', 'pub struct Point { x: i32 }', 'fn main() { let p = Point::new(3); println!("{}", p.x); }'].join('\n'),
        expected: { derive: 'decorator', struct: 'keyword', i32: 'type', main: 'functionDeclaration', new: 'functionCall', '3': 'number' }
    },
    {
        lang: 'go',
        code: ['package main', 'type Point struct { X int }', 'func (p *Point) Move(dx int) error { fmt.Println(p); return nil }'].join('\n'),
        expected: { func: 'keyword', Move: 'functionDeclaration', dx: 'parameter', int: 'type', Println: 'functionCall', X: 'property', nil: 'constant' }
    },
    {
        lang: 'php',
        code: [
            '<?php',
            'final class User extends Model {',
            '    public const MAX = 10;',
            '    public function greet(string $greeting = "Hello"): string',
            '    {',
            '        return strlen($greeting) . $this->title . self::$total . static::make() . $this->run() . PHP_EOL;',
            '    }',
            '}'
        ].join('\n'),
        expected: {
            final: 'keyword',
            User: 'type',
            Model: 'type',
            MAX: 'phpConstant',
            '10': 'number',
            string: 'keyword',
            greet: 'functionDeclaration',
            greeting: 'phpVariable',
            strlen: 'call',
            this: 'phpVariable',
            title: 'property',
            total: 'staticProperty',
            make: 'staticCall',
            run: 'call',
            PHP_EOL: 'phpConstant'
        }
    },
    {
        lang: 'php',
        code: ['<?php', '/** @param string $id the key */', 'enum Suit { case Hearts; }', '$heredoc = <<<EOT', 'text', 'EOT;'].join('\n'),
        expected: { '@param': 'docTag', string: 'type', Hearts: 'phpConstant', EOT: 'label' }
    },
    {
        lang: 'swift',
        code: ['struct ContentView: View {', '    @State private var count: Int = 0', '    func bump() -> Int { return count }', '}'].join('\n'),
        expected: { struct: 'keyword', ContentView: 'type', State: 'decorator', Int: 'type', '0': 'number', bump: 'functionDeclaration' }
    },
    {
        lang: 'json',
        code: '{ "name": "ruimte", "version": 1, "private": true, "empty": null }',
        expected: { name: 'property', ruimte: 'string', '1': 'number', true: 'keyword', null: 'keyword' }
    },
    {
        lang: 'yaml',
        code: ['# note', 'name: ruimte', 'enabled: true', 'count: 12', 'quoted: "text"', 'base: &shared', 'ref: *shared'].join('\n'),
        expected: { note: 'docComment', name: 'keyword', ruimte: 'foreground', true: 'foreground', '12': 'foreground', text: 'string', shared: 'anchor' }
    },
    {
        lang: 'dotenv',
        code: ['# database', 'export APP_NAME=ruimte', 'PORT=4210', 'SECRET="abc"', 'URL=${HOST}/api'].join('\n'),
        expected: {
            '# database': 'docComment',
            export: 'keyword',
            APP_NAME: 'keyword',
            ruimte: 'foreground',
            PORT: 'keyword',
            '4210': 'foreground',
            abc: 'string',
            HOST: 'variable'
        }
    },
    {
        lang: 'markdown',
        code: ['# Heading', 'Some `code` and a [link](https://ruimte.app).', '> quoted', '```ts', 'let x', '```'].join('\n'),
        expected: { Heading: 'heading', code: 'inlineCode', link: 'link', 'https://ruimte.app': 'linkDestination', quoted: 'string', ts: 'constant' }
    },
    {
        lang: 'css',
        code: '.btn > div:hover { color: #fff; margin: 4px; background: rgb(0 0 0); display: flex !important; }',
        expected: {
            btn: 'tag',
            div: 'tag',
            hover: 'tag',
            color: 'attribute',
            fff: 'color',
            '4': 'number',
            px: 'string',
            rgb: 'tag',
            flex: 'string',
            '!important': 'keyword'
        }
    },
    {
        lang: 'html',
        code: '<a href="/x">Link &amp; more</a><my-box></my-box>',
        expected: { '<': 'tagPunctuation', a: 'tag', href: 'attribute', '/x': 'string', amp: 'entity', 'my-box': 'customTag' }
    },
    {
        lang: 'vue',
        code: ['<script setup lang="ts">', 'const count = ref(0);', 'function inc(): void { count.value++; }', '</script>'].join('\n'),
        expected: { count: 'localVariable', ref: 'call', inc: 'functionDeclaration', void: 'keyword', value: 'property' }
    },
    {
        lang: 'shellscript',
        code: 'export NAME="world"; grep --count foo',
        expected: { export: 'keyword', world: 'string', grep: 'functionCall', '-count': 'constant', foo: 'variable' }
    },
    {
        lang: 'diff',
        code: ['--- a/x.ts', '+++ b/x.ts', '@@ -1 +1 @@', '-removed', '+added'].join('\n'),
        expected: { removed: 'deleted', added: 'inserted' }
    }
];

describe('the scopes our code themes cover', () => {
    const loading = createHighlighter({ themes: [...CODE_THEMES], langs: SAMPLES.map((sample) => sample.lang) });

    for (const theme of CODE_THEMES) {
        const palette = CODE_PALETTES[theme.type];
        for (const { lang, code, expected } of SAMPLES) {
            test(`${theme.name} colors ${lang}`, async () => {
                const highlighter = await loading;
                // Shiki joins neighbors of one color into a token and a grammar may split a word, so a word is looked up both ways.
                // The explanation tokenizes each line twice under a 500 ms limit, and a loaded CI machine cut the first pass short.
                const pieces = highlighter
                    .codeToTokens(code, { lang: lang as never, theme: theme.name, includeExplanation: true, tokenizeTimeLimit: 0 })
                    .tokens.flat()
                    .flatMap((token) =>
                        [token.content, ...(token.explanation ?? []).map((piece) => piece.content)].map((text) => ({
                            text: text.trim(),
                            color: token.color?.toLowerCase()
                        }))
                    );
                const drawn = Object.fromEntries(Object.keys(expected).map((text) => [text, pieces.find((piece) => piece.text === text)?.color]));
                const wanted = Object.fromEntries(Object.entries(expected).map(([text, role]) => [text, palette.colors[role]]));
                expect(drawn).toEqual(wanted);
            });
        }
    }
});

describe('a doc comment', () => {
    for (const theme of CODE_THEMES) {
        test(`${theme.name} draws its delimiters in the doc comment's color`, async () => {
            const highlighter = await createHighlighter({ themes: [theme], langs: ['php', 'typescript'] });
            for (const [lang, code] of [
                ['php', '<?php\n/**\n * Returns.\n */\nfunction a() {}\n'],
                ['typescript', '/**\n * Returns.\n */\nfunction a() {}\n']
            ] as const) {
                const tokens = highlighter.codeToTokens(code, { lang, theme: theme.name }).tokens.flat();
                const colorOf = (text: string) => tokens.find((token) => token.content.trim() === text)?.color?.toLowerCase();
                expect(colorOf('/**')).toBe(CODE_PALETTES[theme.type].colors.docComment.toLowerCase());
                expect(colorOf('*/')).toBe(CODE_PALETTES[theme.type].colors.docComment.toLowerCase());
            }
        });
    }
});
