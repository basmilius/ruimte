import { describe, expect, test } from 'bun:test';
import client from '../../../client/package.json' with { type: 'json' };
import { CLIENT_REACT_MAJOR, scaffoldFiles, scaffoldProblem, type ScaffoldAnswers } from './scaffold.ts';

const answers: ScaffoldAnswers = { name: 'Builds', id: 'acme.builds', description: '', parts: 'both', surface: 'panel', git: false };

describe('a new extension', () => {
    test('starts on the major of React the client draws extensions with', () => {
        expect(client.dependencies.react).toStartWith(`^${CLIENT_REACT_MAJOR}.`);
    });

    test('writes any name into code that still parses and says it as it is', () => {
        const name = 'A < B {builds} \\ \'quoted\' "too"\nnext line';
        const transpiler = new Bun.Transpiler({ loader: 'tsx' });

        for (const parts of ['both', 'client'] as const) {
            for (const [path, code] of Object.entries(scaffoldFiles({ ...answers, name, parts }))) {
                if (/\.tsx?$/.test(path)) {
                    expect(() => transpiler.transformSync(code)).not.toThrow();
                }
            }
        }

        const greeting = /return ('.*');/.exec(scaffoldFiles({ ...answers, name, parts: 'server', surface: 'none' })['server/index.ts'] ?? '')?.[1] ?? '';
        const shared = /NAME = ('.*');/.exec(scaffoldFiles({ ...answers, name })['shared/name.ts'] ?? '')?.[1] ?? '';
        const title = /title: ('.*'), icon/.exec(scaffoldFiles({ ...answers, name })['client/index.ts'] ?? '')?.[1] ?? '';

        expect(new Function(`return ${greeting};`)()).toBe(`Hello from ${name}`);
        expect(new Function(`return ${title};`)()).toBe(name);
        expect(new Function(`return ${shared};`)()).toBe(name);
    });

    test('refuses answers that would make no extension, before a file is written', () => {
        expect(scaffoldProblem(answers)).toBeNull();
        expect(scaffoldProblem({ ...answers, id: 'acme' })).toContain('id');
        expect(scaffoldProblem({ ...answers, parts: 'all' as ScaffoldAnswers['parts'] })).toContain('--parts');
        expect(scaffoldProblem({ ...answers, parts: 'client', surface: 'none' })).toContain('--surface');
        expect(scaffoldProblem({ ...answers, parts: 'server', surface: 'none' })).toBeNull();
        expect(scaffoldProblem({ ...answers, surface: 'window' as ScaffoldAnswers['surface'] })).toContain('--surface');
    });
});
