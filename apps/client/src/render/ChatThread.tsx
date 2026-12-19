import { toolSummary } from '@adecore/agents-react/chat';
import { FileLinkContext, Markdown } from '@adecore/agents-react/chat/ui';
import type { ComponentProps } from 'react';
import { DOCUMENT_COMPONENTS } from '@/files/FileMarkdown';
import { dirnameOf } from '@/paths/file-path';
import type { ChatDocument } from '@/render-port/render-port';

/*
 * A chat drawn as its thread draws it, from the items alone: the thread on screen is virtualized and holds its menus and
 * buttons, which no document has. Its text is drawn as a message and never as a file, which would read `<Button>` as HTML
 * and leave it out, and run the lines a person broke together.
 */

type Item = ChatDocument['items'][number];

/* A name an agent gave a view or a chat, `[Name](#id)`, leads nowhere outside Ruimte, so only the name is drawn. */
function ThreadLink({ href, children }: ComponentProps<'a'>) {
    return href === undefined || href.startsWith('#') ? <span>{children}</span> : <a href={href}>{children}</a>;
}

const THREAD_COMPONENTS = { ...DOCUMENT_COMPONENTS, a: ThreadLink };

function ThreadText({ text, breaks = false }: { text: string; breaks?: boolean }) {
    return <Markdown text={text} breaks={breaks} fileLinks={false} componentOverrides={THREAD_COMPONENTS} />;
}

function Row({ label, detail }: { label: string; detail: string }) {
    return (
        <p data-chat-row="" className="text-sm wrap-anywhere text-text-muted">
            <span className="font-medium">{label}</span>
            {detail === '' ? null : ` ${detail}`}
        </p>
    );
}

function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function UserMessage({ item }: { item: Extract<Item, { kind: 'user' }> }) {
    const attachments = item.attachments ?? [];

    return (
        <div data-chat-message="user" className="ml-auto flex w-fit max-w-[80%] flex-col gap-2 rounded-2xl bg-surface-active px-3.5 py-2.5 wrap-anywhere">
            {attachments.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 text-xs text-text-muted">
                    {attachments.map((attachment) => (
                        <li key={attachment.id} className="rounded-sm border border-border px-1.5 py-0.5">
                            {attachment.name}
                        </li>
                    ))}
                </ul>
            )}
            {item.text.trim() === '' ? null : <ThreadText text={item.text} breaks />}
        </div>
    );
}

function Question({ item }: { item: Extract<Item, { kind: 'question' }> }) {
    return (
        <dl className="flex flex-col gap-2 text-sm">
            {item.questions.map((question) => (
                <div key={question.id}>
                    <dt className="font-medium">{question.question}</dt>
                    {item.answers?.[question.id] === undefined ? null : <dd className="whitespace-pre-wrap text-text-muted">{item.answers[question.id]}</dd>}
                </div>
            ))}
        </dl>
    );
}

function isRow(item: Item): boolean {
    return item.kind === 'tool' || item.kind === 'subagent';
}

function ThreadItem({ item }: { item: Item }) {
    switch (item.kind) {
        case 'user':
            return <UserMessage item={item} />;
        case 'assistant':
            return <ThreadText text={item.text} />;
        case 'tool':
            return <Row label={item.name} detail={oneLine(toolSummary(item.name, item.input))} />;
        case 'subagent':
            return <Row label="Sub-agent" detail={oneLine(item.description || item.subagentType || '')} />;
        case 'question':
            return <Question item={item} />;
        case 'note':
            return <p className="text-sm whitespace-pre-wrap text-text-muted">{item.text}</p>;
        default:
            return null;
    }
}

/* The plans of a chat first, then its thread; the rows of work in a run stand together, as they do on screen. */
export function ChatThread({ document, path }: { document: ChatDocument; path: string }) {
    return (
        // Links and pictures count from the project folder, where the chat works.
        <FileLinkContext.Provider value={dirnameOf(path)}>
            {document.plans.map((plan, i) => (
                <div key={i} className="mb-4">
                    <ThreadText text={plan} />
                </div>
            ))}
            {document.items.map((item, i) => {
                const previous = document.items[i - 1];

                return (
                    <div key={item.id} className={previous === undefined ? undefined : isRow(item) && isRow(previous) ? 'mt-1' : 'mt-4'}>
                        <ThreadItem item={item} />
                    </div>
                );
            })}
        </FileLinkContext.Provider>
    );
}
