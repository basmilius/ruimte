import { describe, expect, test } from 'bun:test';
import { ProjectLocalSchema } from '@ruimte/contracts';
import { panelRegistry } from '@/registry/panels';
import { parsePanels, serializePanels, stripOf, type PanelsState } from './panel-state.ts';

const defaults: PanelsState = {
    panel: { open: false, kind: 'files' },
    panelWidth: null,
    planAnchor: null,
    planWidth: null,
    tabs: [],
    active: null,
    expandedDirs: [],
    gitScope: 'worktree',
    gitCollapsedDirs: [],
    gitLogHeight: 200,
    gitHiddenRepos: [],
    sidebarExpanded: null,
    favicons: {}
};

const full: PanelsState = {
    panel: { open: true, kind: 'git' },
    panelWidth: 480,
    planAnchor: { chatId: 'chat-1', planId: 'plan-1', dismissed: true },
    planWidth: 400,
    tabs: [
        { key: '/repo/readme.md', path: '/repo/readme.md', pinned: true },
        { key: '/repo/src/main.ts', path: '/repo/src/main.ts', pinned: false },
        { key: 'database:t1', kind: 'table', pinned: true, connectionId: 'shop', schema: 'shop', table: 'orders', tableKind: 'table' },
        {
            key: 'diff:/repo/src/main.ts',
            path: '/repo/src/main.ts',
            view: { kind: 'diff', cwd: '/repo', scope: 'base', staged: false },
            pinned: false
        },
        { key: 'database:t2', kind: 'table', pinned: false, connectionId: 'shop', schema: 'shop', table: 'customers', where: '`id` = 3' },
        {
            key: '/repo/.ruimte/private/consoles/shop 1.sql',
            path: '/repo/.ruimte/private/consoles/shop 1.sql',
            console: { connectionId: 'shop', schema: 'shop' },
            pinned: false
        },
        { key: 'database:t3', kind: 'structure', pinned: false, connectionId: 'shop', schema: 'shop', table: 'totals', tableKind: 'view' },
        { key: 'database:t4', kind: 'designer', pinned: false, connectionId: 'shop', schema: 'shop' }
    ],
    active: 'database:t2',
    expandedDirs: ['src/', 'src/state/'],
    gitScope: 'base',
    gitCollapsedDirs: ['src', 'src/state'],
    gitLogHeight: 260,
    gitHiddenRepos: ['tools'],
    sidebarExpanded: ['main', 'notes'],
    favicons: { 'browser-1': 'https://bas.dev/favicon.ico' }
};

describe('panels in the machine-local file', () => {
    test('everything the panels remember survives the round trip', () => {
        expect(parsePanels(serializePanels(full), defaults)).toEqual(full);
    });

    test('what the file leaves out falls back to the defaults', () => {
        const other: PanelsState = { ...defaults, panel: { open: true, kind: 'git' }, panelWidth: 300 };
        expect(parsePanels(undefined, other)).toEqual(other);
        expect(parsePanels({ panel: { open: false, kind: 'files' } }, other)).toEqual({ ...other, panel: { open: false, kind: 'files' } });
    });

    test('a panel an older client does not know rides beside a kind it reads, also before the workspace registers its panels', () => {
        const registered = panelRegistry.all();
        panelRegistry.clear();
        try {
            for (const [kind, flag] of [
                ['launches', 'launchesPanel'],
                ['databases', 'databasesPanel'],
                ['output', 'outputPanel']
            ] as const) {
                const open: PanelsState = { ...defaults, panel: { open: true, kind } };
                expect(serializePanels(open)).toMatchObject({ panel: { open: true, kind: 'files' }, [flag]: true });
                expect(parsePanels({ panel: { open: true, kind: 'files' }, [flag]: true }, defaults).panel).toEqual({ open: true, kind });
            }
            expect(serializePanels({ ...defaults, panel: { open: true, kind: 'problems' } }).panel).toEqual({ open: false, kind: 'files' });
        } finally {
            panelRegistry.add(...registered);
        }
    });

    test('the strip keeps the order of every kind, and a client from before it reads the file tabs alone', () => {
        const stored = serializePanels(full);
        expect(stored.strip?.map((tab) => (tab as { kind: string }).kind)).toEqual(['file', 'file', 'table', 'file', 'table', 'file', 'structure', 'designer']);
        expect(stored.tabs?.map((tab) => tab.path)).toEqual([
            '/repo/readme.md',
            '/repo/src/main.ts',
            '/repo/src/main.ts',
            '/repo/.ruimte/private/consoles/shop 1.sql'
        ]);
        expect(stored.strip?.[2]).toEqual({ kind: 'table', id: 't1', pinned: true, connectionId: 'shop', schema: 'shop', table: 'orders', tableKind: 'table' });
        expect(stored).not.toHaveProperty('databases');
    });

    test('a tab of a kind this release does not know is dropped alone, and so is a second tab under one key', () => {
        const parsed = parsePanels(
            {
                strip: [
                    { kind: 'chart', id: 'a', pinned: false, connectionId: 'shop', schema: 'main' },
                    { kind: 'table', id: 'b', pinned: false, connectionId: 'shop', schema: 'main', table: 'orders' },
                    { kind: 'file', path: '/repo/a.ts', pinned: false },
                    { kind: 'file', path: '/repo/a.ts', pinned: true },
                    'nonsense',
                    { kind: 'table', id: 'c', pinned: false, connectionId: 'shop', schema: 'main' }
                ],
                activeTab: 'database:a'
            },
            defaults
        );
        expect(parsed.tabs).toEqual([
            { key: 'database:b', kind: 'table', pinned: false, connectionId: 'shop', schema: 'main', table: 'orders' },
            { key: '/repo/a.ts', path: '/repo/a.ts', pinned: false }
        ]);
        expect(parsed.active).toBe('database:b');
    });

    test('the tabs of the databases cell of an earlier release join the file tabs once, without their consoles', () => {
        const parsed = parsePanels(
            {
                tabs: [{ path: '/repo/a.ts', pinned: false }],
                activeTab: '/repo/a.ts',
                databases: {
                    tabs: [
                        { id: 't1', kind: 'table', connectionId: 'shop', schema: 'shop', table: 'customers', where: '`id` = 3' },
                        { id: 't2', kind: 'console', connectionId: 'shop', schema: 'shop', sql: 'SELECT 1', number: 2 },
                        { id: 't3', kind: 'structure', connectionId: 'shop', schema: 'shop', table: 'orders' },
                        { id: 't4', kind: 'designer', connectionId: 'shop', schema: 'shop' }
                    ],
                    activeTab: 't2'
                }
            },
            defaults
        );
        expect(parsed.tabs).toEqual([
            { key: '/repo/a.ts', path: '/repo/a.ts', pinned: false },
            { key: 'database:t1', kind: 'table', pinned: false, connectionId: 'shop', schema: 'shop', table: 'customers', where: '`id` = 3' },
            { key: 'database:t3', kind: 'structure', pinned: false, connectionId: 'shop', schema: 'shop', table: 'orders' },
            { key: 'database:t4', kind: 'designer', pinned: false, connectionId: 'shop', schema: 'shop' }
        ]);
        expect(parsed.active).toBe('/repo/a.ts');
        // Once the strip is written, the old list is not read again.
        const written = serializePanels(parsed);
        expect(parsePanels({ ...written, databases: { tabs: [{ id: 't9', kind: 'designer', connectionId: 'shop', schema: 'shop' }] } }, defaults).tabs).toEqual(
            parsed.tabs
        );
    });

    test('the problems and Voice Control panels are for this session only, so the file stores them as closed', () => {
        for (const kind of ['problems', 'voice'] as const) {
            const state: PanelsState = { ...defaults, panel: { open: true, kind } };
            expect(serializePanels(state).panel).toEqual({ open: false, kind: 'files' });
        }
    });

    test('what nobody changed stays out of the file, and a width that makes no sense is ignored', () => {
        const stored = serializePanels(defaults);
        expect(stored.git?.hiddenRepos).toBeUndefined();
        expect(stored).not.toHaveProperty('panelWidth');
        expect(stored).not.toHaveProperty('launchesPanel');
        expect(stored).not.toHaveProperty('sidebarExpanded');
        expect(stored).not.toHaveProperty('favicons');
        expect(parsePanels({ panelWidth: 0 }, defaults)).toMatchObject({ panelWidth: null });
    });

    test('an active tab that is not open is not what the viewer points at', () => {
        expect(parsePanels({ tabs: [{ path: 'a', pinned: false }], activeTab: 'b' }, defaults).active).toBe('a');
        expect(parsePanels({ tabs: [], activeTab: 'b' }, defaults).active).toBeNull();
    });

    test('a file and its diff are two tabs of one path, and a file without a scope opens on the default', () => {
        const parsed = parsePanels(
            {
                tabs: [
                    { path: 'a', pinned: false },
                    { path: 'a', pinned: false, view: { kind: 'diff', cwd: '/repo', scope: 'base', staged: true } }
                ]
            },
            defaults
        );
        expect(parsed.tabs.map((tab) => tab.key)).toEqual(['a', 'diff:a']);
        expect(parsed.gitScope).toBe('worktree');
    });

    test('the daemon takes what is serialized, and a file from before the panels still parses', () => {
        const local = { activeViewId: 'main', views: {}, panels: serializePanels(full) };
        expect(ProjectLocalSchema.parse(local)).toEqual(local);
        expect(ProjectLocalSchema.parse({ activeViewId: null, views: {} }).panels).toBeUndefined();
    });
});

describe('an extension panel', () => {
    const extension: PanelsState = { ...defaults, panel: { open: true, kind: 'extension:acme.builds/panel' } };

    test('stays beside a kind an older client knows, and comes back', () => {
        const stored = serializePanels(extension);

        expect(stored).toMatchObject({ panel: { open: true, kind: 'files' }, extensionPanel: 'extension:acme.builds/panel' });
        expect(parsePanels(stored, defaults).panel).toEqual(extension.panel);
    });
});

describe('stripOf', () => {
    test('names the loose views in the order they were opened, and the one that was in front', () => {
        const stored = serializePanels(full);
        const strip = stripOf(stored);
        expect(strip.keys).toEqual(full.tabs.map((tab) => tab.key));
        expect(strip.active).toBe(full.active);
    });

    test('falls back to the first view when the one in front is gone, and is empty for a file without panels', () => {
        expect(stripOf({ tabs: [{ path: '/a', pinned: false }], activeTab: '/missing' }).active).toBe('/a');
        expect(stripOf(undefined)).toEqual({ keys: [], active: null });
    });
});

describe('serializePanels with tabs of this session only', () => {
    const session: PanelsState['tabs'] = [
        { key: 'compare:one', kind: 'compare', cwd: '/repo', from: 'main', to: 'topic', mode: 'tips', pinned: true, refresh: 0 },
        { key: 'snapshot:one', kind: 'snapshot', cwd: '/repo', commit: 'a'.repeat(40), branch: 'topic', path: 'readme.md', pinned: false }
    ];

    test('leaves neither the tabs nor their place in front in the local file', () => {
        const stored = serializePanels({ ...defaults, tabs: [...session, full.tabs[0]!], active: 'compare:one' });

        expect(stored.tabs).toEqual([{ path: '/repo/readme.md', pinned: true }]);
        expect(stored.strip).toHaveLength(1);
        expect(stored.activeTab).toBe('/repo/readme.md');
        expect(JSON.stringify(stored)).not.toContain('compare:');
        expect(JSON.stringify(stored)).not.toContain('snapshot:');
    });

    test('writes no tab at all when only those are open', () => {
        expect(serializePanels({ ...defaults, tabs: session, active: 'snapshot:one' })).toMatchObject({ tabs: [], strip: [], activeTab: null });
    });
});
