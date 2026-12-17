import { describe, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { chatMarkdown } from './chat-document';

const base = { createdAt: 1, turnId: 'turn-1' };

const THREAD: ChatItem[] = [
    { ...base, id: 'ask', kind: 'user', text: 'Clean up the build.\n\nKeep the cache.' },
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
        id: 'read',
        kind: 'tool',
        toolUseId: 'toolu_read',
        name: 'Read',
        input: { file_path: 'src/`odd`.ts' },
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
    { ...base, id: 'done', kind: 'assistant', text: 'Done. **Two** files went.', streaming: false }
];

describe('the markdown of a chat for an export', () => {
    test('draws the messages whole, each tool and sub-agent as the one line of its row, a question with its answer, and no id or thinking', () => {
        expect(chatMarkdown({ plans: ['# Ship it\n\n- [x] Build\n'], items: THREAD })).toBe(
            [
                '# Ship it\n\n- [x] Build',
                '> Clean up the build.\n>\n> Keep the cache.',
                '- **Bash** `ls -la dist`\n- **Read** ``src/`odd`.ts``\n- **Sub-agent** Find \\*dead\\* code',
                '**Which cache stays?**\n\n> The bun cache',
                'Done. **Two** files went.'
            ].join('\n\n')
        );
    });
});
