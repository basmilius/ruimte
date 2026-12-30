import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { AgentIntegrationsSummary, ComputerUseStatus } from '@ruimte/contracts';
import { act } from 'react';
import { AgentIntegrationsDialog } from '@/agents/AgentIntegrationsDialog';
import { useComputer } from '@/computer/computer';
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

type Integration = AgentIntegrationsSummary['providers'][number];

const CLAUDE_ASKS: Integration = { provider: 'claude', state: 'unset', reviewed: false };
const CLAUDE_ALLOWED: Integration = { provider: 'claude', state: 'on', reviewed: true };
const CODEX_ASKS: Integration = { provider: 'codex', state: 'unset', reviewed: false };
const ASKS: AgentIntegrationsSummary = { providers: [CLAUDE_ASKS], fixed: false };

let page: Mounted;
let machine: FakeMachine;
let release: () => void;
let stopPrompt: () => void;

function heading(): string | null {
    return document.querySelector('section h3')?.textContent ?? null;
}

function taskRow(title: string): Element | null {
    return [...document.querySelectorAll('nav button')].find((row) => row.textContent?.includes(title)) ?? null;
}

async function machineAsks(...providers: Integration[]): Promise<void> {
    await act(async () => useServers.getState().setAgentIntegrations(LOCAL_ENDPOINT_ID, { providers, fixed: false }));
}

/* The machine turned out to have no helper app, so there is no computer use to offer. */
async function computerUseUnavailable(): Promise<void> {
    await act(async () =>
        useComputer
            .getState()
            .setStatus(LOCAL_ENDPOINT_ID, { enabled: false, present: false, running: false, accessibility: null, screenRecording: null } as ComputerUseStatus)
    );
}

beforeEach(async () => {
    installDesktop({ machine: machineBridge('local') });
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider()] }));
    release = connectFakeMachine(machine);
    useSettings.setState({ onboardingSeen: false, onboardingIntroSeen: true });
    page = mount();
    await page.render(
        <>
            <OnboardingDialog />
            <AgentIntegrationsDialog />
        </>
    );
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
    useComputer.getState().forget(LOCAL_ENDPOINT_ID);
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
    machine.answer('endpoint.setAgentIntegration', () => ({ summary: { providers: [CLAUDE_ALLOWED], fixed: false }, report: [] }));
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => buttonWithText('Allow') !== null);
    await clickOn(buttonWithText('Allow'));

    await until(() => buttonWithText('Allow') === null && everything().includes('Allowed'));
    expect(machine.requests('endpoint.setAgentIntegration')).toEqual([{ provider: 'claude', on: true }]);
    expect(heading()).toBe('CLI settings');
    expect(buttonWithText('Skip for now')).toBeNull();
});

test('a CLI found once the list is finished is still asked about there, and not again by the dialog', async () => {
    await computerUseUnavailable();
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => heading() === 'CLI settings');
    await clickOn(buttonWithText('Skip for now'));
    await until(() => everything().includes("You're all set"));

    await machineAsks(CLAUDE_ASKS, CODEX_ASKS);
    expect(heading()).toBe('CLI settings');

    await act(async () => closeOnboarding());
    expect(agentIntegrationsDialog.isOpen()).toBe(false);
});

test('a CLI installed after the others were answered for gets a question of its own', async () => {
    await computerUseUnavailable();
    machine.answer('endpoint.setAgentIntegration', () => ({ summary: { providers: [CLAUDE_ALLOWED], fixed: false }, report: [] }));
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => buttonWithText('Allow') !== null);
    await clickOn(buttonWithText('Allow'));
    await until(() => everything().includes('Allowed'));
    await clickOn(buttonWithText('Finish'));
    await until(() => everything().includes("You're all set"));
    await clickOn(taskRow('Connect providers'));
    await until(() => heading() === 'Connect providers');

    await machineAsks(CLAUDE_ALLOWED, CODEX_ASKS);
    expect(buttonWithText('Next: CLI settings')).not.toBeNull();

    await act(async () => closeOnboarding());
    expect(agentIntegrationsDialog.isOpen()).toBe(true);
});

/* Skips the question about Claude Code, after which the machine finds Codex too. */
async function skipClaude(): Promise<void> {
    await computerUseUnavailable();
    machine.answer('endpoint.setAgentIntegration', ({ provider, on }) => ({
        summary: {
            providers: [CLAUDE_ASKS, CODEX_ASKS].map((entry): Integration =>
                entry.provider === provider ? { provider, state: on ? 'on' : 'off', reviewed: true } : entry
            ),
            fixed: false
        },
        report: []
    }));
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => heading() === 'CLI settings');
    await clickOn(buttonWithText('Skip for now'));
    await until(() => everything().includes("You're all set"));
}

function questions(): number {
    return [...document.querySelectorAll('button')].filter((button) => button.textContent === 'Allow').length;
}

test('the list asks about a CLI found late without the one that was skipped, and goes on once that is answered', async () => {
    await skipClaude();
    await machineAsks(CLAUDE_ASKS, CODEX_ASKS);
    await until(() => heading() === 'CLI settings');

    expect(questions()).toBe(1);
    await clickOn(buttonWithText('Allow'));
    await until(() => everything().includes('Allowed'));
    expect(machine.requests('endpoint.setAgentIntegration')).toEqual([{ provider: 'codex', on: true }]);
    expect(buttonWithText('Skip for now')).toBeNull();

    // Going back to the task is asking for the one that was skipped.
    await clickOn(buttonWithText('Finish'));
    await clickOn(taskRow('CLI settings'));
    await until(() => questions() === 1);
    expect(everything()).toContain('Claude Code');
});

test('the dialog asks about a CLI found late without the one that was skipped, with the focus on its answer', async () => {
    await skipClaude();
    await clickOn(taskRow('Connect providers'));
    await until(() => heading() === 'Connect providers');
    await machineAsks(CLAUDE_ASKS, CODEX_ASKS);
    await act(async () => closeOnboarding());
    await until(() => agentIntegrationsDialog.isOpen() && document.activeElement?.textContent === 'Allow');

    expect(questions()).toBe(1);
    await clickOn(document.activeElement);
    await until(() => buttonWithText('Done') !== null);
    expect(machine.requests('endpoint.setAgentIntegration')).toEqual([{ provider: 'codex', on: true }]);
    expect(buttonWithText('Not now')).toBeNull();
});

test('computer use that turns out unavailable does not bring back a task the person skipped', async () => {
    await clickOn(buttonWithText('Next: CLI settings'));
    await until(() => heading() === 'CLI settings');
    await clickOn(buttonWithText('Skip for now'));
    await until(() => heading() === 'Computer use');

    await computerUseUnavailable();
    expect(heading()).not.toBe('Connect providers');
    expect(everything()).toContain("You're all set");
});

test('a list closed before that question leaves it to the dialog', async () => {
    await act(async () => closeOnboarding());

    expect(agentIntegrationsDialog.isOpen()).toBe(true);
});
