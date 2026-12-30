import { beforeEach, describe, expect, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import type { BrowserStep } from '@ruimte/actions';
import { settle } from '../testing/settle.ts';
import { FakeBrowser, FakeBrowsers, FakePage, type FakeAnswer } from './fake-browser-test-helpers.ts';
import { ScriptError, StepProblem } from './page-driver.ts';
import { StepRunner } from './step-runner.ts';

const BUTTON = { role: 'button', name: 'Save' } as const;

let clock: ManualClock;
let site: FakeBrowsers;
let page: FakePage;
let held: boolean;
let results: string[];
let runner: StepRunner;

beforeEach(() => {
    clock = new ManualClock();
    site = new FakeBrowsers();
    held = false;
    results = [];
    const nothing = (): void => undefined;
    const size = { width: 800, height: 600 };
    page = new FakePage(
        size,
        { console: nothing, dialog: nothing, moved: nothing, blocked: nothing, gone: nothing },
        new FakeBrowser('chrome', { network: { request: async () => null } } as never, site)
    );
    runner = new StepRunner({
        driver: page,
        size,
        clock,
        held: () => held,
        report: { result: (_kind, text) => results.push(text), outline: nothing, shot: async () => undefined }
    });
});

function answer(op: string, said: (count: number) => unknown): FakeAnswer {
    let count = 0;
    return (question) => (question.op === op ? said(count++) : undefined);
}

/* What the step ended with, and how long it took. */
async function outcome(step: BrowserStep): Promise<{ code: string; message: string; ms: number }> {
    const before = clock.now();
    let ended: { code: string; message: string } | null = null;
    runner.run(step).then(
        () => {
            ended = { code: 'ok', message: '' };
        },
        (error: StepProblem) => {
            ended = { code: error.code, message: error.message };
        }
    );
    for (let i = 0; i < 2000 && ended === null; i++) {
        await settle();
        if (ended === null) {
            clock.advance(100);
        }
    }
    return { ...ended!, ms: clock.now() - before };
}

describe('finding an element', () => {
    test('waits until it is there', async () => {
        site.answer = answer('find', (count) => (count < 5 ? { state: 'none' } : undefined));
        expect(await outcome({ do: 'click', ...BUTTON })).toMatchObject({ code: 'ok' });
        expect(page.inputs.map((input) => input.kind)).toEqual(['move', 'click']);
    });

    test.each([
        [{ state: 'none' }, 'not-found', 'Nothing matches button "Save"'],
        [{ state: 'hidden', what: 'button "Save"' }, 'hidden', 'is not visible'],
        [{ state: 'disabled', what: 'button "Save"' }, 'disabled', 'is disabled'],
        [{ state: 'moving', what: 'button "Save"' }, 'moving', 'keeps moving'],
        [{ state: 'outside', what: 'button "Save"' }, 'outside', 'cannot be scrolled into view'],
        [{ state: 'covered', what: 'button "Save"', by: 'dialog' }, 'covered', 'is covered by dialog']
    ])('%j ends in %s after ten seconds', async (found, code, message) => {
        site.answer = answer('find', () => found);
        const ended = await outcome({ do: 'click', ...BUTTON });
        expect(ended).toMatchObject({ code, message: expect.stringContaining(message) });
        expect(ended.ms).toBeWithin(10_000, 11_000);
        expect(page.inputs).toEqual([]);
    });

    test('several matches fail after a second, with what they are', async () => {
        site.answer = answer('find', () => ({ state: 'ambiguous', count: 2, list: ['button "Save"', 'button "Save"'] }));
        const ended = await outcome({ do: 'click', ...BUTTON });
        expect(ended).toMatchObject({ code: 'ambiguous', message: expect.stringContaining('matches 2') });
        expect(ended.ms).toBeLessThan(2_000);
    });

    test('a selector that is none fails at once', async () => {
        site.answer = answer('find', () => {
            throw new ScriptError("'[[' is not a valid selector.");
        });
        expect(await outcome({ do: 'click', css: '[[' })).toMatchObject({ code: 'bad-locator', ms: 0 });
    });

    test('the time stands still while a request waits for the person', async () => {
        held = true;
        site.answer = answer('find', (count) => {
            held = count < 300;
            return count < 310 ? { state: 'none' } : undefined;
        });
        const ended = await outcome({ do: 'click', ...BUTTON });
        expect(ended.code).toBe('ok');
        expect(ended.ms).toBeGreaterThan(30_000);
    });
});

describe('steps', () => {
    test('a click presses only once nothing opened between the pointer and what it is for', async () => {
        site.answer = answer('aimed', (count) => (count < 3 ? { state: 'covered', what: 'button "Save"', by: 'menu' } : undefined));
        expect((await outcome({ do: 'click', ...BUTTON })).code).toBe('ok');
        expect(page.inputs.map((input) => input.kind)).toEqual(['move', 'move', 'move', 'move', 'click']);
    });

    test('a click under a menu that stays open fails and presses nothing', async () => {
        site.answer = answer('aimed', () => ({ state: 'covered', what: 'button "Save"', by: 'menu' }));
        expect(await outcome({ do: 'click', ...BUTTON })).toMatchObject({ code: 'covered', message: 'button "Save" is covered by menu' });
        expect(page.inputs.every((input) => input.kind === 'move')).toBe(true);
    });

    test('a click that ran out of time leaves the pointer to the step after it', async () => {
        const late = Promise.withResolvers<unknown>();
        site.answer = answer('find', (count) => (count === 0 ? undefined : late.promise));
        expect((await outcome({ do: 'click', ...BUTTON })).code).toBe('timeout');
        late.resolve({ state: 'ok', what: 'button "Save"', x: 10, y: 10, field: 'other' });
        await settle();
        expect(page.inputs).toEqual([]);
    });

    test('a fill selects nothing in an empty field, since a browser may take the whole page then', async () => {
        expect((await outcome({ do: 'fill', label: 'Email', value: 'a@b.co' })).code).toBe('ok');
        expect(page.inputs.filter(({ kind }) => kind === 'key')).toEqual([]);
    });

    test('a fill replaces what a field holds', async () => {
        site.answer = answer('value', (count) => ({ state: 'ok', value: count === 0 ? 'Ada' : 'a@b.co' }));
        expect((await outcome({ do: 'fill', label: 'Email', value: 'a@b.co' })).code).toBe('ok');
        expect(page.inputs.slice(-5)).toMatchObject([
            { kind: 'key', phase: 'down', key: 'Control' },
            { kind: 'key', phase: 'down', key: 'a', modifiers: 2 },
            { kind: 'key', phase: 'up', key: 'a', modifiers: 2 },
            { kind: 'key', phase: 'up', key: 'Control' },
            { kind: 'text', text: 'a@b.co' }
        ]);
    });

    test.each([
        ['file', 'no-uploads'],
        ['select', 'not-a-field'],
        ['check', 'not-a-field'],
        ['other', 'not-a-field'],
        ['readonly', 'read-only']
    ])('a fill on a field of kind %s is refused as %s', async (field, code) => {
        site.answer = answer('find', () => ({ state: 'ok', what: 'it', x: 1, y: 1, field }));
        expect((await outcome({ do: 'fill', label: 'It', value: 'x' })).code).toBe(code);
        expect(page.inputs).toEqual([]);
    });

    test('a fill that clears a field fails when the field keeps what it held', async () => {
        site.answer = answer('value', () => ({ state: 'ok', value: 'Ada' }));
        expect(await outcome({ do: 'fill', label: 'Name', value: '' })).toMatchObject({ code: 'not-filled', message: expect.stringContaining('keeps') });
        site.answer = answer('value', (count) => ({ state: 'ok', value: count === 0 ? 'Ada' : '' }));
        expect((await outcome({ do: 'fill', label: 'Name', value: '' })).code).toBe('ok');
    });

    test('a fill types nothing when its click did not bring the focus to the field', async () => {
        site.answer = answer('focused', () => ({ state: 'unfocused', what: 'textbox "Name"' }));
        expect(await outcome({ do: 'fill', label: 'Name', value: 'Ada' })).toMatchObject({
            code: 'no-focus',
            message: expect.stringContaining('textbox "Name"')
        });
        expect(page.inputs.map((input) => input.kind)).toEqual(['move', 'click']);
    });

    test.each([
        ['the old value', 'Grace', 'Grace', 'Ada', 'not-filled'],
        ['nothing', 'Grace', '', 'Ada', 'not-filled'],
        ['the value it already had', 'Ada', 'Ada', 'Ada', 'ok'],
        ['the value in the format of the field', '55-55', '12-34', '1234', 'ok'],
        ['the same value in its format as before', '12-34', '12-34', '1234', 'ok'],
        ['a longer value it already had', '12-34', '12-34', '12', 'not-filled']
    ])('a fill after which a field holds %s', async (_what, before, after, value, code) => {
        site.answer = answer('value', (count) => ({ state: 'ok', value: count === 0 ? before : after }));
        expect((await outcome({ do: 'fill', label: 'Name', value })).code).toBe(code);
    });

    test('a select fails when the page puts its choice back', async () => {
        site.answer = (question) =>
            question.op === 'find'
                ? { state: 'ok', what: 'list "Size"', x: 1, y: 1, field: 'select' }
                : question.op === 'select'
                  ? { state: 'refused', options: [] }
                  : undefined;
        expect(await outcome({ do: 'select', label: 'Size', option: 'XL' })).toMatchObject({ code: 'not-selected', message: expect.stringContaining('"XL"') });
    });

    test('a key goes nowhere when what it is for takes no focus', async () => {
        site.answer = answer('focus', () => ({ state: 'unfocused', what: 'heading "Sign in"' }));
        expect(await outcome({ do: 'press', key: 'Enter', text: 'Sign in' })).toMatchObject({ code: 'no-focus', message: expect.stringContaining('heading') });
        expect(page.inputs).toEqual([]);
    });

    test('a select names the options there are', async () => {
        site.answer = (question) =>
            question.op === 'find'
                ? { state: 'ok', what: 'list "Size"', x: 1, y: 1, field: 'select' }
                : question.op === 'select'
                  ? { state: 'no-option', options: ['S', 'M'] }
                  : undefined;
        expect(await outcome({ do: 'select', label: 'Size', option: 'XL' })).toMatchObject({
            code: 'no-option',
            message: expect.stringContaining('only S, M')
        });
    });

    test('a wait that is not met says what it waited for', async () => {
        site.answer = answer('any', () => true);
        const ended = await outcome({ do: 'wait', text: 'Loading', gone: true, seconds: 2 });
        expect(ended).toMatchObject({ code: 'timeout', message: 'text "Loading" was still there after 2 s' });
        expect(ended.ms).toBeWithin(2_000, 2_500);
    });

    test('a wait for an address and a wait for time', async () => {
        page.url = 'http://localhost/done?x=1';
        expect((await outcome({ do: 'wait', url: '/done' })).code).toBe('ok');
        expect((await outcome({ do: 'wait', url: '/nope', seconds: 1 })).code).toBe('timeout');
        expect((await outcome({ do: 'wait', seconds: 3 })).ms).toBe(3_000);
    });

    test('a script that throws fails with its own words, and a long answer is cut', async () => {
        site.script = () => {
            throw new ScriptError('x is not defined');
        };
        expect(await outcome({ do: 'eval', script: 'x' })).toMatchObject({ code: 'script-failed', message: 'x is not defined' });
        site.script = () => 'a'.repeat(5_000);
        await outcome({ do: 'eval', script: 'y' });
        expect(results[0]).toEndWith('(cut from 5002 characters)');
    });

    test('a page with nowhere to go back to says so', async () => {
        expect((await outcome({ do: 'back' })).code).toBe('no-history');
    });
});
