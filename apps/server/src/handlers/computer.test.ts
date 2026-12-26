import { describe, expect, test } from 'bun:test';
import { computerSetup, FakeHelper } from '../computer/computer-test-helpers.ts';
import { Dispatcher } from '../dispatcher.ts';
import { computerArea } from './computer.ts';
import { askOnce } from './test-helpers.ts';

describe('computer handlers', () => {
    test('a helper that fails a grant answers with its code', async () => {
        const helper = new FakeHelper();
        const send = helper.send.bind(helper);
        helper.send = async (request) => (request.command === 'doctor' ? { ok: false, error: 'The helper broke' } : send(request));
        const { computer } = await computerSetup({ helper });
        const dispatcher = new Dispatcher();
        computerArea({ computer }).handlers?.(dispatcher);

        expect(await askOnce(dispatcher, { id: 'client-1' }, 'computer.requestGrant', { grant: 'accessibility' })).toMatchObject({
            ok: false,
            error: { code: 'helper-error' }
        });
    });
});
