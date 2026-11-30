import { expect, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import type { Endpoint } from '@/state/endpoints';
import { sidebarSelection } from './sidebar-selection';

function endpoint(id: string): Endpoint {
    return {
        id,
        label: id,
        httpBaseUrl: '',
        wsBaseUrl: '',
        daemonId: id,
        daemonPublicKey: null,
        reachability: 'lan'
    };
}
function summary(projectId: string, available = true, closedAt: number | null = null): ProjectSummary {
    return {
        projectId,
        name: projectId,
        available,
        closedAt,
        lastOpenedAt: 0,
        folder: '/repo',
        color: '#123456',
        nameSource: 'chosen',
        icon: { kind: 'initial', value: 'P' }
    };
}

test('open projects of every known machine take part, and closed, unavailable or unknown-machine ones do not', () => {
    const rows = sidebarSelection(
        [
            { endpointId: 'mac', summary: summary('Skills') },
            { endpointId: 'mac', summary: summary('Ruimte Rust', false) },
            { endpointId: 'vps', summary: summary('Closed', true, 123) },
            { endpointId: 'vps', summary: summary('Website') },
            { endpointId: 'removed', summary: summary('Old') }
        ],
        [endpoint('mac'), endpoint('vps')],
        null
    );
    expect(rows.map((row) => row.summary.projectId)).toEqual(['Skills', 'Website']);
});

test('the active project remains visible until its project-list response arrives', () => {
    const current = { endpointId: 'mac', summary: summary('Skills', false) };
    expect(sidebarSelection([], [endpoint('mac')], current).map((row) => row.summary.projectId)).toEqual(['Skills']);
});

test('the selection leads with the Chats project of every known machine, whichever project is current', () => {
    const skills = { endpointId: 'mac', summary: summary('Skills') };
    const rows = [
        skills,
        { endpointId: 'vps', summary: { ...summary('vps-chats'), scratch: true } },
        { endpointId: 'mac', summary: { ...summary('chats'), scratch: true } },
        { endpointId: 'removed', summary: { ...summary('old-chats'), scratch: true } }
    ];
    expect(sidebarSelection(rows, [endpoint('mac'), endpoint('vps')], skills).map((row) => row.summary.projectId)).toEqual(['chats', 'vps-chats', 'Skills']);
});
