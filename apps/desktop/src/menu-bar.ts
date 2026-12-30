import type { AgentActivityGroup } from '@ruimte/desktop-bridge';
import { ACTIVITY_GROUPS, type ActiveAgent, type AppActivity } from './agent-activity';
import { isDutch } from './is-dutch';

const MAX_ROWS = 15;
const MAX_LABEL_LENGTH = 60;

/* One row of the menu. Only `agent` and `open` can be picked, and all a pick does is show something. */
export type MenuBarRow =
    | { kind: 'header'; label: string }
    | { kind: 'text'; label: string }
    | { kind: 'agent'; label: string; project: string; agent: ActiveAgent }
    | { kind: 'separator' }
    | { kind: 'open'; label: string };

interface MenuBarWords {
    groups: Record<AgentActivityGroup, string>;
    untitled: string;
    nothing: string;
    more: (count: number) => string;
    open: (app: string) => string;
}

const ENGLISH: MenuBarWords = {
    groups: { 'needs-you': 'Needs you', unseen: 'Not seen yet', working: 'Working' },
    untitled: 'Untitled',
    nothing: 'Nothing needs you',
    more: (count) => `${count} more`,
    open: (app) => `Open ${app}`
};

const DUTCH: MenuBarWords = {
    groups: { 'needs-you': 'Wacht op jou', unseen: 'Nog niet bekeken', working: 'Aan het werk' },
    untitled: 'Naamloos',
    nothing: 'Niets wacht op jou',
    more: (count) => `Nog ${count}`,
    open: (app) => `${app} openen`
};

function labelOf(title: string): string {
    const letters = [...title];

    return letters.length > MAX_LABEL_LENGTH ? `${letters.slice(0, MAX_LABEL_LENGTH - 1).join('')}…` : title;
}

export function menuBarRows({ agents, known }: AppActivity, language: string | undefined, app: string): MenuBarRow[] {
    const words = isDutch(language) ? DUTCH : ENGLISH;

    const rows = ACTIVITY_GROUPS.flatMap((group): MenuBarRow[] => {
        const members = agents.filter((agent) => agent.group === group);

        if (members.length === 0) {
            return [];
        }

        const rest = members.length - MAX_ROWS;

        return [
            { kind: 'header', label: words.groups[group] },
            ...members
                .slice(0, MAX_ROWS)
                .map((agent): MenuBarRow => ({ kind: 'agent', label: labelOf(agent.title || words.untitled), project: labelOf(agent.project), agent })),
            ...(rest > 0 ? [{ kind: 'text', label: words.more(rest) } as const] : [])
        ];
    });

    if (known && rows.length === 0) {
        rows.push({ kind: 'text', label: words.nothing });
    }

    return [...rows, ...(known ? [{ kind: 'separator' } as const] : []), { kind: 'open', label: words.open(app) }];
}
