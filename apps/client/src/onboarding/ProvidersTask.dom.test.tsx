import { describe, expect, test } from 'bun:test';
import { Dialog } from '@adecore/ui';
import type { ProviderInfo } from '@ruimte/contracts';
import { act } from 'react';
import { onboardingDialog } from '@/onboarding/dialog';
import { OnboardingDialog } from '@/onboarding/OnboardingDialog';
import { ProvidersTask } from '@/onboarding/ProvidersTask';
import { clickOn, mount, until } from '../../testing/dom';
import { button, buttonWithText, everything } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';

const INSTALL_COMMAND = 'curl -fsSL https://x.ai/cli/install.sh | bash';

function grok(installed: boolean): ProviderInfo {
    return fakeProvider('grok', 'Grok', {
        installed,
        install: {
            description: "xAI's coding agent, in a terminal and in a chat.",
            commands: { darwin: INSTALL_COMMAND, linux: INSTALL_COMMAND, win32: INSTALL_COMMAND } as never,
            signIn: [{ kind: 'command', command: 'grok login' }]
        }
    });
}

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

describe('a CLI this machine does not have', () => {
    test('opens its install page with the command, and Check again finds it once it is there', async () => {
        const machine = new FakeMachine();
        machine.answer('provider.list', () => ({ providers: [grok(false)] }));
        machine.answer('provider.detect', () => ({ providers: [grok(false)] }));
        const release = connectFakeMachine(machine);
        const page = mount();

        try {
            await page.render(<OnboardingDialog />);
            await act(async () => onboardingDialog.set('hub'));
            await until(() => everything().includes('Several accounts, several machines'));
            const task = [...document.querySelectorAll<HTMLButtonElement>('nav ol button')][1]!;
            await clickOn(task);
            await until(() => button('Install Grok') !== null);
            await clickOn(button('Install Grok'));
            await until(() => everything().includes(INSTALL_COMMAND));
            expect(everything()).toContain('Check again. If that does not help, restart Ruimte.');

            const popup = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => dialog.textContent?.includes(INSTALL_COMMAND))!;
            const asked = machine.requests('provider.detect').length;
            machine.answer('provider.detect', () => ({ providers: [grok(true)] }));
            await clickOn(buttonWithText('Check again', popup));
            await until(() => popup.textContent?.includes(INSTALL_COMMAND) === false);
            expect(machine.requests('provider.detect').length).toBe(asked + 1);

            await clickOn(button('Close', popup));
            await until(() => !popup.isConnected);
            expect(onboardingDialog.get()).toBe('hub');
            expect(button('Install Grok')).toBeNull();
        } finally {
            await act(async () => onboardingDialog.set(null));
            await page.unmount();
            release();
        }
    });
});
