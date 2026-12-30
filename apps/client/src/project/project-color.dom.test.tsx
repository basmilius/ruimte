import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import { act } from 'react';
import { projectSettingsAsk } from '@/project/dialogs';
import { useSettings } from '@/state/settings';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const RED = '#e7000b';
const previousGlow = useSettings.getState().projectGlow;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function swatch(name: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`);
}

function glow(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>('.ade-workspace > .ade-workspace-glow');
}

function glowColor(): string | undefined {
    return glow()?.style.getPropertyValue('--workspace-glow');
}

async function open(summary: Partial<ProjectSummary> = {}): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [], ...summary } as never, { activeViewId: null, views: {} } as never, summary);
    await page.renderApp();
    await until(() => glow() !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    useSettings.setState({ projectGlow: 'normal' });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    useSettings.setState({ projectGlow: previousGlow });
    workspace.close();
});

describe('the color of a project', () => {
    test('picked in its settings, it is the color of the glow at once', async () => {
        await open();
        expect(glowColor()).toBe('#000');
        await act(async () => projectSettingsAsk.set(true));
        await until(() => swatch('Red') !== null);
        await clickOn(swatch('Red'));
        await until(() => glowColor() === RED);
        expect(swatch('Red')!.getAttribute('aria-checked')).toBe('true');
        // Every menu of the project can open its settings, and only one of them answers the ask.
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    });

    test('a project without one glows in the accent', async () => {
        await open({ color: '' });
        expect(glowColor()).toBe('var(--accent)');
    });

    test('Chats has no glow', async () => {
        await open({ name: 'Chats', scratch: true });
        expect(glow()?.dataset.off).toBe('true');
    });

    test('a subtle glow is half as strong', async () => {
        const strength = () => glow()?.style.getPropertyValue('--workspace-glow-strength');

        await open();
        expect(strength()).toBe('0.5');
        await act(async () => useSettings.setState({ projectGlow: 'subtle' }));
        expect(strength()).toBe('0.25');
    });

    test('without the setting the glow is off', async () => {
        await open();
        await act(async () => useSettings.setState({ projectGlow: 'off' }));
        await until(() => glow()?.dataset.off === 'true');
        expect(glowColor()).toBe('');
        // The ground is lowered only as far as there is grain to lift it.
        expect(page.host.querySelector<HTMLElement>('.ade-workspace')?.style.getPropertyValue('--workspace-glow-strength')).toBe('0');
    });
});
