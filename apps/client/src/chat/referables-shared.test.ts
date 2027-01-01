import { describe, expect, test } from 'bun:test';
import type { Referable } from '@adecore/agents-react/chat';
import {
    canvasTextName,
    designNodeChats,
    isCanvasView,
    isChatNode,
    isUnlistedView,
    type ProjectNode,
    type ProjectText,
    type ProjectView
} from '@ruimte/contracts';
import { laterDesignChats, nodeReferables, ProjectReferables, viewReferable } from '@/chat/referables';

const NAMES = ['Lead', 'lead', 'Research', 'Board', 'Sketch', 'Site'];
const NODE_KINDS = ['chat', 'chat', 'design', 'terminal', 'note', 'browser', 'drawing', 'diagram', 'file', 'device', 'group'] as const;
const VIEW_KINDS = ['canvas', 'canvas', 'chat', 'design', 'drawing', 'note', 'terminal', 'separator', 'subheader', 'database'] as const;

function draws(extensionId: string): boolean {
    return extensionId === 'acme.on';
}

function nodesOf(view: ProjectView): readonly ProjectNode[] {
    return isCanvasView(view) ? view.nodes : [];
}

function textsOf(view: ProjectView): readonly ProjectText[] {
    return isCanvasView(view) ? view.texts : [];
}

function holdsChat(node: ProjectNode, chatId: string): boolean {
    return isChatNode(node) && (node.id === chatId || (node.kind === 'design' && designNodeChats(node).some((chat) => chat.id === chatId)));
}

type SearchedReferable = Referable & { searchOnly?: boolean };

/* The list of one chat put together for that chat alone, the plain way the shared one has to agree with. */
function listAlone(views: readonly ProjectView[], chatId: string, drawer?: (extensionId: string) => boolean): Referable[] {
    const canvas = views.find((view) => isCanvasView(view) && !isUnlistedView(view) && nodesOf(view).some((node) => holdsChat(node, chatId)));
    const onCanvas: Referable[] =
        canvas === undefined
            ? []
            : [
                  ...nodesOf(canvas)
                      .flatMap((node) => nodeReferables(node, 'canvas'))
                      .filter((item) => item.id !== chatId),
                  ...textsOf(canvas).map((text) => ({ id: text.id, name: canvasTextName(text.text), kind: 'text' as const, group: 'canvas' as const }))
              ];
    const taken = new Set([chatId, ...onCanvas.map((item) => item.id)]);

    const nodesUnder = (view: ProjectView): SearchedReferable[] =>
        view === canvas || chatId === '' || !isCanvasView(view) || isUnlistedView(view)
            ? []
            : nodesOf(view)
                  .flatMap((node) => nodeReferables(node, 'views', [{ id: view.id, name: view.name, kind: 'canvas' }]))
                  .map((item) => (canvas === undefined ? item : { ...item, searchOnly: true }));

    const offered = views.flatMap((view): SearchedReferable[] => {
        const own = viewReferable(view, drawer);

        return own === null ? nodesUnder(view) : [own, ...(view.kind === 'design' ? laterDesignChats(view, 'views') : []), ...nodesUnder(view)];
    });

    const viewIds = new Set(views.map((view) => view.id));
    const items: SearchedReferable[] = [...onCanvas, ...offered.filter((item) => !taken.has(item.id) && (item.trail === undefined || !viewIds.has(item.id)))];
    const isTwin = (item: Referable): boolean =>
        items.filter((other) => other.searchOnly !== true && other.kind === item.kind && other.name.toLowerCase() === item.name.toLowerCase()).length > 1;

    return canvas === undefined ? items : items.map((item) => (item.group === 'canvas' && isTwin(item) ? { ...item, detail: canvas.name } : item));
}

/* A project out of a seed, with few names and ids so that twins, mirrored views and shared ids come up often. */
function projectOf(seed: number): { views: ProjectView[]; chatIds: string[] } {
    let state = seed;

    const below = (limit: number): number => {
        state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;

        return (state >>> 16) % limit;
    };

    const pick = <T>(from: readonly T[]): T => from[below(from.length)]!;
    const chatIds = new Set(['', 'nobody']);

    const laterChats = (): object[] =>
        Array.from({ length: below(3) }, () => {
            const id = `later-${below(8)}`;
            chatIds.add(id);

            return { id, name: pick(NAMES) };
        });

    const node = (): ProjectNode => {
        const kind = pick(NODE_KINDS);
        const id = `item-${below(30)}`;

        if (kind === 'chat' || kind === 'design') {
            chatIds.add(id);
        }

        return {
            id,
            kind,
            title: pick(NAMES),
            ...(below(6) === 0 ? { machine: 'machine-b' } : {}),
            ...(kind === 'design' ? { chats: laterChats() } : {}),
            ...((kind === 'drawing' || kind === 'diagram') && below(4) > 0 ? { viewId: `view-${below(8)}` } : {}),
            ...(kind === 'file' && below(2) === 0 ? { path: 'README.md' } : {}),
            ...(kind === 'device' && below(2) === 0 ? { device: { platform: 'ios', id: 'phone' } } : {})
        } as unknown as ProjectNode;
    };

    const views = Array.from({ length: 1 + below(8) }, (_, at) => {
        const kind = pick(VIEW_KINDS);
        const id = `view-${at}`;

        if (kind === 'chat' || kind === 'design') {
            chatIds.add(id);
        }

        return {
            id,
            kind,
            name: pick(NAMES),
            ...(below(8) === 0 ? { hidden: true } : {}),
            ...(kind === 'chat' ? { node: {} } : {}),
            ...(kind === 'chat' && below(3) === 0 ? { drawnBy: pick(['acme.on', 'acme.off']) } : {}),
            ...(kind === 'design' ? { chats: laterChats() } : {}),
            ...(kind === 'canvas'
                ? {
                      nodes: Array.from({ length: below(12) }, node),
                      texts: Array.from({ length: below(3) }, (_text, i) => ({ id: `text-${at}-${i}`, text: `${pick(NAMES)}\nmore` })),
                      edges: []
                  }
                : {})
        } as unknown as ProjectView;
    });

    return { views, chatIds: [...chatIds] };
}

describe('one list for every chat of a project', () => {
    test('gives each chat what it would get on its own', () => {
        const seen = { twins: 0, trails: 0, onCanvas: 0, lists: 0 };

        for (let seed = 1; seed <= 500; seed++) {
            const { views, chatIds } = projectOf(seed);

            for (const drawer of [undefined, draws]) {
                const shared = new ProjectReferables(views, nodesOf, textsOf, drawer);

                for (const chatId of chatIds) {
                    const alone: readonly Referable[] = listAlone(views, chatId, drawer);
                    const list = shared.of(chatId);

                    if (!Bun.deepEquals(list, alone, true)) {
                        expect({ seed, chatId, list }).toEqual({ seed, chatId, list: alone });
                    }

                    seen.lists += 1;
                    seen.twins += Number(alone.some((item) => item.detail !== undefined));
                    seen.trails += Number(alone.some((item) => item.trail !== undefined));
                    seen.onCanvas += Number(alone.some((item) => item.group === 'canvas'));
                }
            }
        }

        // The projects have to hold what makes the lists differ, or this proves little.
        expect(Math.min(seen.twins, seen.trails, seen.onCanvas)).toBeGreaterThan(300);
    });
});
