import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { LanguageServerStatus } from '@ruimte/contracts';
import { useToasts } from '@/state/toasts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { LogDialog } from './ServerParts';
import { LanguageStatusTracker } from './status';

const STATUS: LanguageServerStatus = { server: 'typescript', state: 'ready', version: '5.0.0', documents: 1 };

let machine: FakeMachine;
let tracker: LanguageStatusTracker;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('language.status', () => ({ servers: [STATUS] }));
    machine.answer('language.log', () => ({ lines: [{ at: 1, stream: 'server' as const, text: 'starting', level: 'info', source: 'log' }] }));
    machine.answer('language.trace', ({ value }) => ({ status: { ...STATUS, trace: value } }));
    tracker = new LanguageStatusTracker(machine, 'project-atlas');
    await tracker.refresh();
    page = mount();
    await page.render(<LogDialog server="typescript" tracker={tracker} onClose={() => undefined} />);
});

afterEach(async () => {
    tracker.dispose();
    await page.unmount();
});

describe('the log of a language server', () => {
    test('prints a line with its level, and reads the log again on Refresh', async () => {
        await until(() => document.body.textContent?.includes('[info] starting') === true);

        const reads = machine.requests('language.log').length;
        await clickOn(document.querySelector('button[aria-label="Refresh"]'));
        await until(() => machine.requests('language.log').length > reads);
    });

    test('says a log that could not be read, and does not call it empty', async () => {
        await until(() => document.body.textContent?.includes('[info] starting') === true);
        machine.answer('language.log', () => {
            throw new Error('The project is closed.');
        });

        await clickOn(document.querySelector('button[aria-label="Refresh"]'));
        await until(() => useToasts.getState().toasts.some((toast) => toast.title === 'Could not reach the language server: The project is closed.'));

        expect(document.body.textContent).not.toContain('Nothing logged yet');
    });

    test('switches the trace of the server from the header', async () => {
        await until(() => document.querySelector('button[aria-label="Trace"]') !== null);
        await clickOn(document.querySelector('button[aria-label="Trace"]'));
        await until(() => menuItem('Verbose', 'option') !== null);
        await clickOn(menuItem('Verbose', 'option'));

        expect(machine.requests('language.trace')).toEqual([{ projectId: 'project-atlas', server: 'typescript', value: 'verbose' }]);
    });
});
