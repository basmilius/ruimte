import { afterEach, beforeEach, expect, jest, spyOn, test } from 'bun:test';
import { act } from 'react';
import { openFocusedFind } from '@/find/hosts';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { servePartedFile, type PartedFile } from '../../testing/large-file';
import { FileBody } from './FileBody';
import { TYPING_PAUSE_MS } from './use-large-find';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let file: PartedFile;

beforeEach(async () => {
    machine = new FakeMachine();
    file = { text: Array.from({ length: 200_000 }, (_, i) => `row ${i} of a log that is long enough to be read in parts`).join('\n'), mtime: 1 };
    servePartedFile(machine, file);
    machine.answer('fs.watch', () => ({}));
});

afterEach(async () => {
    jest.useRealTimers();
    await page.unmount();
    workspace.close();
});

async function show(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            <FileBody path="/work/app.log" name="app.log" on="view" />
        </ConnectionProvider>
    );
}

function lines(): string[] {
    return Array.from(page.host.querySelectorAll('.line'), (line) => line.textContent ?? '');
}

test('a file past the size an editor takes shows its lines without being fetched whole', async () => {
    await show();
    await until(() => lines()[0]?.startsWith('row 0 of') === true);

    expect(page.host.textContent).toContain('Read only');
    expect(machine.requests('bytes.read').reduce((sum, piece) => sum + piece.length, 0)).toBeLessThan(300_000);
});

test('the machine searches the file, and stepping brings a match into view', async () => {
    await show();
    await until(() => lines()[0]?.startsWith('row 0 of') === true);

    // The find asks for a surface that is drawn, which nothing is in happy-dom.
    const drawn = spyOn(Element.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 400, 300)] as unknown as DOMRectList);
    page.host.querySelector<HTMLElement>('.file-code')!.focus();
    await act(async () => void openFocusedFind());
    drawn.mockRestore();

    // The search waits for a pause in the typing, which is longer than `until` is sure to wait. The real clock is back before the answer, whose animation frame would stay behind on the fake one.
    jest.useFakeTimers();
    await typeInto(page.host.querySelector<HTMLInputElement>('[data-find-bar] input')!, 'row 150000 ');
    jest.advanceTimersByTime(TYPING_PAUSE_MS);
    jest.useRealTimers();

    await until(() => page.host.querySelector('mark')?.textContent === 'row 150000 ');
    expect(page.host.querySelector('[data-find-bar]')!.textContent).toContain('1 / 1');
});

test('a machine that cannot count lines still says the file is too large', async () => {
    file.text = 'x'.repeat(33 * 1024 * 1024);
    machine.answersOnly(['fs.read']);
    await show();
    await until(() => page.host.textContent?.includes('do not open here') === true);
});
