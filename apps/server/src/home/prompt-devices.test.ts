import { expect, test } from 'bun:test';
import { PromptDevices } from './prompt-devices.ts';

const MAC = { deviceId: 'mac-1', card: null };
const PHONE = { deviceId: 'phone-1', card: null };

test('two devices with the same words under way leave the prompt without a device, and its request id settles the turn', () => {
    const prompts = new PromptDevices();
    prompts.sending({ requestId: 'from-mac' }, MAC, 'go on');
    expect(prompts.of('go on')).toEqual(MAC);

    prompts.sending({ requestId: 'from-phone' }, PHONE, 'go on');
    expect(prompts.of('go on')).toBeNull();

    prompts.went({ id: 'user-1', requestId: 'from-phone' });
    expect(prompts.current).toBe('phone-1');
});

test('the same choice pressed on two devices at once is of neither, and one pressed after it was taken stays of the first', () => {
    const uiChoice = { itemId: 'answer', blockId: 'plan', revision: 'r1' };
    const contested = new PromptDevices();
    contested.sending({ uiChoice }, MAC, null);
    contested.sending({ uiChoice }, PHONE, null);
    contested.went({ id: 'user-1', uiChoice });
    expect(contested.current).toBeNull();

    const refused = new PromptDevices();
    refused.sending({ uiChoice }, MAC, null);
    refused.sending({ uiChoice }, PHONE, null)(false);
    refused.went({ id: 'user-1', uiChoice });
    expect(refused.current).toBe('mac-1');

    const later = new PromptDevices();
    later.sending({ uiChoice }, MAC, null)(true);
    later.sending({ uiChoice }, PHONE, null);
    later.went({ id: 'user-1', uiChoice });
    expect(later.current).toBe('mac-1');
});
