import { ToolRefusal, field } from '@adecore/agents/context';
import { HOME_MAX_CARDS } from '@ruimte/contracts';
import { z } from 'zod';
import { homeNote } from '../context/context-note.ts';
import { RUIMTE_UI_FENCE } from '../context/ui-fence.ts';
import type { HomeAgent, HomeCardInput, HomeWritten } from '../home/home-agent.ts';
import type { StoredCard } from '../home/home-store.ts';
import { jsonLines } from './action-tool.ts';
import { defineTool, defineToolkit, REVISION_INPUT, type Tool, type ToolCall } from './tool.ts';

// The verb of the other Ruimte UI tool, since a client draws only the verbs it knows.
const COUNTER = 'ui';

const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

const CARD_FIELDS = {
    column: z.enum(['first', 'second']),
    title: z.string().trim().min(1).max(200),
    ui: z.string().min(1).max(65_536).describe('The body as Ruimte UI markup, without a fence'),
    wide: z.boolean().optional().describe('Over both columns'),
    detail: z.string().trim().min(1).max(300).optional().describe('A line under the title'),
    note: z.string().trim().min(1).max(60).optional().describe('A few words at the end of the head'),
    icon: z.string().trim().min(1).max(64).optional().describe('A Lucide icon name'),
    tone: z.enum(TONES).optional(),
    project: z.string().min(1).max(128).optional().describe('The id of the project its git and launch queries and file links read')
};

const CARD_ID = z.string().trim().min(1).max(64);

const CardInput = z.strictObject({ id: CARD_ID, ...CARD_FIELDS });

/* Every field but the id may stay out, which keeps the card; what is written halfway is refused by name. */
const ListedCardInput = z.strictObject({ id: CARD_ID, ...z.strictObject(CARD_FIELDS).partial().shape });

const DEVICES_INPUT = z
    .array(z.string().trim().min(1).max(64))
    .min(1)
    .max(32)
    .optional()
    .describe('Ids, or a kind such as desktop or iphone; default the device you were asked from');

function homeOf(call: ToolCall): HomeAgent {
    const home = call.host.home;

    if (home === undefined || call.external !== undefined) {
        throw new ToolRefusal('not-home', 'Only an agent on this machine works on Home');
    }

    return home;
}

function storedCard({ project, ...card }: z.infer<typeof CardInput>): StoredCard {
    return { ...card, ...(project === undefined ? {} : { projectId: project }) };
}

function listedCard(card: z.infer<typeof ListedCardInput>): HomeCardInput {
    if (Object.keys(card).length === 1) {
        return { id: card.id };
    }

    const { column, title, ui } = card;
    const missing = Object.entries({ column, title, ui }).flatMap(([name, value]) => (value === undefined ? [name] : []));

    if (column === undefined || title === undefined || ui === undefined) {
        throw new ToolRefusal('bad-arguments', `card ${card.id} misses ${missing.join(', ')}; write it whole, or give only its id to keep it as it is`);
    }

    return storedCard({ ...card, column, title, ui });
}

function writtenLines({ revision, devices, warnings }: HomeWritten): string[] {
    return [
        `revision\t${revision}`,
        ...devices.map((device) => `written\t${device.id}\t${field(device.name)}`),
        ...warnings.map((warning) => `warning\t${warning}`)
    ];
}

const homeRead = defineTool('home', {
    name: 'home_read',
    counter: COUNTER,
    description: "Lists the person's devices with a Home and prints the page of one as it was written, never the data its cards read.",
    annotations: { readOnly: true },
    audience: 'home',
    input: z.object({ device: z.string().trim().min(1).max(64).optional().describe('An id or a kind; default the device you were asked from') }),
    run: async (input, call) => jsonLines(homeOf(call).read(call.caller, input.device))
});

const homeWrite = defineTool('home', {
    name: 'home_write',
    counter: COUNTER,
    description: 'Writes the whole page of one or more devices: its heading and every card in order. A card left out is removed; one with only an id stays.',
    annotations: { destructive: true },
    audience: 'home',
    input: z.object({
        devices: DEVICES_INPUT,
        heading: z.string().trim().max(300).optional().describe('One sentence over the page; left out, the old one stays, and empty removes it'),
        cards: z.array(ListedCardInput).max(HOME_MAX_CARDS),
        revision: REVISION_INPUT
    }),
    run: async ({ cards, ...input }, call) => writtenLines(await homeOf(call).write(call.caller, { ...input, cards: cards.map(listedCard) }))
});

const homeCard = defineTool('home', {
    name: 'home_card',
    counter: COUNTER,
    description: 'Puts one card on one or more devices, in place of the card with its id, or takes one off. The rest of each page stays.',
    annotations: { destructive: true },
    audience: 'home',
    input: z.object({
        devices: DEVICES_INPUT,
        card: CardInput.optional(),
        before: CARD_ID.optional().describe('The id of the card to put it before; default its place, or the end'),
        remove: CARD_ID.optional().describe('The id of a card to take off, instead of card'),
        revision: REVISION_INPUT
    }),
    run: async ({ card, before, remove, ...input }, call) => {
        if ((card === undefined) === (remove === undefined)) {
            throw new ToolRefusal('bad-arguments', 'home_card takes card or remove, one of the two');
        }

        return writtenLines(await homeOf(call).put(call.caller, { ...input, ...(card === undefined ? { remove } : { card: storedCard(card), before }) }));
    }
});

export const homeToolkit = defineToolkit(
    'home',
    [homeRead, homeWrite, homeCard],
    [{ name: 'home', lines: (host) => [homeNote('visitor', host.reach?.enabled() === true, RUIMTE_UI_FENCE)] }]
);

/* The tools of Home for an agent whose session does not list them, so only one that is asked about Home pays for their schemas. */
export function homeToolsOnRequest({ caller, external, host }: Pick<ToolCall, 'caller' | 'external' | 'host'>): readonly Tool[] {
    return external === undefined && host.home?.visits(caller) === true ? homeToolkit.tools : [];
}
