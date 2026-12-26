import { expect, test } from 'bun:test';
import { Dialog } from '@adecore/ui';
import { ProvidersTask } from '@/onboarding/ProvidersTask';
import { clickOn, mount, until } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';

test('Check again says why it failed when the machine cannot be asked', async () => {
    const page = mount();
    await page.render(
        <Dialog.Root open>
            <Dialog.Popup>
                <ProvidersTask machine="This machine" rows={[]} missing={[]} done={false} next={{ label: 'Next', go: () => undefined }} />
            </Dialog.Popup>
        </Dialog.Root>
    );
    await clickOn(buttonWithText('Check again'));

    await until(() => everything().includes('The machine is not connected'));
    expect(buttonWithText('Check again')!.disabled).toBe(false);
});
