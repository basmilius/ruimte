import { afterEach, expect, test } from 'bun:test';
import { act } from 'react';
import { DraftBar } from '@/files/DraftBar';
import { endpointKey } from '@/state/keys';
import { useTextDrafts } from '@/state/text-drafts';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { useFileEditing } from './use-file-editing';

const READ = { kind: 'text', text: 'file', encoding: 'utf-8', size: 4, mtime: 1 } as const;

function Reader() {
    const { indentation } = useFileEditing('/work/atlas/file.ts', READ, false, false);

    return <output>{indentation.tabSize}</output>;
}

let workspace: FakeWorkspace;
let page: Mounted;

afterEach(async () => {
    await page?.unmount();
    workspace?.close();
    useTextDrafts.setState({ rows: {} });
});

test('an editor re-reads indentation only when its configuration can have changed', async () => {
    const machine = new FakeMachine();
    let tabSize = 2;
    machine.answer('fs.read', () => ({ ...READ, text: `root = true\n[*]\nindent_size = ${tabSize}\n` }));
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            <Reader />
        </ConnectionProvider>
    );
    await until(() => page.host.querySelector('output')?.textContent === '2');
    const before = machine.requests('fs.read').length;
    await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: ['/work/atlas'], changedPaths: ['/work/atlas/other.ts'] }));
    expect(machine.requests('fs.read')).toHaveLength(before);

    for (const changedPaths of [['/work/atlas/.editorconfig'], ['/work/atlas'], undefined]) {
        tabSize += 1;
        await act(async () =>
            machine.emit('fs.changed', { root: '/work/atlas', paths: ['/work/atlas'], ...(changedPaths === undefined ? {} : { changedPaths }) })
        );
        await until(() => page.host.querySelector('output')?.textContent === String(tabSize));
    }
});

test('editors that open together read each configuration once, a missing one included', async () => {
    const machine = new FakeMachine();
    machine.answer('fs.read', () => {
        throw new Error('missing');
    });
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    const readers = (count: number) => (
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            {Array.from({ length: count }, (_, i) => (
                <Reader key={i} />
            ))}
        </ConnectionProvider>
    );
    await page.render(readers(3));
    await act(async () => {});
    expect(machine.requests('fs.read')).toEqual([{ path: '/work/atlas/.editorconfig' }]);

    await act(async () => machine.emit('fs.changed', { root: '/work/atlas', paths: ['/work/atlas'], changedPaths: ['/work/atlas/.editorconfig'] }));
    expect(machine.requests('fs.read')).toHaveLength(2);

    // Without an editor nothing hears of a change, so the next one asks again.
    await page.render(readers(0));
    await page.render(readers(1));
    expect(machine.requests('fs.read')).toHaveLength(3);
});

test('a file whose text the storage has no room for says so until it is kept', async () => {
    const show = (unkept: boolean): void =>
        useTextDrafts.setState({
            rows: {
                [endpointKey('local', '/work/atlas/greet.ts')]: {
                    disk: 'one',
                    mtime: 1,
                    text: 'typed',
                    saving: false,
                    problem: { kind: 'error', message: 'The disk is full.' },
                    unkept
                }
            }
        });
    show(true);
    page = mount();
    await page.render(<DraftBar endpointId="local" path="/work/atlas/greet.ts" />);
    expect(page.host.textContent).toContain('Not saved. The disk is full.');
    expect(page.host.textContent).toContain('Your unsaved text is lost when this window closes.');

    await act(async () => show(false));
    expect(page.host.textContent).toContain('Not saved. The disk is full.');
    expect(page.host.textContent).not.toContain('is lost when this window closes');
});
