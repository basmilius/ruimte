import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ContextMenu } from '@adecore/ui';
import { useSettings } from '@/state/settings';
import { openContextMenu } from '../../testing/canvas-page';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { menuItemNamed, menuLabels } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import type { EditorLanguage } from './ruimte-editor-language';
import { MenuActions } from './RuimteLanguagePopups';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let explained = 0;

// Ruimte's features sit on `app`, beside the shared language.
const language = {
    app: {
        inlineEdit: { start: () => undefined },
        selectionChat: { choose: () => undefined, askAbout: () => undefined },
        explain: { explainHere: async () => void explained++ }
    }
} as unknown as EditorLanguage;

async function openMenu(): Promise<void> {
    await page.render(
        <ContextMenu.Root>
            <ContextMenu.Trigger data-testid="trigger">area</ContextMenu.Trigger>
            <ContextMenu.Popup>
                <MenuActions language={language} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
    await openContextMenu(page.host.querySelector('[data-testid="trigger"]')!, { x: 10, y: 10 });
}

beforeEach(async () => {
    explained = 0;
    useSettings.setState({ aiCodeHelp: true });
    machine = new FakeMachine();
    machine.answer('editor.status', () => ({ available: true }));
    workspace = await openFakeWorkspace(machine, { views: [] } as never, { activeViewId: null, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('the context menu of the editor', () => {
    test('offers Explain once the machine has the model, and explains from it', async () => {
        await openMenu();
        await until(() => menuLabels().includes('Explain'));

        await clickOn(menuItemNamed('Explain'));

        expect(explained).toBe(1);
    });

    test.each([
        ['with the setting off', () => useSettings.setState({ aiCodeHelp: false })],
        ['on a machine without the model', () => machine.answer('editor.status', () => ({ available: false }))]
    ])('offers no Explain %s', async (_case, arrange) => {
        arrange();
        await openMenu();
        await until(() => menuLabels().some((item) => item.startsWith('Inline edit')));

        expect(menuLabels()).not.toContain('Explain');
    });
});
