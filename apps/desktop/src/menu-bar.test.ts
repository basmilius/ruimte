import { describe, expect, test } from 'bun:test';
import type { AgentActivityGroup } from '@ruimte/desktop-bridge';
import type { ActiveAgent, AppActivity } from './agent-activity';
import { menuBarRows } from './menu-bar';

function agent(title: string, group: AgentActivityGroup): ActiveAgent {
    return { id: `local:${title}`, title, project: 'Atlas', window: 'local:atlas', group, windowIds: [1] };
}

function activity(...agents: ActiveAgent[]): AppActivity {
    const working = agents.filter((entry) => entry.group === 'working').length;

    return { known: true, working, attention: agents.length - working, agents };
}

function labels(shown: AppActivity, language = 'en'): string[] {
    return menuBarRows(shown, language, 'Ruimte').map((row) => (row.kind === 'separator' ? '-' : row.label));
}

describe('the menu in the menu bar', () => {
    test('lists what needs a person first, then what ended unseen, then what works', () => {
        const shown = activity(agent('Build', 'working'), agent('Notes', 'unseen'), agent('Review', 'needs-you'));

        expect(labels(shown)).toEqual(['Needs you', 'Review', 'Not seen yet', 'Notes', 'Working', 'Build', '-', 'Open Ruimte']);
        expect(labels(shown, 'nl-NL')).toEqual(['Wacht op jou', 'Review', 'Nog niet bekeken', 'Notes', 'Aan het werk', 'Build', '-', 'Ruimte openen']);
    });

    test('says so when nothing waits or works, but not without a window that knows', () => {
        expect(labels(activity())).toEqual(['Nothing needs you', '-', 'Open Ruimte']);
        expect(labels({ ...activity(), known: false })).toEqual(['Open Ruimte']);
    });

    test('cuts a long name and a long list', () => {
        const many = Array.from({ length: 18 }, (_, index) => agent(`Agent ${index}`, 'working'));

        expect(labels(activity(agent('x'.repeat(80), 'needs-you')))[1]).toBe(`${'x'.repeat(59)}…`);
        expect(labels(activity(...many)).slice(-4)).toEqual(['Agent 14', '3 more', '-', 'Open Ruimte']);
    });
});
