import { afterEach, describe, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { mount, type Mounted } from '../../testing/dom';
import { ChatThread } from './ChatThread';

const base = { createdAt: 1, turnId: 'turn-1' };

function said(id: string, text: string): ChatItem {
    return { ...base, id, kind: 'assistant', text, streaming: false };
}

let mounted: Mounted | null = null;

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
});

async function drawn(items: ChatItem[], plans: string[] = []): Promise<HTMLElement> {
    mounted = mount();
    await mounted.render(<ChatThread document={{ plans, items }} path="/work/a/chat.md" />);

    return mounted.host;
}

describe('a chat drawn for an export', () => {
    test('draws messages, the one line of each row and a question with its answer, and no id or thinking', async () => {
        const host = await drawn([
            { ...base, id: 'ask', kind: 'user', text: 'Clean up the build.' },
            { ...base, id: 'think', kind: 'thinking', text: 'Thinking it over.', streaming: false, endedAt: 1 },
            {
                ...base,
                id: 'list',
                kind: 'tool',
                toolUseId: 'toolu_list',
                name: 'Bash',
                input: { command: 'ls -la\n  dist' },
                output: null,
                state: 'done',
                parentToolUseId: null
            },
            {
                ...base,
                id: 'helper',
                kind: 'subagent',
                toolUseId: 'toolu_helper',
                description: 'Find *dead* code',
                subagentType: null,
                prompt: null,
                background: false,
                status: 'done',
                startedAt: 1,
                finishedAt: 2,
                summary: null,
                result: null,
                usage: null,
                lastTool: null,
                itemsTruncated: false
            },
            {
                ...base,
                id: 'which',
                kind: 'question',
                requestId: 'request-7',
                questions: [{ id: 'q1', header: 'Cache', question: 'Which cache stays?', choices: [], multiSelect: false }],
                answers: { q1: 'The bun cache' },
                state: 'answered'
            },
            said('done', 'Done. **Two** files went.')
        ]);

        expect([...host.querySelectorAll('[data-chat-row]')].map((row) => row.textContent)).toEqual(['Bash ls -la dist', 'Sub-agent Find *dead* code']);
        expect(host.querySelector('dt')?.textContent).toBe('Which cache stays?');
        expect(host.querySelector('dd')?.textContent).toBe('The bun cache');
        expect(host.querySelector('strong')?.textContent).toBe('Two');
        expect(host.textContent).not.toMatch(/Thinking it over|toolu_|request-7/);
    });

    test('keeps every word and line break of a message, HTML as text too', async () => {
        const host = await drawn([
            { ...base, id: 'ask', kind: 'user', text: 'Use <Button> here\nand not <a> there' },
            said('reply', 'The <Dialog> goes, `main.ts` stays.')
        ]);
        const asked = host.querySelector('[data-chat-message="user"]');

        expect(asked?.textContent).toContain('Use <Button> here');
        expect(asked?.textContent).toContain('and not <a> there');
        expect(asked?.querySelector('br')).not.toBeNull();
        expect(host.textContent).toContain('The <Dialog> goes, main.ts stays.');
    });

    test('names the attachments of a message, also of one without text', async () => {
        const host = await drawn([
            { ...base, id: 'ask', kind: 'user', text: '', attachments: [{ id: 'one', name: 'invoice.pdf', mime: 'application/pdf', size: 12, path: '' }] }
        ]);

        expect(host.querySelector('[data-chat-message="user"]')?.textContent).toBe('invoice.pdf');
    });

    test('draws the name of a view an agent points at without a link that leads nowhere', async () => {
        const host = await drawn([said('reply', 'See [Board](#view-1) and [the site](https://ruimte.app).')]);

        expect(host.textContent).toContain('See Board and the site.');
        expect([...host.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['https://ruimte.app']);
    });
});
