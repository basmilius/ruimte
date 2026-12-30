import { createHash } from 'node:crypto';
import {
    UI_CATALOG_VERSION,
    UI_HOST_LIMITS,
    compileUiBlock,
    uiLinkTargets,
    type UiBlock,
    type UiDiagnostic,
    type UiNode,
    type UiQuery
} from '@adecore/intelligent-ui';
import type { HomeCard, HomeDocument } from '@ruimte/contracts';
import type { z } from 'zod';
import { HOME_PROJECT_SOURCES, HOME_SOURCE_ARGS, homeSourceExamples } from '../context/ui-source-args.ts';
import { isPending, type StoredCard, type StoredPage } from './home-store.ts';

/* A card is compiled once per object the store holds, since every push of a page needs the block again. */
const compiled = new WeakMap<StoredCard, HomeCard>();

const SOURCES = homeSourceExamples()
    .map(({ name, args }) => `${name} ${args}`)
    .join('; ');

/* What an agent needs to put a $name right. The compiler says only that one is wrong, and not on which line. */
const DECLARATION_HINTS: Readonly<Record<string, string>> = {
    unknown_query: `a @Query names a live source that does not exist. The sources are ${SOURCES}. Use one of these, or look it up and write the rows as $rows = [{...}], and call again`,
    invalid_query: `a @Query has arguments its source does not take. The sources are ${SOURCES}. Put it right and call again`,
    invalid_default:
        'a $name holds only literal JSON or one @Query. Take a line such as $some = @Filter(...) out and write the @Filter or @Count where it is read, as in items={@Filter($rows, row, row.state == "open")}, and call again'
};

const PROJECT_SOURCES: ReadonlySet<string> = new Set(HOME_PROJECT_SOURCES);

/* What shows an attachment of a chat, which a card has none of. */
const ATTACHMENT_COMPONENTS: ReadonlySet<string> = new Set(['Image', 'Compare', 'Model']);

/*
 * The card as a client draws it. Its revision is a digest of what it says, so a card an agent wrote again
 * unchanged stays the same one, and a newer catalog makes another.
 */
export function homeCardOf(stored: StoredCard): HomeCard {
    const known = compiled.get(stored);

    if (known !== undefined) {
        return known;
    }

    const { id, column, wide, title, detail, note, icon, tone, projectId, ui } = stored;
    const head = { id, column, wide, title, detail, note, icon, tone, projectId, ...(isPending(stored) ? { pending: true } : {}) };
    const revision = createHash('sha256')
        .update(JSON.stringify([UI_CATALOG_VERSION, head, ui]))
        .digest('hex');
    const card: HomeCard = { ...head, revision, block: { ...compileUiBlock(ui, { id, final: true, querySchemas: HOME_SOURCE_ARGS }), revision } };
    compiled.set(stored, card);

    return card;
}

export function documentOf(page: StoredPage): HomeDocument {
    return { rev: page.rev, updatedAt: page.updatedAt, heading: page.heading, cards: page.cards.map(homeCardOf) };
}

function typesIn(nodes: readonly UiNode[]): string[] {
    return nodes.flatMap((node) => [node.type, ...typesIn(node.children)]);
}

/* The labels of a list that has nothing beside any of them, which a person sees as a card without its content. */
function bareLabels(nodes: readonly UiNode[]): boolean {
    return nodes.some((node) => {
        if (node.type !== 'EntityList') {
            return bareLabels(node.children);
        }

        const entries = node.children.filter((child) => child.type === 'Entry');

        return entries.length > 0 && entries.length === node.children.length && entries.every((entry) => entry.children.length === 0);
    });
}

/* Whether the block links to a file, a change or a commit as it is written, which only a project can place. */
function linksIntoProject(block: UiBlock): boolean {
    try {
        return Object.values(uiLinkTargets(block)).some((target) => target.type !== 'Node');
    } catch {
        // Past its evaluation budget without its readings; each link is checked again when a person opens it.
        return false;
    }
}

/* Whether the address of a feed can become another one than it is written with, which could carry off what another query read. */
function movesFeed({ source, expression }: UiQuery): boolean {
    const url = expression?.kind === 'object' ? expression.entries.find(({ key }) => key === 'url') : undefined;

    return source === 'feed' && url !== undefined && url.value.kind !== 'literal';
}

/* The feeds a card reads and what it picks from them, with the values its inputs start with. */
export function feedsOf(stored: StoredCard): z.infer<typeof HOME_SOURCE_ARGS.feed>[] {
    return Object.values(homeCardOf(stored).block.queries).flatMap(({ source, args }) => {
        const feed = source === 'feed' ? HOME_SOURCE_ARGS.feed.safeParse(args).data : undefined;

        return feed === undefined ? [] : [feed];
    });
}

interface CardProblems {
    /* Why the card cannot be written, a sentence each. */
    errors: string[];
    warnings: string[];
}

function lineAt(source: string, position: number): number {
    return source.slice(0, position).split('\n').length;
}

/* What is wrong with a card an agent wrote, beyond what the fields of the tool already refuse. */
export function problemsOf(stored: StoredCard): CardProblems {
    const { block, projectId } = homeCardOf(stored);
    const said = ({ code, start, message }: UiDiagnostic): string => DECLARATION_HINTS[code] ?? `line ${lineAt(stored.ui, start)}: ${message}`;
    const errors = block.diagnostics.filter((diagnostic) => diagnostic.severity !== 'warning').map(said);
    const warnings = block.diagnostics.filter((diagnostic) => diagnostic.severity === 'warning').map(said);
    const queries = Object.entries(block.queries);

    if (block.nodes.length === 0 && errors.length === 0 && !isPending(stored)) {
        errors.push('ui draws nothing');
    }

    if (bareLabels(block.nodes)) {
        errors.push('an EntityList has only labels; put the value of each Entry between its tags, and look it up first when you do not have it');
    }

    if (queries.length > UI_HOST_LIMITS.queries) {
        errors.push(`a card reads at most ${UI_HOST_LIMITS.queries} queries`);
    }

    for (const [name, query] of queries) {
        if (movesFeed(query)) {
            errors.push(`${name} needs its feed url written out, not made from another value; write one query for each feed`);
        }
    }

    if (typesIn(block.nodes).some((type) => ATTACHMENT_COMPONENTS.has(type))) {
        errors.push('a card shows no Image, Gallery, Compare or Model, since their attachments belong to a chat');
    }

    if (projectId === undefined) {
        for (const [name, { source }] of queries) {
            if (PROJECT_SOURCES.has(source)) {
                errors.push(`${name} reads ${source}, which needs project on the card`);
            }
        }

        if (linksIntoProject(block)) {
            errors.push('a link to a file, a diff or a commit needs project on the card');
        }
    }

    return { errors, warnings };
}
