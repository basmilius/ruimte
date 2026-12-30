import { afterEach, expect, test } from 'bun:test';
import { act } from 'react';
import { DraftBar } from '@/files/DraftBar';
import { endpointKey } from '@/state/keys';
import { useTextDrafts } from '@/state/text-drafts';
import { mount, type Mounted } from '../../testing/dom';

const PATH = '/work/atlas/greet.ts';

let page: Mounted;

afterEach(async () => {
    await page?.unmount();
    useTextDrafts.setState({ rows: {} });
});

test('a file whose text the storage has no room for says so until it is kept', async () => {
    const show = (unkept: boolean): void =>
        useTextDrafts.setState({
            rows: {
                [endpointKey('local', PATH)]: {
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
    await page.render(<DraftBar endpointId="local" path={PATH} />);
    expect(page.host.textContent).toContain('Not saved. The disk is full.');
    expect(page.host.textContent).toContain('Your unsaved text is lost when this window closes.');

    await act(async () => show(false));
    expect(page.host.textContent).toContain('Not saved. The disk is full.');
    expect(page.host.textContent).not.toContain('is lost when this window closes');
});
