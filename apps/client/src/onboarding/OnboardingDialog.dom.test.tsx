import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { AgentIntegrationsSummary } from '@ruimte/contracts';
import { act } from 'react';
import { agentIntegrationsDialog, startAgentIntegrationsPrompt } from '@/controllers/agent-integrations';
import { onboardingDialog } from '@/onboarding/dialog';
import { closeOnboarding } from '@/onboarding/open';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { useSettings } from '@/state/settings';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { machineBridge } from '../../testing/machine-bridge';
import { OnboardingDialog } from './OnboardingDialog';

const ASKS: AgentIntegrationsSummary = { providers: [{ provider: 'claude', state: 'unset', reviewed: false }], fixed: false };

let page: Mounted;
let machine: FakeMachine;
let release: () => void;
let stopPrompt: () => void;

function heading(): string | null {
    return document.querySelector('section h3')?.textContent ?? null;
}

beforeEach(async () => {
    installDesktop({ machine: machineBridge('local') });
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider()] }));
    release = connectFakeMachine(machine);
    useSettings.setState({ onboardingSeen: false, onboardingIntroSeen: true });
    page = mount();
    await page.render(<OnboardingDialog />);
    await act(async () => {
        useServers.getState().setAgentIntegrations(LOCAL_ENDPOINT_ID, ASKS);
        onboardingDialog.set('hub');
    });
    stopPrompt = startAgentIntegrationsPrompt({
        up: () => onboardingDialog.get() !== null,
        subscribe: (listener) => onboardingDialog.store.subscribe(listener)
    });
    await until(() => heading() === 'Connect providers');
});

afterEach(async () => {
    stopPrompt();
    await act(async () => {
        onboardingDialog.set(null);
        agentIntegrationsDialog.set(false);
    });
    await page.unmount();
    release();
    useSettings.setState({ onboardingSeen: false, onboardingIntroSeen: false });
    removeDesktop();
});

test('skipping every task comes to the end, and the CLI settings are not asked about again after it', async () => {
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => heading() === 'CLI settings');
    await clickOn(buttonWithText('Skip for now'));

    if (heading() === 'Computer use') {
        await clickOn(buttonWithText('Skip for now'));
    }

    await until(() => everything().includes("You're all set"));
    await clickOn(buttonWithText('Start using Ruimte'));
    expect(onboardingDialog.get()).toBeNull();
    expect(agentIntegrationsDialog.isOpen()).toBe(false);
});

test('an answer about the CLI settings goes to the machine and finishes the task', async () => {
    const allowed: AgentIntegrationsSummary = { providers: [{ provider: 'claude', state: 'on', reviewed: true }], fixed: false };
    machine.answer('endpoint.setAgentIntegration', () => ({ summary: allowed, report: [] }));
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => buttonWithText('Allow') !== null);
    await clickOn(buttonWithText('Allow'));

    await until(() => buttonWithText('Allow') === null && everything().includes('Allowed'));
    expect(machine.requests('endpoint.setAgentIntegration')).toEqual([{ provider: 'claude', on: true }]);
    expect(heading()).toBe('CLI settings');
    expect(buttonWithText('Skip for now')).toBeNull();
});

test('a list closed before that question leaves it to the dialog', async () => {
    await act(async () => closeOnboarding());

    expect(agentIntegrationsDialog.isOpen()).toBe(true);
});
