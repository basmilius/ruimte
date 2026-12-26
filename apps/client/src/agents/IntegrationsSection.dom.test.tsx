import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { AgentIntegrationFile, AgentIntegrationsSummary, EndpointInfo } from '@ruimte/contracts';
import { act } from 'react';
import { IntegrationsSection } from '@/agents/IntegrationsSection';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { adoptEndpointInfo } from '@/workspace/server-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';

const SUMMARY: AgentIntegrationsSummary = { fixed: false, providers: [{ provider: 'claude', state: 'on', reviewed: true }] };
const INFO: EndpointInfo = {
    id: 'machine-1',
    label: 'Studio',
    platform: 'darwin',
    version: '1.0.0',
    reachability: 'loopback',
    authenticated: false,
    features: ['endpoint.info', 'endpoint.agentIntegrations'],
    agentIntegrations: SUMMARY
};
const HOOKS: AgentIntegrationFile = { provider: 'claude', path: '/Users/ada/.claude/settings.json', kind: 'hooks', present: true, ours: true };

let page: Mounted;
let release: () => void;
let machine: FakeMachine;

async function openSection(): Promise<void> {
    await page.render(<IntegrationsSection />);
    await act(async () => adoptEndpointInfo(LOCAL_ENDPOINT_ID, INFO));
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('endpoint.info', () => INFO);
    release = connectFakeMachine(machine);
    installDesktop();
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    release();
    removeDesktop();
});

test('names the files Ruimte writes to', async () => {
    machine.answer('endpoint.agentIntegrations', () => ({ summary: SUMMARY, files: [HOOKS] }));
    await openSection();
    await until(() => everything().includes(HOOKS.path));
    expect(everything()).not.toContain('Could not read');
});

test('files that could not be read are said, not shown as none', async () => {
    machine.answer('endpoint.agentIntegrations', () => Promise.reject(new Error('The disk is busy')));
    await openSection();
    await until(() => everything().includes('Could not read which files Ruimte writes to: The disk is busy'));
});
