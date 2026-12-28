import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { shortcut } from '@adecore/ui';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { rebind, removeOverride } from '@/surface/shortcut-overrides';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { setDictationEngine, useDictation } from './controller';
import { DictationError, type DictationHandlers } from './engine';

const SHELL: ProjectView = { kind: 'terminal', id: 'shell', name: 'Shell', node: {} };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let calls: string[];
let recognizer: DictationHandlers;
let restoreEngine: () => void;

function microphone(label: 'Start dictation' | 'Stop dictation'): HTMLButtonElement | null {
    return page.host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

function draft(): HTMLTextAreaElement | null {
    return page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Dictated text to paste"]');
}

async function finish(text: string): Promise<void> {
    await act(async () => {
        recognizer.onChunk({ text, final: true });
        recognizer.onEnd();
    });
}

async function dictate(text: string): Promise<void> {
    await clickOn(microphone('Start dictation'));
    await act(async () => recognizer.onReady?.());
    await clickOn(microphone('Stop dictation'));
    await finish(text);
}

beforeEach(async () => {
    calls = [];
    restoreEngine = setDictationEngine({
        start: (_options, handlers) => {
            calls.push('start');
            recognizer = handlers;

            return { stop: () => calls.push('stop'), cancel: () => calls.push('cancel') };
        }
    });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [SHELL] }, { activeViewId: SHELL.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useDictation.setState({ speech: { enabled: true, phase: 'ready', error: null } }));
    await until(() => microphone('Start dictation')?.disabled === false);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    restoreEngine();
    useDictation.setState({ speech: null, targetId: null, phase: 'idle', text: '', error: null, bands: [] });
});

describe('dictating into a terminal', () => {
    test('a second dictation adds its words to the draft a person corrected', async () => {
        await dictate('git comit');
        await until(() => draft() !== null);
        await typeInto(draft()!, 'git commit');

        await dictate('and push');

        expect(draft()!.value).toBe('git commit and push');
        expect(machine.requests('session.write')).toEqual([]);
    });

    test('goes on through a short drop of the connection', async () => {
        await clickOn(microphone('Start dictation'));
        await act(async () => recognizer.onReady?.());
        await act(async () => machine.blink());
        await act(async () => machine.reopen());

        await clickOn(microphone('Stop dictation'));
        await finish('ls');

        expect(calls).toEqual(['start', 'stop']);
        expect(draft()!.value).toBe('ls');
    });

    test('does not start while the connection is down', async () => {
        await act(async () => machine.blink());

        expect(microphone('Start dictation')!.disabled).toBe(true);
    });

    test('Escape discards a recording and stops there, and after a failure clears it and still reaches the terminal', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        const field = page.host.querySelector('textarea')!;
        const heard: string[] = [];
        // On the way to the terminal, which lets nothing it takes out again.
        page.host.addEventListener('keydown', (event) => heard.push(event.key), { capture: true });

        await clickOn(microphone('Start dictation'));
        await act(async () => recognizer.onReady?.());
        await pressKey(field, 'Escape');
        expect(calls).toEqual(['start', 'cancel']);
        expect(heard).toEqual([]);

        await clickOn(microphone('Start dictation'));
        await act(async () => recognizer.onError(new DictationError('recognition')));
        expect(useDictation.getState().phase).toBe('error');
        await pressKey(field, 'Escape');
        expect(useDictation.getState()).toMatchObject({ phase: 'idle', targetId: null });
        expect(heard).toEqual(['Escape']);

        warn.mockRestore();
    });
});

describe('the dictation key a person chose', () => {
    let at: number;

    async function key(type: 'keydown' | 'keyup', name: string, code: string, modifiers: KeyboardEventInit = {}): Promise<void> {
        const event = new KeyboardEvent(type, { key: name, code, bubbles: true, cancelable: true, ...modifiers });
        Object.defineProperty(event, 'timeStamp', { value: at });
        await act(async () => {
            page.host.querySelector('textarea')!.dispatchEvent(event);
        });
    }

    beforeEach(async () => {
        at = 1_000;
        await act(async () => rebind('dictation', shortcut('Alt+M')));
        page.host.querySelector('textarea')!.focus();
        await key('keydown', 'm', 'KeyM', { altKey: true });
        await act(async () => recognizer.onReady?.());
    });

    afterEach(async () => {
        await act(async () => removeOverride('dictation'));
    });

    test.each([
        ['the letter', 'm', 'KeyM'],
        ['its modifier', 'Alt', 'AltLeft']
    ])('held past a tap, stops when %s is released', async (_what, name, code) => {
        at += 2_000;
        await key('keyup', name, code);

        expect(calls).toEqual(['start', 'stop']);
    });

    test('tapped, keeps listening through the keys a person types after it', async () => {
        at += 100;
        await key('keyup', 'm', 'KeyM', { altKey: true });
        await key('keyup', 'Alt', 'AltLeft');
        at += 5_000;
        await key('keyup', 'Shift', 'ShiftLeft');

        expect(calls).toEqual(['start']);
    });
});
