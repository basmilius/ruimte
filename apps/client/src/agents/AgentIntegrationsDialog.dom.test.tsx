import { afterEach, beforeEach, expect, test } from 'bun:test';
import { IntegrationChoices, IntegrationDetails } from '@/agents/AgentIntegrationsDialog';
import { useIntegrationChoice } from '@/controllers/agent-integrations';
import { mount, type Mounted } from '../../testing/dom';
import { everything } from '../../testing/dom-helpers';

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
