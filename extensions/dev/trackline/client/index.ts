import {
    canvas,
    defineAction,
    defineExtensionSettings,
    defineNode,
    definePaletteSource,
    definePanel,
    defineSidebarCard,
    getServer,
    host,
    onEvent,
    onServerEvent,
    unwrap
} from '@ruimte/extension/client';
import type { TracklineServer } from '../server/index';
import { ISSUE_NODE, keyOf, startChat } from './issues';

const server = getServer<TracklineServer>();
const panel = definePanel<{ issue: string }>({ id: 'issues', title: 'Trackline', component: () => import('./IssuesPanel') });

/* The number of open issues on the panel's tab, or none while the account is not connected. */
async function countOpen(): Promise<void> {
    const issues = await server.issues();

    panel.setBadge(issues.ok ? String(issues.value.filter((issue) => issue.state === 'open').length) : null);
}

defineSidebarCard({ id: 'open', title: 'Trackline', component: () => import('./OpenIssuesCard') });

defineNode<{ key: string }>({
    id: ISSUE_NODE,
    title: { t: 'issueNode' },
    icon: 'ticket',
    size: { width: 320, height: 200 },
    initialData: { key: '' },
    component: () => import('./IssueNode')
});

definePaletteSource({
    id: 'issues',
    title: 'Trackline',
    search: async (query) => {
        const issues = await server.issues();
        const words = query.trim().toLowerCase();

        if (!issues.ok || words.length < 2) {
            return [];
        }

        return issues.value
            .filter((issue) => `${issue.key} ${issue.title}`.toLowerCase().includes(words))
            .map((issue) => ({ id: issue.key, title: `${issue.key} ${issue.title}`, detail: issue.state, run: () => panel.open({ issue: issue.key }) }));
    }
});

defineAction({
    id: 'connect',
    title: { t: 'actions.connect' },
    icon: 'key-round',
    slots: { commandPalette: true },
    run: async () => {
        const key = await host.prompt({ title: { t: 'ask.key' }, placeholder: 'trk_', masked: true });

        if (key === null) {
            return;
        }

        const account = unwrap(await server.connect(key));

        host.notify({ t: 'accountConnected', values: { name: account } });
        await countOpen();
    }
});

defineAction({
    id: 'show',
    title: { t: 'actions.show' },
    icon: 'ticket',
    slots: { nodeMenu: ({ node }) => node.extension?.type === ISSUE_NODE && keyOf(node) !== '' },
    run: ({ node }) => panel.open({ issue: keyOf(node) })
});

defineAction({
    id: 'start-chat',
    title: { t: 'actions.chat' },
    icon: 'message-circle-plus',
    slots: {
        nodeHeader: ({ node }) => node.extension?.type === ISSUE_NODE && keyOf(node) !== '' && { title: { t: 'actions.chatShort' } },
        nodeMenu: ({ node }) => node.extension?.type === ISSUE_NODE && keyOf(node) !== ''
    },
    run: async ({ node }) => {
        const chat = await startChat(node, keyOf(node));

        if (!chat.ok) {
            throw new Error(chat.error.message);
        }
    }
});

defineAction({
    id: 'add',
    title: { t: 'actions.add' },
    icon: 'ticket',
    slots: { canvasMenu: true },
    run: async () => {
        const issues = await server.issues();

        if (!issues.ok) {
            throw new Error(issues.error.message);
        }

        const issue = await host.pick({ title: { t: 'ask.issue' }, items: issues.value, label: (each) => `${each.key} ${each.title}` });

        if (issue === null) {
            return;
        }

        const node = await canvas.createNode(ISSUE_NODE, { data: { key: issue.key }, title: issue.key });

        if (!node.ok) {
            throw new Error(node.error.message);
        }

        canvas.reveal(node.value);
    }
});

defineExtensionSettings({
    tabs: [
        {
            id: 'issues',
            label: { t: 'settings.issues' },
            groups: [
                {
                    title: { t: 'settings.issues' },
                    description: { t: 'settings.issuesDescription' },
                    fields: [
                        { key: 'mine', type: 'boolean', label: { t: 'settings.mine' }, description: { t: 'settings.mineDescription' }, default: false },
                        { key: 'closed', type: 'boolean', label: { t: 'settings.closed' }, default: false }
                    ]
                },
                {
                    title: { t: 'settings.order' },
                    fields: [
                        {
                            key: 'order',
                            type: 'select',
                            label: { t: 'settings.order' },
                            default: 'service',
                            options: [
                                { value: 'service', label: { t: 'settings.asListed' } },
                                { value: 'key', label: { t: 'settings.byKey' } }
                            ]
                        }
                    ]
                }
            ]
        },
        { id: 'account', label: { t: 'settings.account' }, component: () => import('./AccountSettings') }
    ]
});

onEvent('project.opened', () => void countOpen());
onServerEvent('issues.changed', () => void countOpen());
void countOpen();
