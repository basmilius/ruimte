import { Markdown, UI_RENDERERS, UiBlockFrame, type UiRenderContext, type UiRendererProps } from '@adecore/agents-react/chat/ui';
import { evaluateUiBlock, isUiComponent, UI_CATALOG_VERSION, uiInputValues, type UiBlock, type UiNode, type UiViewNode } from '@adecore/intelligent-ui';
import { ErrorBoundary } from '@adecore/ui';
import { Fragment, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import type { UiBlockLink, UiBlockPort } from './port';
import { UiProse } from './UiProse';
import { useBlockLinks } from './use-block-links';
import { keptBlock, useLiveQueries, writtenIds, type KeptBlock } from './use-live-queries';

const KEPT_BLOCKS = 64;
const kept = new Map<string, KeptBlock>();

/* The inputs and readings of a block by a name of the caller's, so a block that moves on the page keeps what a person set. */
function keptFor(name: string, block: UiBlock): KeptBlock {
    const mine = kept.get(name) ?? keptBlock(block);
    kept.delete(name);
    kept.set(name, mine);

    if (kept.size > KEPT_BLOCKS) {
        kept.delete(kept.keys().next().value!);
    }

    return mine;
}

interface Picked {
    /* One per press; a retry of a press that failed keeps it, since the first may have arrived. */
    requestId: string;
    revision: string;
    choiceId: string;
    /* The inputs it was sent with, as JSON. */
    inputs: string;
    state: 'sending' | 'sent' | 'queued' | 'failed';
}

/* The choice a person made in each block, by the same name. It outlives the view, or a card that folded would offer an answered choice again. */
const usePicked = create<Record<string, Picked>>(() => ({}));

function pick(name: string, picked: Picked): void {
    usePicked.setState(({ [name]: _before, ...others }) => {
        const kept = Object.entries(others).slice(-(KEPT_BLOCKS - 1));

        return { ...Object.fromEntries(kept), [name]: picked };
    }, true);
}

/* How a press ended, unless a later one took its place meanwhile. */
function settle(name: string, requestId: string, state: Picked['state']): void {
    const now = usePicked.getState()[name];

    if (now?.requestId === requestId) {
        pick(name, { ...now, state });
    }
}

/* Parents whose text is a label, read as it is written. */
const LITERAL = new Set(['Tag', 'Choice', 'Item', 'Switch', 'Button', 'Leaf']);
/* Parents that stack what they hold, where words and chips beside each other are one paragraph. */
const STACKS = new Set(['$block', 'Tab', 'Pane', 'Section']);
const INLINE = new Set(['$text', 'Tag', 'Keys', 'File', 'Commit', 'Node', 'Ref', 'Diff']);

/* The texts the agent wrote out. The value of an expression is data, and data is not Markdown. */
function writtenTexts(nodes: readonly UiNode[]): Set<string> {
    return new Set(
        nodes.flatMap((node) => [...(node.type === '$text' && node.expressions.text === undefined ? [node.id] : []), ...writtenTexts(node.children)])
    );
}

function isInline(node: UiViewNode): boolean {
    return INLINE.has(node.type) && node.error === undefined && node.children.length === 0 && !(node.type === 'Diff' && node.props.open === true);
}

/* The whitespace between two tags of the markup, which would be a line of its own. */
function isBlank(node: UiViewNode): boolean {
    return node.type === '$text' && String(node.props.text ?? '').trim() === '';
}

interface NodesProps {
    nodes: readonly UiViewNode[];
    parent: string;
    written: ReadonlySet<string>;
    context: UiRenderContext;
}

function NodeBody({ node, parent, written, context }: Omit<NodesProps, 'nodes'> & { node: UiViewNode }): ReactNode {
    if (node.type === '$text') {
        const text = String(node.props.text ?? '');

        return LITERAL.has(parent) || !written.has(node.sourceId ?? node.id) ? text : <UiProse text={text} openUrl={(url) => context.openUrl?.(url)} />;
    }

    if (!isUiComponent(node.type) || node.error !== undefined) {
        return <Markdown text={node.fallback} fileLinks={false} />;
    }

    const Renderer = UI_RENDERERS[node.type] as ((props: UiRendererProps<Record<string, unknown>>) => ReactNode) | null;

    // The parent draws such a node itself, as a table does its columns.
    if (Renderer === null) {
        return null;
    }

    return (
        <Renderer node={node} context={context}>
            <Nodes nodes={node.children} parent={node.type} written={written} context={context} />
        </Renderer>
    );
}

function Nodes({ nodes, parent, written, context }: NodesProps): ReactNode {
    const draw = (node: UiViewNode): ReactNode => {
        const body = (
            <ErrorBoundary label={node.type} compact resetKeys={[node]}>
                <NodeBody node={node} parent={parent} written={written} context={context} />
            </ErrorBoundary>
        );
        const live = context.liveNode?.(node.id);

        if (live === undefined) {
            return <Fragment key={node.id}>{body}</Fragment>;
        }

        const shape = node.type === '$text' ? 'chat-ui-live-text' : 'chat-ui-live contents';

        return (
            <span key={node.id} className={live === 'stale' ? `${shape} chat-ui-stale` : shape}>
                {body}
            </span>
        );
    };

    if (parent === 'Choices') {
        return [...nodes].sort((a, b) => Number(b.props.primary === true) - Number(a.props.primary === true)).map(draw);
    }

    if (!STACKS.has(parent)) {
        return nodes.map(draw);
    }

    const runs: UiViewNode[][] = [];

    for (const node of nodes) {
        const last = runs.at(-1);

        if (last !== undefined && isInline(node) && isInline(last[0]!)) {
            last.push(node);
        } else {
            runs.push([node]);
        }
    }

    return runs
        .filter((run) => !run.every(isBlank))
        .map((run) =>
            isInline(run[0]!) ? (
                <div key={`run:${run[0]!.id}`} className="wrap-break-word text-text">
                    {run.map(draw)}
                </div>
            ) : (
                draw(run[0]!)
            )
        );
}

interface UiBlockViewProps<Link extends UiBlockLink> {
    block: UiBlock;
    name: string;
    port: UiBlockPort<Link>;
    /* Why the host can be asked nothing now, which closes the choices too; null while it can. */
    closed?: string | null;
}

/*
 * One block outside a chat, on the renderers a chat draws it with. It stands without a border of its own, for
 * a card that has one. `name` is the block's for as long as it is on the page, whatever its revision; a view of
 * another name is another view, so it goes in the `key` too.
 */
export function UiBlockView<Link extends UiBlockLink>({ block, name, port, closed = null }: UiBlockViewProps<Link>) {
    // The state changes in place and only its snapshot says so; compiled, the first evaluation would stay.
    'use no memo';
    const { t } = useTranslation('agent-chat');
    const [mine] = useState(() => keptFor(name, block));
    const { state } = mine;
    const [element, setElement] = useState<HTMLDivElement | null>(null);
    const picked = usePicked((all) => all[name]);
    state.sync(block);
    useSyncExternalStore(
        (listener) => state.subscribe(listener),
        () => state.snapshot()
    );

    const queries = useLiveQueries({ block, kept: mine, port, closed, element });
    const links = useBlockLinks({ block, state, port, reads: queries.reads, online: closed === null, onStale: queries.refresh });
    const evaluation = evaluateUiBlock(block, state);
    const written = writtenTexts(block.nodes);
    const ids = writtenIds(evaluation.nodes);
    const readable = block.catalogVersion === UI_CATALOG_VERSION && (block.nodes.length > 0 || block.diagnostics.length === 0);
    const revision = block.revision ?? '';
    const answer = picked?.revision === revision ? picked : null;

    const choose = (choiceId: string): void => {
        const picks = usePicked.getState()[name];
        const before = picks?.revision === revision ? picks : undefined;

        if (before !== undefined && before.state !== 'failed') {
            return;
        }

        const values = uiInputValues(block, state);
        const inputs = JSON.stringify(values);
        const again = before?.choiceId === choiceId && before.inputs === inputs;
        const requestId = again ? before.requestId : crypto.randomUUID();
        pick(name, { requestId, revision, choiceId, inputs, state: 'sending' });

        void port.choose(choiceId, values, queries.reads, requestId).then(
            (sent) => settle(name, requestId, sent),
            () => {
                settle(name, requestId, 'failed');
                // It may have been refused for readings that no longer hold, and a retry needs newer ones.
                queries.refresh();
            }
        );
    };

    const context: UiRenderContext = {
        scopeId: name,
        chatId: name,
        itemId: name,
        blockId: block.id,
        phase: 'final',
        answer: answer === null || answer.state === 'failed' ? null : { choiceId: answer.choiceId, state: answer.state },
        failedChoiceId: answer?.state === 'failed' ? answer.choiceId : null,
        live: queries.status,
        link: links.link,
        openLink: links.open,
        openUrl: (url) => port.openUrl(url),
        liveNode: (nodeId) => queries.nodeState(ids.get(nodeId) ?? nodeId),
        ...(queries.ready && closed === null ? { onChoose: choose } : { choiceReason: closed ?? queries.status?.reason ?? t('blocks.choice.reading') })
    };

    return (
        <div ref={setElement} className="min-w-0">
            <UiBlockFrame
                nodes={evaluation.nodes}
                phase="final"
                draw={(nodes, parent) => <Nodes nodes={nodes} parent={parent} written={written} context={context} />}
                context={context}
                live={queries.status}
                shownAsText={readable ? null : t('blocks.unreadable')}
                className="rounded-none! border-0! bg-transparent! shadow-none! not-has-[>[id]]:px-3.5 not-has-[>[id]]:pb-3"
            >
                {readable ? undefined : <Markdown text={block.fallback} fileLinks={false} />}
            </UiBlockFrame>
        </div>
    );
}
