import { ToolRefusal, field } from '@adecore/agents/context';
import { HOME_MAX_CARDS } from '@ruimte/contracts';
import { z } from 'zod';
import { homeNote } from '../context/context-note.ts';
import { RUIMTE_UI_FENCE } from '../context/ui-fence.ts';
import type { HomeAgent, HomeCardPlace, HomeWritten } from '../home/home-agent.ts';
import { jsonLines } from './action-tool.ts';
import { defineTool, defineToolkit, REVISION_INPUT, type Tool, type ToolCall } from './tool.ts';

// The verb of the other Ruimte UI tool, since a client draws only the verbs it knows.
const COUNTER = 'ui';

const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

const UI_INPUT = z.string().min(1).max(65_536).describe('The body as Ruimte UI markup, without a fence');

const HEAD_FIELDS = {
    column: z.enum(['first', 'second']),
    title: z.string().trim().min(1).max(200),
    wide: z.boolean().optional().describe('Over both columns'),
    detail: z.string().trim().min(1).max(300).optional().describe('A line under the title'),
    note: z.string().trim().min(1).max(60).optional().describe('A few words at the end of the head'),
    icon: z.string().trim().min(1).max(64).optional().describe('A Lucide icon name'),
    tone: z.enum(TONES).optional(),
    project: z.string().min(1).max(128).optional().describe('The id of the project its git and launch queries and file links read')
};

const CARD_ID = z.string().trim().min(1).max(64);

const CardInput = z.strictObject({ id: CARD_ID, ...HEAD_FIELDS, ui: UI_INPUT });

/* Without a title the card keeps what it says, and only its place may be given; a head written halfway is refused by name. */
const PlacedCardInput = z.strictObject({ id: CARD_ID, ...z.strictObject(HEAD_FIELDS).partial().shape });

const HEADING_INPUT = z.string().trim().max(300).optional().describe('One sentence over the page; left out, the old one stays, and empty removes it');

const DEVICES_INPUT = z
    .array(z.string().trim().min(1).max(64))
    .min(1)
    .max(32)
    .optional()
    .describe('Ids, or a kind such as desktop or iphone; default the device you were asked from');

const READ_REVISION = 'home_layout needs revision, the one in front of the message you answer or that your last write printed; home_read prints it too';

function homeOf(call: ToolCall): HomeAgent {
    const home = call.host.home;

    if (home === undefined || call.external !== undefined) {
        throw new ToolRefusal('not-home', 'Only an agent on this machine works on Home');
    }

    return home;
}

function stored<Card extends { project?: string }>({ project, ...card }: Card) {
    return { ...card, ...(project === undefined ? {} : { projectId: project }) };
}

function placedCard(card: z.infer<typeof PlacedCardInput>): HomeCardPlace {
    const { id, column, wide, title, ...rest } = card;

    if (title === undefined && Object.keys(rest).length === 0) {
        return { id, ...given({ column, wide }) };
    }

    if (column === undefined || title === undefined) {
        const missing = Object.entries({ column, title }).flatMap(([name, value]) => (value === undefined ? [name] : []));

        throw new ToolRefusal(
            'bad-arguments',
            `card ${id} misses ${missing.join(', ')}; name them too, or give only its id, column and wide to keep what it says`
        );
    }

    return stored({ ...card, column, title });
}

/* A field left out keeps what the head says, which one written as undefined would not. */
function given<Fields extends object>(fields: Fields): Fields {
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Fields;
}

function writtenLines({ revision, pending, devices, warnings }: HomeWritten): string[] {
    return [
        `revision\t${revision}`,
        ...devices.map((device) => `written\t${device.id}\t${field(device.name)}`),
        ...(pending.length === 0 ? [] : [`empty\t${pending.join('\t')}`, 'next\tFill each with home_fill as soon as you know what it says']),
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

const homeLayout = defineTool('home', {
    name: 'home_layout',
    counter: COUNTER,
    description:
        'Sets which cards stand where on one or more devices, in order, empty until home_fill. A card left out goes; one without a title keeps what it says, and column or wide move it.',
    annotations: { destructive: true },
    audience: 'home',
    input: z.object({
        devices: DEVICES_INPUT,
        heading: HEADING_INPUT,
        cards: z.array(PlacedCardInput).max(HOME_MAX_CARDS),
        // Without one, a layout takes off cards another agent put there since.
        revision: z.number({ error: READ_REVISION }).int(READ_REVISION).min(0, READ_REVISION)
    }),
    run: async ({ cards, ...input }, call) => writtenLines(await homeOf(call).layout(call.caller, { ...input, cards: cards.map(placedCard) }))
});

const homeFill = defineTool('home', {
    name: 'home_fill',
    counter: COUNTER,
    description: 'Fills one card of a layout, or writes what a card that stands there says. The other fields replace those of its head.',
    annotations: { destructive: true },
    audience: 'home',
    input: z.object({
        devices: DEVICES_INPUT,
        id: CARD_ID,
        ui: UI_INPUT,
        title: HEAD_FIELDS.title.optional(),
        detail: HEAD_FIELDS.detail,
        note: HEAD_FIELDS.note,
        icon: HEAD_FIELDS.icon,
        tone: HEAD_FIELDS.tone,
        heading: HEADING_INPUT
    }),
    run: async ({ devices, heading, id, ...body }, call) => writtenLines(await homeOf(call).fill(call.caller, { devices, heading, id, body: given(body) }))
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

        return writtenLines(await homeOf(call).put(call.caller, { ...input, ...(card === undefined ? { remove } : { card: stored(card), before }) }));
    }
});

export const homeToolkit = defineToolkit(
    'home',
    [homeRead, homeLayout, homeFill, homeCard],
    [{ name: 'home', lines: (host) => [homeNote('visitor', host.reach?.enabled() === true, RUIMTE_UI_FENCE)] }]
);

/* The tools of Home for an agent whose session does not list them, so only one that is asked about Home pays for their schemas. */
export function homeToolsOnRequest({ caller, external, host }: Pick<ToolCall, 'caller' | 'external' | 'host'>): readonly Tool[] {
    return external === undefined && host.home?.visits(caller) === true ? homeToolkit.tools : [];
}
