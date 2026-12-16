import { describe, expect, test } from 'bun:test';
import {
    EVENT_SCHEMAS,
    REQUEST_SCHEMAS,
    ProjectDocumentSchema,
    isEventType,
    isRequestType,
    parseRequest,
    parseServerFrame,
    resumeCommandFor
} from './index.ts';

describe('envelope', () => {
    test('parse helpers report a readable message instead of throwing', () => {
        const good = parseServerFrame({ type: 'event', event: 'session.list-changed', payload: {} });
        expect(good.ok).toBe(true);
        const bad = parseRequest({ id: 12, type: 'server.hello' });
        expect(bad.ok).toBe(false);
        if (!bad.ok) {
            expect(bad.message).toContain('id');
        }
    });

    test('a new request or event is named <area>.<name> in lowerCamelCase', () => {
        // Names from before the rule; they stay, since a client still sends or hears them.
        const older = [
            'database.agentAccess.changed',
            'database.agentAccess.set',
            'database.connections.changed',
            'database.connections.save',
            'database.snapshot.refresh',
            'git.ref-commit',
            'git.worktree-abort',
            'git.worktree-add',
            'git.worktree-list',
            'git.worktree-merge',
            'git.worktree-remove',
            'language.custom.changed',
            'language.custom.check',
            'language.custom.list',
            'language.custom.remove',
            'language.custom.save',
            'language.document.change',
            'language.document.close',
            'language.document.open',
            'language.edit.answer',
            'language.sql.bind',
            'language.sql.changed',
            'project.save-local',
            'session.list-changed'
        ];
        const names = new Set([...Object.keys(REQUEST_SCHEMAS), ...Object.keys(EVENT_SCHEMAS)]);
        expect([...names].filter((name) => !/^[a-z]+\.[a-z][a-zA-Z]*$/.test(name)).sort()).toEqual(older);
    });
});

describe('chat.send', () => {
    test('needs text or an attachment, and bounds what an attachment can be', () => {
        const { payload } = REQUEST_SCHEMAS['chat.send'];
        const png = { name: 'a.png', mime: 'image/png', data: 'AAAA' };
        expect(payload.safeParse({ chatId: 'c1', text: '', attachments: [png] }).success).toBe(true);
        expect(payload.safeParse({ chatId: 'c1', text: '  ' }).success).toBe(false);
        // Any mime type goes, but an attachment still needs a name, a type and bytes.
        expect(payload.safeParse({ chatId: 'c1', text: 'x', attachments: [{ ...png, mime: 'application/zip' }] }).success).toBe(true);
        expect(payload.safeParse({ chatId: 'c1', text: 'x', attachments: [{ ...png, data: '' }] }).success).toBe(false);
        expect(payload.safeParse({ chatId: 'c1', text: 'x', attachments: Array.from({ length: 9 }, () => png) }).success).toBe(false);
    });
});

describe('session.login', () => {
    test('refuses a kind or an account that is no identifier, since both end up in paths', () => {
        const { payload } = REQUEST_SCHEMAS['session.login'];
        expect(payload.safeParse({ sessionId: 'login-1', kind: 'codex', account: 'codex_work', cols: 80, rows: 24 }).success).toBe(true);
        expect(payload.safeParse({ sessionId: 'login-1', kind: 'Vim!', cols: 80, rows: 24 }).success).toBe(false);
        expect(payload.safeParse({ sessionId: 'login-1', kind: 'claude', account: '~/.claude', cols: 80, rows: 24 }).success).toBe(false);
    });
});

describe('browser.status', () => {
    test('takes a favicon only as a data URL, so no client fetches one from the page', () => {
        const status = { browserId: 'b1', url: 'http://localhost:3000', title: 'Local', loading: false, canGoBack: false, canGoForward: false, error: null };
        expect(EVENT_SCHEMAS['browser.status'].safeParse({ ...status, favicon: 'data:image/png;base64,AQID' }).success).toBe(true);
        expect(EVENT_SCHEMAS['browser.status'].safeParse({ ...status, favicon: 'http://localhost:3000/favicon.png' }).success).toBe(false);
    });
});

describe('type guards', () => {
    test('only know the table entries', () => {
        expect(isRequestType('session.attach')).toBe(true);
        expect(isRequestType('toString')).toBe(false);
        expect(isEventType('session.exit')).toBe(true);
        expect(isEventType('constructor')).toBe(false);
    });
});

describe('resumeCommandFor', () => {
    test('quotes the id and puts the flags where the template asks for them', () => {
        expect(resumeCommandFor('claude {flags} --resume {id}', 'abc-123')).toBe("claude --resume 'abc-123'");
        expect(resumeCommandFor('claude {flags} --resume {id}', 'abc-123', ['--permission-mode', 'acceptEdits'])).toBe(
            "claude --permission-mode acceptEdits --resume 'abc-123'"
        );
        expect(resumeCommandFor('codex resume {flags} {id}', "a'b", ['--sandbox', 'danger-full-access'])).toBe(
            "codex resume --sandbox danger-full-access 'a'\\''b'"
        );
        // The id is not always a word of its own, and a template may want no flags at all.
        expect(resumeCommandFor('copilot --resume={id}', 'abc-123', ['--ignored'])).toBe("copilot --resume='abc-123'");
    });
});

describe('project icons', () => {
    const view = { kind: 'canvas', id: 'main', name: 'Canvas', nodes: [], texts: [], edges: [] };
    const document = (views: unknown[], extra: object = {}) =>
        ProjectDocumentSchema.safeParse({ version: 3, rev: 1, name: 'p', color: 'violet', views, ...extra });

    test('a view keeps a Lucide name a newer Ruimte offers, and refuses an emoji or an image', () => {
        const later = document([{ ...view, icon: { kind: 'lucide', value: 'unicorn' } }]);
        expect(later.success && later.data.views[0]!.kind === 'canvas' && later.data.views[0]!.icon).toEqual({ kind: 'lucide', value: 'unicorn' });
        expect(document([{ ...view, icon: { kind: 'emoji', value: '\u{1f680}' } }]).success).toBe(false);
        expect(document([{ ...view, icon: { kind: 'image', value: '.ruimte/icon.svg', version: '1' } }]).success).toBe(false);
        // A divider has no room for a mark, so a mark in the file is a key it does not know and carries along.
        const withSeparator = document([view, { kind: 'separator', id: 's1', icon: { kind: 'lucide', value: 'rocket' } }]);
        expect(withSeparator.success && withSeparator.data.views[1]).toEqual({
            kind: 'separator',
            id: 's1',
            icon: { kind: 'lucide', value: 'rocket' }
        } as never);
    });

    test('the shared file never takes an image blob as the project icon', () => {
        expect(document([view], { icon: { kind: 'lucide', value: 'rocket' } }).success).toBe(true);
        expect(document([view], { icon: { kind: 'image', value: 'data:image/png;base64,AA' } }).success).toBe(false);
    });

    test('a project list with a name a newer machine picked parses and wears the initial instead', () => {
        const summary = { projectId: 'p1', name: 'ruimte', color: '#7c74ff', folder: '/repo', lastOpenedAt: 1, available: true, nameSource: 'folder' };
        const result = REQUEST_SCHEMAS['project.list'].result.parse({
            projects: [
                { ...summary, icon: { kind: 'lucide', value: 'a-name-from-later' } },
                { ...summary, projectId: 'p2', icon: { kind: 'lucide', value: 'rocket' } }
            ]
        });
        expect(result.projects.map((project) => project.icon)).toEqual([
            { kind: 'initial', value: 'R' },
            { kind: 'lucide', value: 'rocket' }
        ]);
    });
});
