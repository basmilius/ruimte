import {
    canvas,
    defineAction,
    defineCanvasOverlay,
    defineDiffViewer,
    defineFileIcon,
    defineFileViewer,
    defineMarkdownBlock,
    defineMenu,
    defineNode,
    defineOverlay,
    defineTemplate,
    defineView,
    files,
    getServer,
    host,
    unwrap,
    views,
    type NodeInfo,
    type NodeRef
} from '@ruimte/extension/client';
import type { BoardwalkServer } from '../server/index';
import { boardOf, boardText, CARD_NODE, migrateCard, NEW_CARD, type CardData } from './board';

const BOARD_FILE = 'boardwalk.board';
const server = getServer<BoardwalkServer>();

function isCard(node: NodeInfo): boolean {
    return node.extension?.type === CARD_NODE;
}

async function addCard(card: CardData, near?: NodeRef[]): Promise<NodeRef> {
    return unwrap(await canvas.createNode(CARD_NODE, { data: card, title: card.title, ...(near === undefined ? {} : { near }) }));
}

defineNode<CardData>({
    id: CARD_NODE,
    title: 'Boardwalk card',
    icon: 'sticky-note',
    size: { width: 240, height: 120 },
    initialData: NEW_CARD,
    dataVersion: 2,
    migrate: migrateCard,
    component: () => import('./CardNode')
});

const board = defineView<{ board: string }>({ id: 'board', title: 'Boardwalk board', icon: 'kanban', component: () => import('./BoardView') });
const newCard = defineOverlay<{ after: string | null }, CardData>({ id: 'new-card', title: 'New card', size: 'sm', component: () => import('./NewCard') });

defineCanvasOverlay({ id: 'count', component: () => import('./CardCount') });

defineTemplate({
    id: 'sprint',
    title: 'Sprint board',
    icon: 'kanban',
    create: async ({ at }) => {
        const sprint = unwrap(await server.board());
        const cards: NodeRef[] = [];

        // One after the other, so each card stands beside the one before it.
        for (const card of sprint.cards) {
            cards.push(await addCard(card));
        }

        if (cards.length === 0) {
            return;
        }

        // The grid starts at the left top of the box the cards stand in, so they all go to the spot a person clicked first.
        for (const card of cards) {
            unwrap(await canvas.update(card, { x: at.x, y: at.y }));
        }

        unwrap(await canvas.arrange(cards, 'grid'));
    }
});

const add = defineAction({
    id: 'add-card',
    title: 'Add a card',
    icon: 'plus',
    shortcut: 'mod+alt+b',
    slots: { emptyCanvas: true },
    run: async () => {
        const card = await newCard.open({ after: null });

        if (card !== null) {
            canvas.reveal(await addCard(card));
        }
    }
});

defineAction({
    id: 'follow-up',
    title: 'Add a card that follows this one',
    icon: 'corner-down-right',
    slots: { nodeHeader: ({ node }) => isCard(node) && { title: 'Follow-up' }, nodeMenu: ({ node }) => isCard(node) },
    run: async ({ node }) => {
        const card = await newCard.open({ after: node.title });

        if (card === null) {
            return;
        }

        const next = await addCard(card, [node]);

        unwrap(await canvas.link(node, next));
        canvas.reveal(next);
    }
});

defineAction({
    id: 'stack',
    title: 'Stack as a column',
    icon: 'rows-3',
    slots: { selectionBar: ({ nodes }) => nodes.length > 1 && nodes.every(isCard) },
    run: async ({ nodes }) => {
        unwrap(await canvas.arrange(nodes, 'column'));
        unwrap(await canvas.group(nodes));
    }
});

defineAction({
    id: 'unblock',
    title: 'These cards no longer follow each other',
    icon: 'unlink',
    slots: { lineMenu: ({ from, to }) => isCard(from) && isCard(to) },
    run: async ({ from, to }) => void unwrap(await canvas.unlink(from, to))
});

defineAction({
    id: 'to-card',
    title: 'Turn into a card',
    icon: 'sticky-note',
    slots: { noteToolbar: true },
    run: async ({ node }) => canvas.reveal(await addCard({ ...NEW_CARD, title: node.title }, [node]))
});

const openBoard = defineAction({
    id: 'open-board',
    title: 'Open the board',
    icon: 'kanban',
    slots: { viewToolbar: ({ view }) => view?.kind === 'canvas' },
    run: () => board.open()
});

const newBoard = defineAction({
    id: 'new-board',
    title: 'New board on a canvas of its own',
    run: async () => {
        const name = await host.prompt({ title: 'Name the board', initial: 'Board' });

        if (name === null || name.trim() === '') {
            return;
        }

        views.open(unwrap(await views.create({ kind: 'canvas', name: name.trim() })));
    }
});

defineAction({
    id: 'rename-board',
    title: 'Rename this board',
    icon: 'pencil',
    slots: { viewMenu: ({ target }) => target.kind === 'canvas' },
    run: async ({ target }) => {
        const name = await host.prompt({ title: 'Rename the board' });

        if (name !== null && name.trim() !== '') {
            unwrap(await views.rename(target, name.trim()));
        }
    }
});

const exportBoard = defineAction({
    id: 'export',
    title: `Write the board to ${BOARD_FILE}`,
    run: async () => {
        const sprint = unwrap(await server.board());

        if (!(await host.confirm({ title: 'Write the board to a file', body: `Writes ${sprint.name} to ${BOARD_FILE} in the project folder.` }))) {
            return;
        }

        unwrap(await files.write(BOARD_FILE, boardText(boardOf(sprint.name, sprint.columns, sprint.cards))));
        unwrap(await files.open(BOARD_FILE));
    }
});

defineMenu({
    id: 'menu',
    title: 'Boardwalk',
    icon: 'kanban',
    slots: { canvasMenu: true },
    items: [add, openBoard, 'separator', newBoard, exportBoard]
});

defineMarkdownBlock({ language: 'board', component: () => import('./BoardBlock') });
defineFileViewer({ id: 'board', title: 'Board', extensions: ['board'], component: () => import('./BoardFile') });
defineFileIcon({ extensions: ['board'], path: 'assets/board-file.svg' });
defineDiffViewer({ id: 'cards', title: 'Cards', extensions: ['board'], component: () => import('./BoardDiff') });
