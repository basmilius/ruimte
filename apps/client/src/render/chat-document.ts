import { toolSummary } from '@adecore/agents-react/chat';
import { absoluteOf, type ProjectNode, type ReadRequestMap } from '@ruimte/contracts';
import type { KindExportRequest } from '@/registry/export-kinds';
import { RenderError } from '@/render-port/render-port';
import { endpointOfNode } from '@/state/keys';
import { transportFor } from '@/transport';
import type { Transport } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { FILE_PADDING, staged } from './export-kinds';

/*
 * A chat drawn as its thread draws it: what the person and the agent wrote as markdown, each tool call as the one line of
 * its row, the label and what it is about (`toolSummary`, the thread's own), a question with its answer and a sub-agent
 * as the line of its row. No id, output or usage of the thread is drawn.
 */

/* Where the one line of a row is cut; a row on a wide screen cuts it about here. */
const SUMMARY_MAX = 160;

const MARKDOWN_PUNCTUATION = /[\\`*_[\]<>!|~#]/g;

function escaped(text: string): string {
    return text.replace(MARKDOWN_PUNCTUATION, '\\$&');
}

function oneLine(text: string): string {
    const line = text.replace(/\s+/g, ' ').trim();

    return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line;
}

/* Code in a run of backticks longer than any inside it, so a command with backticks of its own stays one span. */
function inlineCode(text: string): string {
    const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (run) => run[0].length));
    const ticks = '`'.repeat(longest + 1);
    const padded = text.startsWith('`') || text.endsWith('`') ? ` ${text} ` : text;

    return `${ticks}${padded}${ticks}`;
}

/* What a person wrote, set apart from the agent's answers as their bubble is. */
function quoted(text: string): string {
    return text
        .split('\n')
        .map((line) => (line === '' ? '>' : `> ${line}`))
        .join('\n');
}

/* One item as a block of markdown, and whether it is a row, which a run of rows draws as one list. */
type ChatDocument = ReadRequestMap['extension.chatDocument']['result'];

function blockOf(item: ChatDocument['items'][number]): { text: string; row: boolean } | null {
    switch (item.kind) {
        case 'user':
            return { text: quoted(item.text), row: false };
        case 'assistant':
            return item.text.trim() === '' ? null : { text: item.text, row: false };
        case 'tool': {
            const summary = oneLine(toolSummary(item.name, item.input));

            return { text: `- **${escaped(item.name)}**${summary === '' ? '' : ` ${inlineCode(summary)}`}`, row: true };
        }
        case 'subagent': {
            const title = oneLine(item.description || item.subagentType || '');

            return { text: `- **Sub-agent**${title === '' ? '' : ` ${escaped(title)}`}`, row: true };
        }
        case 'question': {
            const asked = item.questions.map((question) => {
                const answer = item.answers?.[question.id];

                return `**${escaped(oneLine(question.question))}**${answer === undefined ? '' : `\n\n${quoted(answer)}`}`;
            });

            return { text: asked.join('\n\n'), row: false };
        }
        case 'note':
            return { text: item.text, row: false };
        default:
            return null;
    }
}

/* The markdown of a chat for an export: its plans first, then its thread. */
export function chatMarkdown(document: ChatDocument): string {
    const blocks = document.items.flatMap((item) => blockOf(item) ?? []);
    const thread = blocks.map((block, i) => (i === 0 ? '' : block.row && blocks[i - 1]?.row === true ? '\n' : '\n\n') + block.text).join('');

    return [...document.plans.map((plan) => plan.trim()), thread].filter((part) => part !== '').join('\n\n');
}

/*
 * The link to the machine a chat runs on: the one the call began on, or for a chat node on another machine that one's,
 * while this window is connected to it.
 */
function chatLink(request: KindExportRequest, node: ProjectNode | null): Pick<Transport, 'request' | 'connection'> {
    const endpointId = node === null ? request.endpointId : endpointOfNode(node, request.endpointId);

    if (endpointId === request.endpointId) {
        return request.link;
    }

    const link = transportFor(endpointId);

    if (link === null || link.status !== 'open') {
        throw new RenderError('unavailable', 'This chat runs on another machine, which this window is not connected to');
    }

    return link;
}

/*
 * A chat's thread as the machine of the chat keeps it (`extension.chatDocument`), never what a view of it has drawn: a
 * thread on screen holds only the turns in sight. With `tail`, its last items alone. A machine from before that request
 * answers `unavailable`.
 */
export async function readChatMarkdown(request: KindExportRequest, node: ProjectNode | null, chatId: string, tail?: number): Promise<string> {
    const link = chatLink(request, node);

    if (!machineAnswers(link.connection, 'extension.chatDocument')) {
        throw new RenderError('unavailable', 'The machine of this chat cannot read it for an export; update Ruimte there');
    }

    return chatMarkdown(await link.request('extension.chatDocument', { chatId, ...(tail === undefined ? {} : { tail }) }));
}

/* What `chatExportKind` runs: a chat node or a chat view of its own, drawn as the markdown of its thread. */
export async function exportChat(request: KindExportRequest): Promise<Uint8Array> {
    const { subject } = request;

    if (subject.from === 'nodes') {
        throw new RenderError('unavailable', 'Some nodes render as a canvas, never as a chat');
    }

    const node = subject.from === 'node' ? subject.node : null;
    const text = await readChatMarkdown(request, node, subject.from === 'node' ? subject.node.id : subject.view.id);
    const title = subject.from === 'node' ? subject.node.title : subject.view.name;

    request.between();

    // Its links count from the project folder, where the chat works.
    return staged(request, { kind: 'markdown', text, path: absoluteOf(request.within, 'chat.md'), foreign: 'placeholder' }, title || undefined, {
        padding: FILE_PADDING
    });
}
