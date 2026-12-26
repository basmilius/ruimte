import { afterEach, expect, test } from 'bun:test';
import { act } from 'react';
import { useExtensionReferables } from '@/extensions/chat-references';
import { contribute } from '@/state/extension-registry';
import { mount, until, type Mounted } from '../../testing/dom';

const stops: (() => void)[] = [];
let mounted: Mounted | null = null;

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    stops.splice(0).forEach((stop) => stop());
});

function Names() {
    return (
        <p>
            {useExtensionReferables()
                .map((item) => item.name)
                .join(',') || 'nothing'}
        </p>
    );
}

test('offers what one reference lists while another still lists, and adds the rest once it answers', async () => {
    let answerSlow = (): void => undefined;

    stops.push(
        contribute('references', {
            id: 'acme.slow/tickets',
            title: 'Tickets',
            list: () =>
                new Promise((resolve) => {
                    answerSlow = () => resolve([{ id: 'one', name: 'Ticket one' }]);
                }),
            read: async () => ''
        }),
        contribute('references', { id: 'acme.fast/notes', title: 'Notes', list: async () => [{ id: 'two', name: 'Note two' }], read: async () => '' })
    );
    mounted = mount();
    await mounted.render(<Names />);
    await until(() => mounted?.host.textContent === 'Note two');
    await act(async () => answerSlow());

    expect(mounted.host.textContent).toBe('Ticket one,Note two');
});

test('tells an extension why its list failed, and still offers what another lists', async () => {
    const failures: string[] = [];

    stops.push(
        contribute('references', {
            id: 'acme.expired/tickets',
            title: 'Tickets',
            list: async () => {
                throw new Error('The token expired');
            },
            read: async () => '',
            onFailure: (text) => failures.push(text)
        }),
        contribute('references', { id: 'acme.fast/notes', title: 'Notes', list: async () => [{ id: 'two', name: 'Note two' }], read: async () => '' })
    );
    mounted = mount();
    await mounted.render(<Names />);
    await until(() => mounted?.host.textContent === 'Note two' && failures.length > 0);

    expect(failures).toEqual(['The token expired']);
});
