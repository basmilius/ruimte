import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { ExtensionManifest } from '@ruimte/contracts';
import { act, type ComponentType, type ReactElement } from 'react';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import { forgetExtension, registerExtension } from '@/extensions/host/runtime';
import { useInstalledExtensions } from '@/extensions/installed';
import { SchemaSettings } from '@/extensions/SchemaSettings';
import { useContributions } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { installDesktop, removeDesktop } from '../../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';
import { machineBridge } from '../../../testing/machine-bridge';

// The quiet machine of mode `none`, beside the machine in front.
const quiet = new FakeMachine();

// A copy, since a mock changes a module's exports in place, and the files after this one get the real ones back.
const hostTransport = { ...(await import('@/transport/host-transport')) };

let disconnect: (() => void) | null = null;

beforeAll(async () => {
    await mock.module('@/transport/host-transport', () => ({ ...hostTransport, hostLink: async () => quiet, peekHostLink: () => quiet }));
});

afterAll(async () => {
    await mock.module('@/transport/host-transport', () => hostTransport);
});

afterEach(() => {
    disconnect?.();
    disconnect = null;
    forgetExtension('acme.probe');
    useInstalledExtensions.setState({ onHost: undefined });
    removeDesktop();
});

const manifest: ExtensionManifest = { id: 'acme.probe', name: 'Probe', version: '0.1.0', api: '1.0', permissions: {} };

/* The desktop app in machine mode `none`, whose quiet machine did not say yet what it holds. */
function appWithQuietMachine(): void {
    installDesktop({
        machine: machineBridge('none'),
        host: { connection: () => Promise.resolve(null), start: () => Promise.reject(new Error('not in this test')) }
    });
}

function loaded(): ReturnType<typeof clientApiFor> {
    const extension: LoadedExtension = { manifest, base: '/', disposers: [] };

    registerExtension(extension);

    return clientApiFor(extension);
}

describe('what server/ says', () => {
    test('is heard on the quiet machine that runs it, where its calls go, and not on the machine in front', async () => {
        const inFront = new FakeMachine();
        const api = loaded();
        const heard: string[] = [];

        disconnect = connectFakeMachine(inFront);
        useInstalledExtensions.setState({ onHost: ['acme.probe'] });

        const stop = api.serverEvents<{ counted: { count: number } }>().on('counted', ({ count }) => void heard.push(`counted ${count}`));

        // The link to the quiet machine comes after a turn of the event loop, and what it says before then is lost.
        await until(() => {
            if (heard.length === 0) {
                quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 1 } });
            }

            return heard.length > 0;
        });
        inFront.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 2 } });
        stop();
        quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 3 } });

        expect(heard).toEqual(['counted 1']);
    });

    test('is heard on the quiet machine from the moment that says it holds the extension', async () => {
        const inFront = new FakeMachine();
        const api = loaded();
        const heard: string[] = [];

        disconnect = connectFakeMachine(inFront);
        api.onServerEvent<{ count: number }>('counted', ({ count }) => void heard.push(`counted ${count}`));
        api.storage.machine.watch('count', () => void heard.push('stored'));
        useInstalledExtensions.setState({ onHost: ['acme.probe'] });

        await until(() => {
            quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 1 } });

            return heard.length > 0;
        });
        heard.length = 0;
        inFront.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 2 } });
        inFront.emit('extension.storageChanged', { id: 'acme.probe', key: 'count', value: 2 });
        quiet.emit('extension.storageChanged', { id: 'acme.probe', key: 'count', value: 3 });

        expect(heard).toEqual(['stored']);
    });
});

/* A component as a panel of the extension draws it, where the hooks work. */
function panelOf(api: ReturnType<typeof clientApiFor>, component: () => ReactElement): ComponentType {
    api.definePanel({ id: 'probe', title: 'Probe', component: async () => ({ default: component }) });

    return useContributions.getState().panels.find((panel) => panel.kind === 'extension:acme.probe/probe')!.component as ComponentType;
}

/* A machine that keeps what it is told to and tells of it, as a daemon does. */
function keeping(machine: FakeMachine): Map<string, unknown> {
    const kept = new Map<string, unknown>();

    machine.answer('extension.storageGet', ({ key }) => ({ value: kept.get(key) }));
    machine.answer('extension.storageKeys', () => ({ keys: [...kept.keys()] }));
    machine.answer('extension.storageSet', ({ id, key, value }) => {
        if (value === undefined) {
            kept.delete(key);
        } else {
            kept.set(key, value);
        }

        machine.emit('extension.storageChanged', { id, key, ...(value === undefined ? {} : { value }) });

        return {};
    });

    return kept;
}

describe('what server/ reads as its own machine', () => {
    let page: Mounted;

    beforeEach(() => {
        page = mount();
    });

    afterEach(async () => {
        await page.unmount();
        useProject.setState({ current: null });
    });

    test('is written and read on the quiet machine that runs it, and what belongs to a project on the machine that has it', async () => {
        const inFront = new FakeMachine();
        const onQuiet = keeping(quiet);
        const onFront = keeping(inFront);
        const api = loaded();

        disconnect = connectFakeMachine(inFront);
        useInstalledExtensions.setState({ onHost: ['acme.probe'] });
        useProject.setState({ current: { projectId: 'project-a', rev: 1, name: 'A', folder: '/work/a' } as never });

        expect(await api.storage.machine.set('count', 1)).toEqual({ ok: true, value: undefined });
        expect(await api.storage.project.set('count', 2)).toEqual({ ok: true, value: undefined });
        expect(await api.storage.machine.get<number>('count')).toEqual({ ok: true, value: 1 });
        expect(await api.storage.machine.keys()).toEqual({ ok: true, value: ['count'] });
        expect([...onQuiet]).toEqual([['count', 1]]);
        expect([...onFront.values()]).toEqual([2]);

        const Counts = panelOf(api, () => {
            const [machine, setMachine] = api.useStorage('count', 0, 'machine');
            const [project, setProject] = api.useStorage('count', 0, 'project');

            return (
                <button
                    type="button"
                    onClick={() => {
                        setMachine((last) => last + 10);
                        setProject((last) => last + 10);
                    }}
                >{`${machine} ${project}`}</button>
            );
        });
        const text = () => page.host.textContent;

        await page.render(<Counts />);
        await until(() => text() === '1 2');
        await clickOn(page.host.querySelector('button'));
        await until(() => text() === '11 12');

        expect([...onQuiet]).toEqual([['count', 11]]);
        expect([...onFront.values()]).toEqual([12]);
        // The panel still shows it, so it draws again.
        await act(async () => expect(await api.storage.machine.delete('count')).toEqual({ ok: true, value: undefined }));
        expect(onQuiet.size).toBe(0);
        expect(onFront.size).toBe(1);
    });

    test('is not there yet until the quiet machine said what it holds, and a write meanwhile lands there', async () => {
        const inFront = new FakeMachine();
        const onQuiet = keeping(quiet);
        const onFront = keeping(inFront);
        const api = loaded();
        const listed = Promise.withResolvers<void>();

        appWithQuietMachine();
        quiet.answer('extension.list', async () => {
            await listed.promise;

            return { extensions: [{ manifest, enabled: true }] } as never;
        });
        onQuiet.set('count', 5);
        onFront.set('count', 100);
        disconnect = connectFakeMachine(inFront);
        api.defineExtensionSettings({ fields: [{ key: 'loud', type: 'boolean', label: 'Loud', default: false, scope: 'machine' }] });

        const Counts = panelOf(api, () => {
            const [count, setCount] = api.useStorage('count', 0, 'machine');
            const [name, setName] = api.useStorage('name', 'none', 'machine');

            return (
                <button
                    type="button"
                    onClick={() => {
                        setCount((last) => last + 1);
                        setName('new');
                    }}
                >{`${count} ${name} ${String(api.useSetting<boolean>('loud'))}`}</button>
            );
        });
        const text = () => page.host.querySelector('button:not([role])')?.textContent;

        await page.render(
            <>
                <Counts />
                <SchemaSettings id="acme.probe" />
            </>
        );
        await until(() => text() === '0 none false');
        await clickOn(page.host.querySelector('button:not([role])'));
        await clickOn(page.host.querySelector('[role="switch"]'));
        expect(text()).toBe('0 new true');

        await act(async () => listed.resolve());
        await until(() => text() === '6 new true');
        await act(async () => useInstalledExtensions.setState({ onHost: ['acme.probe'] }));
        await until(() => text() === '6 new true');

        expect(Object.fromEntries(onQuiet)).toMatchObject({ count: 6, name: 'new' });
        expect(onQuiet.size).toBe(3);
        expect([...onFront]).toEqual([['count', 100]]);
    });

    test('keeps the order of its writes when the quiet machine is found between two of them', async () => {
        const onQuiet = keeping(quiet);
        const api = loaded();
        const listed = Promise.withResolvers<void>();
        let pressed = 0;

        appWithQuietMachine();
        quiet.answer('extension.list', async () => {
            await listed.promise;

            return { extensions: [{ manifest, enabled: true }] } as never;
        });
        disconnect = connectFakeMachine(new FakeMachine());

        const Draft = panelOf(api, () => {
            const [draft, setDraft] = api.useStorage('draft', 'none', 'machine');

            return (
                <button
                    type="button"
                    onClick={() => {
                        pressed += 1;
                        setDraft(`draft ${pressed}`);
                    }}
                >
                    {draft}
                </button>
            );
        });
        const press = () => clickOn(page.host.querySelector('button'));

        await page.render(<Draft />);
        await press();
        // The list of the app comes in while the first write still waits for an answer of its own.
        await act(async () => useInstalledExtensions.setState({ onHost: ['acme.probe'] }));
        await press();

        const last = api.storage.machine.set('draft', 'draft 3');

        await act(async () => listed.resolve());
        expect(await last).toEqual({ ok: true, value: undefined });
        await until(() => page.host.textContent === 'draft 3');

        expect(quiet.requests('extension.storageSet').flatMap(({ key, value }) => (key === 'draft' ? [value] : []))).toEqual(['draft 1', 'draft 2', 'draft 3']);
        expect(onQuiet.get('draft')).toBe('draft 3');
    });

    test('is on the machine in front once the quiet machine turns out not to hold it, changes from elsewhere included', async () => {
        const inFront = new FakeMachine();
        const onQuiet = keeping(quiet);
        const onFront = keeping(inFront);
        const api = loaded();
        const heard: string[] = [];

        appWithQuietMachine();
        quiet.answer('extension.list', () => ({ extensions: [] }));
        onFront.set('count', 7);
        disconnect = connectFakeMachine(inFront);

        const Count = panelOf(api, () => <p>{api.useStorage('count', 0, 'machine')[0]}</p>);

        api.onServerEvent<{ count: number }>('counted', ({ count }) => void heard.push(`counted ${count}`));
        await page.render(<Count />);
        await until(() => page.host.textContent === '7');
        await act(async () => inFront.emit('extension.storageChanged', { id: 'acme.probe', key: 'count', value: 8 }));
        await until(() => page.host.textContent === '8');
        inFront.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 1 } });
        quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 2 } });

        await act(async () => useInstalledExtensions.setState({ onHost: [] }));
        inFront.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 3 } });

        expect(heard).toEqual(['counted 1', 'counted 3']);
        expect(onQuiet.size).toBe(0);
    });

    test('is where a person sets a setting of the machine, and where a surface reads it', async () => {
        const inFront = new FakeMachine();
        const onQuiet = keeping(quiet);
        const onFront = keeping(inFront);
        const api = loaded();

        disconnect = connectFakeMachine(inFront);
        useInstalledExtensions.setState({ onHost: ['acme.probe'] });
        api.defineExtensionSettings({ fields: [{ key: 'loud', type: 'boolean', label: 'Loud', default: false, scope: 'machine' }] });

        const Loud = panelOf(api, () => <p>{String(api.useSetting<boolean>('loud'))}</p>);

        await page.render(
            <>
                <SchemaSettings id="acme.probe" />
                <Loud />
            </>
        );
        await clickOn(page.host.querySelector('[role="switch"]'));
        await until(() => page.host.querySelector('p')?.textContent === 'true');

        expect([...onQuiet.values()]).toEqual([true]);
        expect(onFront.size).toBe(0);
    });
});
