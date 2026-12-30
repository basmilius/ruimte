import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { AgentIntegrationsSummary } from '@ruimte/contracts';
import { act } from 'react';
import { AgentIntegrationsDialog, IntegrationChoices, IntegrationDetails } from '@/agents/AgentIntegrationsDialog';
import { startAgentIntegrationsPrompt, useIntegrationChoice } from '@/controllers/agent-integrations';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { machineBridge } from '../../testing/machine-bridge';

type Integration = AgentIntegrationsSummary['providers'][number];

const CLAUDE_ASKS: Integration = { provider: 'claude', state: 'unset', reviewed: false };
const CLAUDE_ALLOWED: Integration = { provider: 'claude', state: 'on', reviewed: true };
const CODEX_ASKS: Integration = { provider: 'codex', state: 'unset', reviewed: false };
const CODEX_ALLOWED: Integration = { provider: 'codex', state: 'on', reviewed: true };

let page: Mounted;

function Choices() {
    const choice = useIntegrationChoice();

    return (
        <IntegrationChoices
            summary={{
                providers: [
                    { provider: 'codex', state: 'unset', reviewed: false },
                    { provider: 'antigravity', state: 'unset', reviewed: false }
                ],
                fixed: false
            }}
            choice={choice}
        />
    );
}

beforeEach(() => {
    page = mount();
});

afterEach(async () => {
    await page.unmount();
});

test('says of each CLI only the status its lines bring', async () => {
    await page.render(
        <>
            <Choices />
            <IntegrationDetails entry={{ provider: 'codex', state: 'on' }} files={[]} />
            <IntegrationDetails entry={{ provider: 'antigravity', state: 'on' }} files={[]} />
        </>
    );

    expect(everything()).toContain('Shows when a terminal works, is done or needs you.');
    // Antigravity only reports a finished turn.
    expect(everything()).toContain('Shows when a terminal is done.');
    expect(everything()).not.toMatch(/without asking|use Ruimte/);
});

describe('a CLI found after the dialog closed', () => {
    let machine: FakeMachine;
    let release: () => void;
    let stopPrompt: () => void;

    async function machineSays(...providers: Integration[]): Promise<void> {
        await act(async () => useServers.getState().setAgentIntegrations(LOCAL_ENDPOINT_ID, { providers, fixed: false }));
    }

    function questions(): number {
        return [...document.querySelectorAll('button')].filter((button) => button.textContent === 'Allow').length;
    }

    function isShown(): boolean {
        return everything().includes('Let Ruimte change CLI settings?');
    }

    beforeEach(async () => {
        installDesktop({ machine: machineBridge('local') });
        machine = new FakeMachine();
        release = connectFakeMachine(machine);
        await page.render(<AgentIntegrationsDialog />);
        stopPrompt = startAgentIntegrationsPrompt({ up: () => false, subscribe: () => () => undefined });
        await machineSays(CLAUDE_ASKS);
        await until(() => questions() === 1);
    });

    afterEach(async () => {
        stopPrompt();
        await act(async () => useServers.getState().forget(LOCAL_ENDPOINT_ID));
        release();
        removeDesktop();
    });

    test('is the only one asked about, with the focus on its answer', async () => {
        machine.answer('endpoint.setAgentIntegration', () => ({ summary: { providers: [CLAUDE_ASKS, CODEX_ALLOWED], fixed: false }, report: [] }));
        await clickOn(buttonWithText('Not now'));
        await until(() => !isShown());

        await machineSays(CLAUDE_ASKS, CODEX_ASKS);
        await until(() => document.activeElement?.textContent === 'Allow');
        expect(questions()).toBe(1);

        await clickOn(document.activeElement);
        await until(() => buttonWithText('Done') !== null);
        expect(machine.requests('endpoint.setAgentIntegration')).toEqual([{ provider: 'codex', on: true }]);
    });

    test('gets a dialog without the failure of the one before', async () => {
        machine.answer('endpoint.setAgentIntegration', () => Promise.reject(new Error('The disk is full')));
        await clickOn(buttonWithText('Allow'));
        await until(() => everything().includes('The disk is full'));
        await clickOn(buttonWithText('Not now'));
        await until(() => !isShown());

        await machineSays(CLAUDE_ASKS, CODEX_ASKS);
        await until(() => isShown());
        expect(everything()).not.toContain('The disk is full');
    });

    test('gets a dialog that goes once another window answers, also after an answer here', async () => {
        machine.answer('endpoint.setAgentIntegration', () => ({ summary: { providers: [CLAUDE_ALLOWED], fixed: false }, report: [] }));
        await clickOn(buttonWithText('Allow'));
        await until(() => buttonWithText('Done') !== null);
        await clickOn(buttonWithText('Done'));
        await until(() => !isShown());

        await machineSays(CLAUDE_ALLOWED, CODEX_ASKS);
        await until(() => questions() === 1);
        await machineSays(CLAUDE_ALLOWED, CODEX_ALLOWED);
        await until(() => !isShown());
    });
});
