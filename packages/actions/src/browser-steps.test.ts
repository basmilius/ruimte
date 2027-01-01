import { describe, expect, test } from 'bun:test';
import { BROWSER_STEP_FIELDS, readBrowserSteps } from './catalog/browser-steps.ts';

describe('the steps an agent writes', () => {
    test('every step has its fields in the guide, and an example of each reads', () => {
        const examples = {
            click: { css: 'a', button: 'right', count: 2 },
            fill: { label: 'Email', value: '' },
            press: { key: 'Control+A', testId: 'editor' },
            select: { label: 'Size', option: 'M' },
            hover: { role: 'link', name: 'Shop', nth: 2 },
            scroll: { to: 'bottom' },
            go: { url: 'http://localhost' },
            back: {},
            reload: {},
            wait: { text: 'Ready', gone: true, seconds: 3 },
            eval: { script: '1' },
            look: {},
            shot: { full: true },
            close: {}
        };
        expect(Object.keys(examples)).toEqual(Object.keys(BROWSER_STEP_FIELDS));
        const steps = Object.entries(examples).map(([kind, fields]) => ({ do: kind, ...fields }));
        expect(readBrowserSteps(steps)).toEqual({ steps } as ReturnType<typeof readBrowserSteps>);
    });

    test.each([
        [{}, 'step 1 needs do, the name of a step'],
        [{ do: 'tap', css: 'a' }, 'step 1 needs do, the name of a step'],
        [{ do: 'click', css: 'a', value: 'x' }, 'step 1, click: takes no value'],
        [{ do: 'click', name: 'Save' }, 'step 1, click: needs one of role, label, text, testId, css'],
        [{ do: 'click', css: 'a', nth: 0 }, 'step 1, click: nth'],
        [{ do: 'scroll', css: 'a', to: 'up' }, 'needs a target or to, and not both'],
        [{ do: 'wait', url: '/x', gone: true }, 'gone goes with a target']
    ])('%j is refused with what is wrong and what the step takes', (step, problem) => {
        const read = readBrowserSteps([step]);
        expect(read).toMatchObject({ problem: expect.stringContaining(problem), accepts: expect.any(String) });
    });

    test('nothing goes after a close', () => {
        expect(readBrowserSteps([{ do: 'close' }, { do: 'look' }])).toMatchObject({ problem: expect.stringContaining('step 1, close') });
    });
});
