import { describe, expect, test } from 'bun:test';
import { lookRunOf, matchCommandLook, summarizeGroup } from '@adecore/agents-react/chat';
import type { ChatToolItem } from '@ruimte/contracts';
import { RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS, sentByNotify, sentByNotifyTool, tasksOpenedBy } from '@/chat/ruimte-command-look';

/* A call as its line reads: the label after "Ruimte", the detail, and what else the line ran. */
function line(command: string): [string, string, readonly string[], number] | null {
    const run = matchCommandLook(command, RUIMTE_COMMAND_LOOKS);
    return run === null ? null : [run.match.label, run.detail, run.others, run.more];
}

function call(id: string, command: string): ChatToolItem {
    return {
        id,
        kind: 'tool',
        createdAt: 1,
        turnId: null,
        toolUseId: id,
        name: 'Bash',
        input: { command },
        output: '',
        state: 'done',
        parentToolUseId: null
    } as ChatToolItem;
}

describe('a ruimte-context call', () => {
    test('reads as the part of Ruimte its verb works on, from the word that says what it does', () => {
        expect(line('ruimte-context computer menu "Ruimte Dev" "File > New View" --wait 5')).toEqual([
            'Computer Use',
            'menu "Ruimte Dev" "File > New View" --wait 5',
            [],
            0
        ]);
        expect(line('ruimte-context node new note --view main --title "Open punten" && ruimte-context link new a b --view main')).toEqual([
            'Canvas',
            'node new note --view main --title "Open punten"',
            [],
            1
        ]);
    });

    test('a verb this client does not know reads as Ruimte alone, and no verb as Context', () => {
        expect(line('ruimte-context teleport --to mars')).toEqual(['', 'teleport --to mars', [], 0]);
        expect(line('ruimte-context')).toEqual(['Context', '', [], 0]);
    });

    test('a long prompt is cut so the options after it stay, and SQL is SQL', () => {
        const prompt = 'The tokenizer drops a trailing heredoc marker when the line ends in a comment';
        expect(line(`ruimte-context agent codex --task "Fix the lexer" --prompt "${prompt}" --view Werk`)?.[1]).toBe(
            `codex --task "Fix the lexer" --prompt "${prompt.slice(0, 40)}…" --view Werk`
        );
        const run = matchCommandLook(`ruimte-context database query --connection local --sql "SELECT id FROM users"`, RUIMTE_COMMAND_LOOKS)!;
        expect(run.code.map(({ start, end, language }) => [language, run.detail.slice(start, end)])).toEqual([['sql', 'SELECT id FROM users']]);
    });
});

describe('a notify call as the message it sent', () => {
    const NOTIFY = ['notify', 'chat-b', '--text', 'hello'];

    const sent = (output: string | null, state: 'running' | 'done' | 'error' = 'done', args: readonly string[] = NOTIFY, heredoc: string | null = null) =>
        sentByNotify({ args, heredoc, state, output });

    test('reads how it went from the first line, with the name the target had', () => {
        expect(sent('notified\tchat-b\tnow\tdetail\tLead')).toEqual({ to: 'chat-b', text: 'hello', state: 'delivered', title: 'Lead' });
        expect(sent('notified\tchat-b\twaiting\tdetail')).toEqual({ to: 'chat-b', text: 'hello', state: 'waiting' });
        expect(sent(null, 'running')).toEqual({ to: 'chat-b', text: 'hello', state: 'sending' });
    });

    test('a refusal says why, an unknown one or an error without one only that it failed', () => {
        expect(sent('Exit code 3\nrefused\tnot-an-agent\tmessage', 'error')).toMatchObject({ state: 'failed', reason: 'That runs no agent' });
        expect(sent('refused\tsomething-new\tmessage', 'error')).toEqual({ to: 'chat-b', text: 'hello', state: 'failed' });
        expect(sent('command not found', 'error')).toEqual({ to: 'chat-b', text: 'hello', state: 'failed' });
    });

    test('a finished call that says neither stays a tool line', () => {
        expect(sent('')).toBeNull();
    });

    test('reads the escapes the machine reads, and takes stdin as it is', () => {
        expect(sent('notified\tchat-b\tnow\td', 'done', ['notify', 'chat-b', '--text', 'a\\nb'])?.text).toBe('a\nb');
        expect(sent('notified\tchat-b\tnow\td', 'done', ['notify', 'chat-b', '--text', '-'], 'a\\nb\n')?.text).toBe('a\\nb\n');
        expect(sent('', 'running', ['notify', 'chat-b', '--text', '-'])).toBeNull();
    });

    test('another project is said on the chip, under its id', () => {
        expect(sent('notified\tchat-b\tnow\td', 'done', ['notify', 'chat-b', '--text', 'hi', '--project', 'site'])).toMatchObject({
            title: 'In another project',
            hint: 'site'
        });
        expect(sent('notified\tchat-b\tnow\td\tLead', 'done', ['notify', 'chat-b', '--text=hi', '--project=site'])).toMatchObject({
            title: 'Lead',
            hint: 'site'
        });
    });

    test('anything but one id and its text stays a tool line', () => {
        expect(sent('', 'running', ['notify', 'a', 'b', '--text', 'hi'])).toBeNull();
        expect(sent('', 'running', ['notify', 'chat-b'])).toBeNull();
        expect(sent('', 'running', ['notify', 'chat-b', '--text', 'hi', '--view', 'main'])).toBeNull();
        expect(sent('', 'running', ['answer', 'chat-b', '--text', 'hi'])).toBeNull();
    });
});

function mcp(id: string, name: string, input: Record<string, unknown>, output: string | null = '', state: ChatToolItem['state'] = 'done'): ChatToolItem {
    return { ...call(id, ''), name, input, output, state };
}

/* A call of the MCP server as its line reads: the label after "Ruimte" and the detail. */
function toolLine(item: ChatToolItem): [string, string] | null {
    const run = lookRunOf(item, RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS);
    return run === null ? null : [run.label, run.detail];
}

describe('a tool of the MCP server', () => {
    test('reads as the part of Ruimte it works on, from where its command started the detail', () => {
        expect(toolLine(mcp('1', 'mcp__ruimte__node_new', { kind: 'note', title: 'Open punten' }))).toEqual([
            'Canvas',
            'node new kind=note title="Open punten"'
        ]);
        expect(toolLine(mcp('1', 'ruimte/device_shot', { device: 'iphone' }))).toEqual(['Device', 'shot device=iphone']);
        expect(toolLine(mcp('1', 'mcp__ruimte__task_done', { result: 'Done' }))).toEqual(['Task', 'task done result=Done']);
        expect(toolLine(mcp('1', 'mcp__ruimte__launch_list', {}))).toEqual(['Launches', 'list']);
        // A toolkit this client does not know keeps the line the CLI drew.
        expect(toolLine(mcp('1', 'mcp__ruimte__teleport', {}))).toBeNull();
    });

    test('a run of one part reads as using it, mixed with ruimte-context calls of that part too', () => {
        expect(summarizeGroup([mcp('1', 'mcp__ruimte__node_new', {}), mcp('2', 'mcp__ruimte__link_new', {})], RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS)).toBe(
            'Used Ruimte Canvas 2 times'
        );
        expect(summarizeGroup([mcp('1', 'mcp__ruimte__node_new', {}), mcp('2', 'mcp__ruimte__device_list', {})], RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS)).toBe(
            'Used Ruimte 2 times'
        );
        expect(summarizeGroup([mcp('1', 'mcp__ruimte__tool_list', {}), mcp('2', 'mcp__ruimte__tool_run', {})], RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS)).toBe(
            'Used Ruimte Extension tools 2 times'
        );
    });
});

describe('a notify tool call as the message it sent', () => {
    const sent = (output: string | null, state: ChatToolItem['state'] = 'done', input: Record<string, unknown> = { id: 'chat-b', text: 'a\\nb' }) =>
        sentByNotifyTool({ tool: 'notify', input, state, output });

    test('takes the text as it is and reads how it went', () => {
        expect(sent('notified\tchat-b\tnow\tdetail\tLead')).toEqual({ to: 'chat-b', text: 'a\\nb', state: 'delivered', title: 'Lead' });
        expect(sent(null, 'running')).toEqual({ to: 'chat-b', text: 'a\\nb', state: 'sending' });
        expect(sent('notified\tchat-b\tnow\td', 'done', { id: 'chat-b', text: 'hi', project: 'site' })).toMatchObject({
            title: 'In another project',
            hint: 'site'
        });
    });

    test('a refusal of the server says why', () => {
        expect(sent('refused self-notify: you cannot notify yourself', 'error')).toMatchObject({ state: 'failed', reason: 'That is this chat itself' });
        expect(sent('The tool failed: boom', 'error')).toEqual({ to: 'chat-b', text: 'a\\nb', state: 'failed' });
    });

    test('anything but an id and a text stays a tool line', () => {
        expect(sent('', 'running', { text: 'hi' })).toBeNull();
        expect(sent('', 'running', { id: 'chat-b', text: '' })).toBeNull();
        expect(sentByNotifyTool({ tool: 'alert', input: { id: 'chat-b', text: 'hi' }, state: 'running', output: null })).toBeNull();
    });
});

describe('the tasks a call opened', () => {
    const opened = (tool: string, lines: string[], input: Record<string, unknown> = {}) =>
        tasksOpenedBy({ tool, input, state: 'done', output: lines.join('\n') });

    test('are read from the answers of the tools that give one', () => {
        expect(opened('agent_start', ['chat-a\tchat\tmain\tclaude\tedge-1\ttask-1', 'reads\tedge-2\tnote-1\tchat-a', 'next\tEnd your turn'])).toEqual([
            'task-1'
        ]);
        expect(
            opened('agent_team', [
                'group-1\tgroup\tReviews\tmain\t-\t-',
                'chat-a\tchat\tParser\tmain\tclaude\tedge-1\ttask-1',
                'terminal-b\tterminal\tRouter\tmain\tcodex\t-\ttask-2',
                'next\tEnd your turn'
            ])
        ).toEqual(['task-1', 'task-2']);
        expect(opened('task_new', ['task\ttask-3\tchat-a\tnow', 'next\tEnd your turn'])).toEqual(['task-3']);
    });

    test('are none for an agent without a task, a preview, a refusal and any other tool', () => {
        expect(opened('agent_start', ['chat-a\tchat\tmain\tclaude\tedge-1'])).toBeNull();
        expect(opened('agent_team', ['chat-a\tchat\tParser\tmain\tclaude\tedge-1'])).toBeNull();
        expect(opened('agent_start', ['dry-run\tchat\tmain\tclaude\tchat-lead -> chat-a\t<new task>'], { dry_run: true })).toBeNull();
        expect(opened('agent_start', ['refused too-many-open: close one first'])).toBeNull();
        expect(opened('task_list', ['task-1\topen\tchat-a'])).toBeNull();
        expect(tasksOpenedBy({ tool: 'agent_start', input: {}, state: 'running', output: null })).toBeNull();
    });

    test('leave the call its line when its answer says what the row of the task does not', () => {
        expect(opened('task_new', ['task\ttask-3\tchat-a\twaiting', 'next\tEnd your turn'])).toBeNull();
        const start = 'chat-a\tchat\tmain\tclaude\tedge-1\ttask-1';
        expect(opened('agent_start', [start, 'design\t/work/atlas/.ruimte/designs/shop\tthe folder its pages go in'])).toBeNull();
        expect(opened('agent_start', [start, 'later\ta line this version does not know'])).toBeNull();
    });

    test('leave the call its line when a file did not arrive in a worktree', () => {
        expect(opened('agent_start', ['chat-a\tchat\tmain\tclaude\tedge-1\ttask-1', 'not-copied\t.env\tpermission denied'])).toBeNull();
    });

    test.each(['chat', 'terminal', 'group'])('leave the call its line when the file that did not arrive is named %s', (path) => {
        const warning = `not-copied\t${path}\tpermission denied`;
        expect(opened('agent_start', ['chat-a\tchat\tmain\tclaude\tedge-1\ttask-1', warning])).toBeNull();
        expect(opened('agent_team', ['chat-a\tchat\tParser\tmain\tclaude\tedge-1\ttask-1', `${warning}\tParser`])).toBeNull();
    });
});
