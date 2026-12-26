import { afterEach, expect, test } from 'bun:test';
import { useToasts } from '@/state/toasts';
import type { Transport } from '@/transport-api/transport';
import { settleAll } from '../../testing/settle';
import { revealFile } from './reveal-file';

const shown = useToasts.getState();

afterEach(() => useToasts.setState(shown, true));

test('a folder the machine cannot show says why', async () => {
    const asked: unknown[] = [];

    const transport = {
        request: (type: string, payload: unknown) => {
            asked.push([type, payload]);

            return Promise.reject(new Error('The folder is gone'));
        }
    } as unknown as Transport;

    revealFile(transport, '/work/atlas');
    await settleAll();

    expect(asked).toEqual([['fs.reveal', { path: '/work/atlas' }]]);
    expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not show this in the file manager', description: 'The folder is gone' }]);
});
