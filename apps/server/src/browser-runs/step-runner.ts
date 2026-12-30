import type { Clock } from '@adecore/agents/coordination';
import type { BrowserLocator, BrowserStep } from '@ruimte/actions';
import { keyChord } from './key-chord.ts';
import { ScriptError, StepProblem, type PageDriver, type PageSize } from './page-driver.ts';
import { askPage, type FieldChange, type Found, type PageQuestion, type PageState } from './page-script.ts';
import { Patience, sleep } from './patience.ts';

/* How long an element may take to be there, still, enabled and uncovered. */
const ELEMENT_LIMIT_MS = 10_000;
/* Several matches may be a page that is still drawing; past this they are what it has. */
const AMBIGUOUS_MS = 1_000;
const LOAD_LIMIT_MS = 20_000;
/* A page that keeps loading, such as one with a stream open, is worked on anyway after this. */
const COMPLETE_LIMIT_MS = 8_000;
const EVAL_LIMIT_MS = 15_000;
const WAIT_DEFAULT_S = 10;
const POLL_MS = 100;
const OUTLINE_LINES = 150;
const MAX_ANSWER = 2_000;

/* What a step leaves behind besides that it is done. */
export interface StepReport {
    /* A line for the agent, such as what a script answered. */
    result(kind: string, text: string): void;
    outline(lines: string[]): void;
    shot(image: Uint8Array): Promise<void>;
}

interface StepRunnerOptions {
    driver: PageDriver;
    size: PageSize;
    clock: Clock;
    /* A request of the page waits for the person. */
    held(): boolean;
    report: StepReport;
}

export function locatorWords(locator: BrowserLocator): string {
    const nth = locator.nth === undefined ? '' : ` (nth ${locator.nth})`;
    if (locator.role !== undefined) {
        return `${locator.role}${locator.name === undefined ? '' : ` "${locator.name}"`}${nth}`;
    }
    for (const field of ['label', 'text', 'testId', 'css'] as const) {
        if (locator[field] !== undefined) {
            return `${field} "${locator[field]}"${nth}`;
        }
    }
    return 'an element';
}

function foundProblem(locator: BrowserLocator, found: Exclude<Found, { state: 'ok' }> | null): StepProblem {
    const words = locatorWords(locator);
    switch (found?.state) {
        case undefined:
            return new StepProblem('timeout', `The page did not answer while looking for ${words}`);
        case 'none':
            return new StepProblem('not-found', `Nothing matches ${words}`);
        case 'ambiguous':
            return new StepProblem('ambiguous', `${words} matches ${found.count}: ${found.list.join(', ')}. Add nth or name it closer`);
        case 'hidden':
            return new StepProblem('hidden', `${found.what} is not visible`);
        case 'disabled':
            return new StepProblem('disabled', `${found.what} is disabled`);
        case 'moving':
            return new StepProblem('moving', `${found.what} keeps moving`);
        case 'outside':
            return new StepProblem('outside', `${found.what} cannot be scrolled into view`);
        case 'unfocused':
            return new StepProblem('no-focus', `${found.what} takes no focus, so no key reaches it`);
        case 'covered':
            return new StepProblem('covered', `${found.what} is covered by ${found.by}`);
    }
}

/*
 * Runs the steps of one page on whatever browser its driver speaks to. Finding, waiting and checking
 * happen here, so a step means the same in every browser.
 */
export class StepRunner {
    private readonly driver: PageDriver;
    private readonly size: PageSize;
    private readonly clock: Clock;
    private readonly held: () => boolean;
    private readonly report: StepReport;

    constructor({ driver, size, clock, held, report }: StepRunnerOptions) {
        this.driver = driver;
        this.size = size;
        this.clock = clock;
        this.held = held;
        this.report = report;
    }

    async run(step: BrowserStep): Promise<void> {
        switch (step.do) {
            case 'click': {
                const { field, what } = await this.ready(step);
                if (field === 'file') {
                    throw new StepProblem('no-uploads', `${what} takes a file, and agent browsers upload none`);
                }
                return this.click(step, step.button ?? 'left', step.count ?? 1);
            }
            case 'fill':
                return this.fill(step, step.value);
            case 'press': {
                if (step.role !== undefined || step.label !== undefined || step.text !== undefined || step.testId !== undefined || step.css !== undefined) {
                    await this.element({ op: 'focus', locator: step }, step);
                }
                return this.press(step.key);
            }
            case 'select':
                return this.select(step, step.option);
            case 'hover': {
                const { x, y } = await this.ready(step);
                return this.driver.input({ kind: 'move', x, y });
            }
            case 'scroll':
                return this.scroll(step);
            case 'go':
                return this.go(step.url);
            case 'back': {
                const before = await this.state();
                if (before === null || !before.canGoBack) {
                    throw new StepProblem('no-history', 'The page has nothing to go back to');
                }
                return this.leave(before, 'history.back()');
            }
            case 'reload':
                return this.leave(await this.state(), 'location.reload()');
            case 'wait':
                return this.wait(step);
            case 'eval':
                return this.evaluate(step.script);
            case 'look':
                this.report.outline(await this.within(ELEMENT_LIMIT_MS, this.ask<string[]>({ op: 'look', lines: OUTLINE_LINES }), 'reading the page'));
                return;
            case 'shot':
                return this.report.shot(await this.within(ELEMENT_LIMIT_MS, this.driver.capture({ full: step.full === true }), 'taking the picture'));
            case 'close':
                // The session ends once every page is through its steps.
                return;
        }
    }

    /* Goes to an address and waits until the page there is loaded, or as far as it gets. */
    async go(url: string): Promise<void> {
        await this.within(LOAD_LIMIT_MS, this.driver.navigate(url), 'loading the page', 'load-failed');
        await this.loaded();
    }

    /* Where the page stands; null while it is between two documents. */
    async state(): Promise<PageState | null> {
        try {
            return await this.within(ELEMENT_LIMIT_MS, this.ask<PageState>({ op: 'state' }), 'reading the page');
        } catch {
            return null;
        }
    }

    /* A click or a key may have sent the page elsewhere; whatever is loading then gets the time to. */
    async settle(): Promise<PageState | null> {
        await sleep(this.clock, POLL_MS);
        await this.loaded();
        return this.state();
    }

    private async loaded(): Promise<void> {
        await this.poll(COMPLETE_LIMIT_MS, async () => ((await this.ask<PageState>({ op: 'state' })).ready === 'complete' ? true : null));
    }

    private ask<T>(question: PageQuestion): Promise<T> {
        return this.driver.evaluate<T>(askPage(question));
    }

    private within<T>(limitMs: number, work: Promise<T>, what: string, code = 'timeout'): Promise<T> {
        const patience = new Patience(this.clock, limitMs, this.held);
        return patience.within(work, () => new StepProblem(code, `${what[0]!.toUpperCase()}${what.slice(1)} took longer than ${limitMs / 1000} s`));
    }

    /*
     * Asks until there is an answer or the time is up, which is null. A page that goes elsewhere drops the
     * question it was on, and the next page gets it again. A look that outlives the time goes on behind the next step,
     * so one that does something to the page asks `over` first.
     */
    private async poll<T>(limitMs: number, look: (over: () => boolean) => Promise<T | null>): Promise<T | null> {
        const patience = new Patience(this.clock, limitMs, this.held);
        while (!patience.over) {
            try {
                const answer = await patience.within(
                    look(() => patience.over),
                    () => new StepProblem('timeout', 'The page did not answer')
                );
                if (answer !== null) {
                    return answer;
                }
            } catch (e) {
                if (e instanceof ScriptError && /valid selector|not a valid/i.test(e.message)) {
                    throw new StepProblem('bad-locator', e.message);
                }
                if (e instanceof StepProblem && e.code !== 'timeout') {
                    throw e;
                }
            }
            await patience.pause(POLL_MS);
        }
        return null;
    }

    /* The element once `question` finds it in the state it asks for, and `confirm` too when it is given. */
    private async element(
        question: PageQuestion,
        locator: BrowserLocator,
        confirm?: (found: Extract<Found, { state: 'ok' }>) => Promise<Found>
    ): Promise<Extract<Found, { state: 'ok' }>> {
        let last: Exclude<Found, { state: 'ok' }> | null = null;
        let ambiguousSince: number | null = null;
        const found = await this.poll(ELEMENT_LIMIT_MS, async (over) => {
            let answer = await this.ask<Found>(question);
            if (answer.state === 'ok' && confirm !== undefined) {
                if (over()) {
                    return null;
                }
                answer = await confirm(answer);
            }
            if (answer.state === 'ok') {
                return answer;
            }
            last = answer;
            ambiguousSince = answer.state === 'ambiguous' ? (ambiguousSince ?? this.clock.now()) : null;
            if (ambiguousSince !== null && this.clock.now() - ambiguousSince >= AMBIGUOUS_MS) {
                throw foundProblem(locator, answer);
            }
            return null;
        });
        if (found === null) {
            throw foundProblem(locator, last);
        }
        return found;
    }

    private ready(locator: BrowserLocator): Promise<Extract<Found, { state: 'ok' }>> {
        return this.element({ op: 'find', locator, ready: true }, locator);
    }

    /* Points at the element and asks again what is there, since a menu that opens under the pointer would take the click. */
    private aim(locator: BrowserLocator): Promise<{ x: number; y: number }> {
        return this.element({ op: 'find', locator, ready: true }, locator, async (found) => {
            await this.driver.input({ kind: 'move', x: found.x, y: found.y });
            const there = await this.ask<Found>({ op: 'aimed', locator, x: found.x, y: found.y });
            return there.state === 'ok' ? found : there;
        });
    }

    private async click(locator: BrowserLocator, button: 'left' | 'right' | 'middle', count: number): Promise<void> {
        const { x, y } = await this.aim(locator);
        await this.driver.input({ kind: 'click', x, y, button, count });
    }

    private async press(chord: string): Promise<void> {
        for (const input of keyChord(chord)) {
            await this.driver.input(input);
        }
    }

    private async fill(locator: BrowserLocator, value: string): Promise<void> {
        const { field, what } = await this.ready(locator);
        switch (field) {
            case 'file':
                throw new StepProblem('no-uploads', `${what} takes a file, and agent browsers upload none`);
            case 'select':
                throw new StepProblem('not-a-field', `${what} is a list; use select`);
            case 'check':
                throw new StepProblem('not-a-field', `${what} is ticked with click`);
            case 'readonly':
                throw new StepProblem('read-only', `${what} is read-only`);
            case 'other':
                throw new StepProblem('not-a-field', `${what} takes no text`);
            case 'set': {
                // A date, a color or a slider is no text to type; its picker would differ in every browser.
                const change = await this.ask<FieldChange>({ op: 'set', locator, value });
                if (change.state !== 'ok') {
                    throw new StepProblem('not-filled', `${what} does not take that value`);
                }
                return;
            }
        }
        await this.click(locator, 'left', 1);
        // A label or a script may send the focus elsewhere, and the keys would change that instead.
        await this.element({ op: 'focused', locator }, locator);
        const before = await this.ask<FieldChange>({ op: 'value', locator });
        // In an empty field Firefox selects the whole page instead.
        if (before.state !== 'ok' || before.value !== '') {
            await this.press('Control+a');
        }
        if (value === '') {
            await this.press('Backspace');
        } else {
            await this.driver.input({ kind: 'text', text: value });
        }
        await this.filled(locator, what, value, before.state === 'ok' ? before.value : '');
    }

    /* A mask, a format or a default may change what was typed, so only an empty field and the value it had before count as not filled. */
    private async filled(locator: BrowserLocator, what: string, value: string, before: string): Promise<void> {
        const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
        // `12-34` in a masked field that got `1234` again is what it held before and still what was typed.
        const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
        const holds = (held: string): boolean => squeezed(held) === squeezed(value) || (bare(value) !== '' && bare(held) === bare(value));
        let problem = '';
        await this.poll(POLL_MS * 5, async () => {
            const held = await this.ask<FieldChange>({ op: 'value', locator });
            if (held.state !== 'ok' || holds(held.value) || (held.value !== '' && held.value !== before)) {
                problem = '';
                return true;
            }
            problem =
                value === '' ? 'keeps its value after clearing' : held.value === '' ? 'is still empty after typing' : 'still holds its old value after typing';
            return null;
        });
        if (problem !== '') {
            throw new StepProblem('not-filled', `${what} ${problem}`);
        }
    }

    private async select(locator: BrowserLocator, option: string): Promise<void> {
        const { field, what } = await this.ready(locator);
        if (field !== 'select') {
            throw new StepProblem('not-a-list', `${what} is no select element; click it and then the option`);
        }
        const change = await this.ask<FieldChange>({ op: 'select', locator, option });
        if (change.state === 'no-option') {
            throw new StepProblem('no-option', `${what} has no option "${option}", only ${change.options.join(', ')}`);
        }
        if (change.state === 'refused') {
            throw new StepProblem('not-selected', `${what} does not keep "${option}"; the page puts another choice back`);
        }
        if (change.state !== 'ok') {
            throw new StepProblem('moving', `${what} went away before its option was picked`);
        }
    }

    private async scroll(step: Extract<BrowserStep, { do: 'scroll' }>): Promise<void> {
        const { to, do: _do, ...locator } = step;
        if (to === undefined) {
            await this.element({ op: 'reveal', locator }, locator);
        } else if (to === 'top' || to === 'bottom') {
            await this.ask({ op: 'edge', to });
        } else {
            const { width, height } = this.size;
            await this.driver.input({ kind: 'wheel', x: width / 2, y: height / 2, deltaY: Math.round(height * 0.8) * (to === 'down' ? 1 : -1) });
        }
        // What loads as it comes into view gets a moment to start.
        await sleep(this.clock, POLL_MS * 2);
    }

    /* Runs a script that replaces the document, and waits for the next one. */
    private async leave(before: PageState | null, script: string): Promise<void> {
        await this.within(ELEMENT_LIMIT_MS, this.driver.evaluate(`${script}, true`), 'leaving the page');
        const left = await this.poll(ELEMENT_LIMIT_MS, async () => {
            const { document, url } = await this.ask<PageState>({ op: 'state' });
            return document !== before?.document || url !== before.url ? true : null;
        });
        if (left === null) {
            throw new StepProblem('load-failed', 'The page stayed where it was');
        }
        await this.loaded();
    }

    private async wait(step: Extract<BrowserStep, { do: 'wait' }>): Promise<void> {
        const { seconds, gone, url, do: _do, ...locator } = step;
        const limitMs = (seconds ?? WAIT_DEFAULT_S) * 1000;
        if (url !== undefined) {
            const there = await this.poll(limitMs, async () => ((await this.ask<PageState>({ op: 'state' })).url.includes(url) ? true : null));
            if (there === null) {
                throw new StepProblem('timeout', `The address did not come to hold "${url}" within ${limitMs / 1000} s`);
            }
            return;
        }
        if (Object.values(locator).every((field) => field === undefined)) {
            return sleep(this.clock, limitMs);
        }
        const met = await this.poll(limitMs, async () => ((await this.ask<boolean>({ op: 'any', locator })) === (gone !== true) ? true : null));
        if (met === null) {
            throw new StepProblem('timeout', `${locatorWords(locator)} ${gone === true ? 'was still there' : 'did not appear'} after ${limitMs / 1000} s`);
        }
    }

    private async evaluate(script: string): Promise<void> {
        let value: unknown;
        try {
            value = await this.within(EVAL_LIMIT_MS, this.driver.evaluate(script), 'the script');
        } catch (e) {
            if (e instanceof StepProblem) {
                throw e;
            }
            throw new StepProblem('script-failed', e instanceof Error ? e.message : String(e));
        }
        const text = value === undefined ? 'undefined' : (JSON.stringify(value) ?? 'undefined');
        this.report.result('eval', text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)} (cut from ${text.length} characters)` : text);
    }
}
