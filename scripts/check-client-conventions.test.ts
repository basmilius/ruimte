import { describe, expect, test } from 'bun:test';
import { clientProblems, conventionProblems, topLevelArrows } from './check-client-conventions.ts';

function namesIn(text: string): string[] {
    return topLevelArrows('example.ts', text).map((arrow) => arrow.name);
}

describe('topLevelArrows', () => {
    test('finds a top-level const bound to an arrow or function expression, exported or not', () => {
        const text = [
            'const clamp = (value: number) => value;',
            'export const at = (line: number) => ({ line });',
            'const handler = function () {};',
            'const wrapped = (async () => undefined);'
        ].join('\n');

        expect(topLevelArrows('example.ts', text)).toEqual([
            { line: 1, name: 'clamp' },
            { line: 2, name: 'at' },
            { line: 3, name: 'handler' },
            { line: 4, name: 'wrapped' }
        ]);
    });

    test('lets a function a factory or wrapper returns stay a const', () => {
        expect(namesIn('const Panel = lazyNamed(() => import("./Panel"), "Panel"); const debounced = debounce(() => undefined, 50);')).toEqual([]);
    });

    test('leaves an arrow inside a function, a let, a function declaration, a destructured binding and a value that is no function alone', () => {
        expect(namesIn('function outer() { const inner = () => 1; return inner; } let slot = () => 1; function named() {}')).toEqual([]);
        expect(namesIn('const { a } = { a: () => 1 }; const LIMIT = 3; const table = { run: () => 1 };')).toEqual([]);
    });
});

describe('conventionProblems', () => {
    test('refuses a component that reaches sessions through the module-level client', () => {
        const text = "import { sessionClient } from '@/workspace/connections';";

        expect(conventionProblems('apps/client/src/Panel.tsx', text)).toEqual([
            "apps/client/src/Panel.tsx: reach sessions and chats through the component's machine"
        ]);
        expect(conventionProblems('apps/client/src/panel.ts', text)).toEqual([]);
    });
});

describe('clientProblems', () => {
    const problemsIn = (path: string, text: string): string[] => clientProblems([{ path, text }]);

    test.each([
        [
            "window.addEventListener('keydown', () => {});",
            'apps/client/src/shell/app-shortcuts.ts',
            'a key is heard on the window only where a shortcut may be bound'
        ],
        ["const stroke = '#ff00aa';", 'apps/client/src/code-themes.ts', 'a color is a token of the theme, never a raw value in a component'],
        ['new Intl.DateTimeFormat();', 'apps/client/src/voice/controller.ts', 'only format/ builds a formatter out of Intl']
    ])('refuses %p in a component and leaves it alone in %s', (text, exempt, rule) => {
        expect(problemsIn('apps/client/src/Panel.tsx', text)[0]).toEndWith(rule);
        expect(problemsIn(exempt, text)).toEqual([]);
    });

    test('refuses a title, a bracketed type size and a fractional pixel', () => {
        const text = '<button title="Run" className="text-[13px] w-[1.5px]" />';

        expect(problemsIn('apps/client/src/Panel.tsx', text)).toHaveLength(3);
    });

    test('leaves the rules of ADE CORE that the client does not state alone', () => {
        expect(problemsIn('apps/client/src/Panel.tsx', '<span className="uppercase focus-visible:ring-2"><Icon size={18} /></span>')).toEqual([]);
    });

    test('adds the arrow rule of the client, with its line', () => {
        expect(problemsIn('apps/client/src/panel.ts', '\nconst clamp = () => 1;\n')).toEqual([
            'apps/client/src/panel.ts:2: declare clamp as a function, not a const bound to an arrow'
        ]);
    });
});
