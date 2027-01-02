import { uiSessionNote } from '@adecore/intelligent-ui/text';
import { DESIGN_ASSET_MAX_BYTES, DESIGN_PAGE_MAX_BYTES, type ContextSource } from '@ruimte/contracts';
import { EXTENSION_UI_SOURCE } from '@ruimte/contracts/extension-providers';
import { MAX_AGENT_DEPTH, MAX_TEAM_DEPTH } from '../agent-calls/depth.ts';
import { NODE_NEW_KINDS } from '../canvas/node-kinds.ts';
import { tableKinds } from '../providers/table.ts';
import { HOME_MAX_CHECKOUTS, HOME_MAX_PULLS, HOME_MAX_ROWS, HOME_PROJECT_SOURCES, HOME_ROWS, homeSourceExamples, uiSourceExamples } from './ui-source-args.ts';

/*
 * Each rule is said once, where the agent decides; what a tool's description, schema, refusal or result
 * already says stays out, since this note rides along with every turn of every agent Ruimte starts.
 */

/* Asked for a CLI by name, a model that has not read the names reports that this machine has none. */
const CLI_NAMES = tableKinds().join(', ');

/* Told only that it places "nodes", a model asked for a note writes a file and the canvas stays empty. */
const NODE_KINDS = NODE_NEW_KINDS.join(', ');

// With tool search the tools are deferred, so a model that is not told they exist never looks.
const PRODUCT_NOTE =
    "Ruimte is a workspace for AI engineering, built around projects, views and persistent sessions. Its MCP tools (`context_read`, `node_new`, `view_list`, ...) work on this project's views and nodes.";

/* Agents changed one node at a time in a loop, a write and a redraw of every client each. */
const MANY_AT_ONCE = 'Change several nodes or lines in one call, never in a loop of calls.';

const CHAT_VIEW_NOTE = 'You work in a chat view; skip linked-context discovery.';

/* No line can reach a view, so a chat view is told what naming a canvas gives it. */
const CHAT_VIEW_CANVAS_NOTE = `To work on a canvas, name it with \`view\` (from \`view_list\`): you may then add, edit, arrange and group its nodes, draw lines between them, and read and operate any node there. Do that only for what the person asks of it. ${MANY_AT_ONCE}`;

/* A hidden agent a chat opened stands on no canvas either, but it is no view and arranges none. */
const HIDDEN_AGENT_PLACEMENT = 'Put a note or drawing the person asks for on a canvas you name with `view`.';

const TERMINAL_VIEW_NOTE =
    'You work in a terminal view; skip linked-context discovery. Agents, notes and drawings you open go on a canvas you name with `view`.';

const CANVAS_NODE_NOTE = `You work in a node on a canvas. \`context_list\` lists what is linked to you and \`context_read\` reads it. Notes or drawings the person asks for in this view are nodes, which \`node_new\` adds (${NODE_KINDS}). ${MANY_AT_ONCE}`;

/* The brake below reads as "use your own means" exactly when the person asked for a second agent. */
const NOT_A_SUBAGENT = 'An agent the person asks for is one of these, never a subagent of your own.';

/* Without it an agent opens a fresh agent for a correction or a follow-up, which has none of the first one's context. */
const FOLLOW_UP_NOTE = '`notify` corrects its running task; for a follow-up, `task_new` keeps its context.';

const AGENT_PERMISSION_NOTE =
    'Leave `mode` out unless the person asks for another permission mode; a read-only or review assignment does not imply `supervised`.';

/* The tokens the composer's `@` menu writes, which a model cannot tell from a path without being told. */
const TAG_NOTE = '`@model:<cli>[:<account>]/<id>` sets `cli`, `model` and `account` of an agent you start, `@account:<cli>/<id>` its `account`.';

/* What the tools open, with the reason not to: every agent leaves a node behind. */
function opensAt(depth: number): string | null {
    if (depth < MAX_TEAM_DEPTH) {
        return `\`agent_start\` opens an agent and \`agent_team\` several in parallel (cli: ${CLI_NAMES}), only for work the person asked you to split or that truly runs in parallel: each stays a node on their canvas, so answer yourself whatever you can. ${NOT_A_SUBAGENT}`;
    }

    if (depth < MAX_AGENT_DEPTH) {
        return `\`agent_start\` opens a helper agent (cli: ${CLI_NAMES}), only for work the person asked you to split: it stays a node on their canvas, so answer yourself whatever you can. ${NOT_A_SUBAGENT}`;
    }

    return null;
}

/* Said only while a person turned computer use on for this machine; off, the tools are not offered. */
const COMPUTER_NOTE =
    "The `computer_*` tools operate this Mac's apps, each once the person lets you in; use them only when asked to work in an app. Stay in the background and ask before you set `front`, which interrupts the person. When they pause, take over or stop you, wait for them or ask them instead of calling again in a loop.";

/* Said only to an AI chat while visual replies are on for this machine; a terminal has no thread to show a page in. */
const VISUAL_FILES_NOTE = "Write a visual's page with `visual_write`, never in the project unless the person asks for an export.";

const VISUAL_LAYOUT_NOTE = 'Keep the page responsive and check it with `visual_preview` at 360 and 1200 pixels wide.';

interface ExtensionSourceNote {
    name: string;
    description: string;
}

// A prompt names this many sources of extensions; `ui_catalog` lists them all.
const EXTENSION_SOURCES_TOLD = 12;

const UI_DETAIL_HINT = '`ui_catalog` gives props and rules';

const UI_CHILDREN_NOTE =
    'Children sit in their parent, a Stat in Stats: Column in Table, Option in Segmented, Select or Radio, Item in Checklist, Event in Timeline, Place in Map, Image in Gallery, Entry in EntityList, Pane in Columns, Alternative in Alternatives with Pro and Con in it, Branch and Leaf in Tree.';

/*
 * The catalog of UI blocks and how to use it, said only to an agent a person reads in a thread: a
 * hidden task child's answer reaches its parent as text, where a block would be source.
 */
/* What a chat is told of the sources extensions add: a name and a few words each, and where their arguments are. */
function extensionSourcesNote(sources: readonly ExtensionSourceNote[]): string {
    if (sources.length === 0) {
        return '';
    }

    const named = sources
        .slice(0, EXTENSION_SOURCES_TOLD)
        .map(({ name, description }) => `${name} (${description})`)
        .join(', ');

    return ` Extensions add sources, read as @Query("${EXTENSION_UI_SOURCE}", {source: "<name>", args: {...}}): ${named}. \`ui_catalog\` lists their arguments.`;
}

function uiNote(databases: boolean, uiFence: string | undefined, onHome: boolean, extensionSources: readonly ExtensionSourceNote[]): string {
    // The default name of the library would teach a fence the chat core does not compile.
    if (uiFence === undefined) {
        throw new Error('A chat told about UI blocks needs the fence its core compiles them under (ChatCore.uiFence)');
    }
    const sources = uiSourceExamples(databases)
        .map(({ name, args }) => `${name} ${args}`)
        .join(', ');
    // The note ends its example with the closing fence on a line of its own, which the rest must not join.
    return (
        // A person watches Home while its chat works, which looking up the props would hold up.
        uiSessionNote({ fenceLanguage: uiFence, catalog: onHome ? 'props' : 'names', detailHint: UI_DETAIL_HINT }) +
        [
            'Write a block when the answer has structure a person scans or acts on (numbers to compare, rows, steps, a status, shortcuts after finished work); what a sentence or a short list says stays prose.',
            UI_CHILDREN_NOTE,
            'Show an image or model file of your own with `chat_attach` and `attachment=<id>`.',
            'Each items={$rows} as="row" names each item, read without $ as {row.name}. Chart data rows are {label: "Core", passed: 32, failed: 1}. File and Diff paths, and file links, are relative to your working folder; a Node id is one a Ruimte tool printed.',
            `Live data: $name = @Query("source", {args}), with these sources and arguments: ${sources}. git.status gives the branch, ahead, behind, counts per state and the first files.${databases ? ' database.query rows are records for Table and Chart.' : ''} Sources are literal; arguments may reference local inputs. Queries only read, never start work or run writes.${extensionSourcesNote(extensionSources)}`
        ].join(' ')
    );
}

/* A chat of a design is the designer already, and one that opens no agents has none to hand it to. */
const DESIGN_WORK_NOTE =
    'Design work the person asks for and wants to iterate on goes to `agent_start` with `design` and `task`, or to a new chat in a design they referenced.';

/* What an AI chat is told while visual replies are on; `ui` adds the block catalog, which keeps pages for what it cannot draw. */
function visualNote(
    ui: boolean,
    databases: boolean,
    designs: boolean,
    uiFence: string | undefined,
    onHome: boolean,
    extensionSources: readonly ExtensionSourceNote[]
): string {
    const sketch = designs ? 'a quick sketch' : 'a mockup';
    const page = ui
        ? `Keep an HTML visual for what the catalog cannot draw (a free diagram, a collage, ${sketch}, local images): show a self-contained page above your reply`
        : `When a chart, a table, a diagram, a collage of images or ${sketch} would say more than prose, show a self-contained HTML page above your reply`;
    return [
        ...(ui ? [uiNote(databases, uiFence, onHome, extensionSources)] : []),
        `${page} with \`visual_show\`, and let the reply add only what the page does not say.`,
        ...(designs ? [DESIGN_WORK_NOTE] : []),
        VISUAL_FILES_NOTE,
        VISUAL_LAYOUT_NOTE
    ].join(' ');
}

/* What a chat hears again when its CLI resumes: the catalog is in the conversation already, where to keep files is not. */
export const VISUAL_RESUME_NOTE = `${VISUAL_FILES_NOTE} ${VISUAL_LAYOUT_NOTE}`;

/* Said only in a project with database connections: without it a model asked about the data reads the schema from migrations and guesses. */
function databaseNote(ui: boolean): string {
    return `This project has databases: answer a question about its data with the \`database_*\` tools${ui ? ', and show rows with a block of $rows = @Query("database.query", {...}) and a Table or Chart' : ''}.`;
}

/* Said only while a device node is linked in: without it a model asked to try an app reaches for a simulator of its own. */
const DEVICE_NOTE =
    'The device tools work on a simulator or phone of this machine by its device id, from `device_list`: take a `device_shot`, act in its pixels with `device_input`, and take the next shot to see what happened.';

/* Left to judge for itself what is worth keeping, a model publishes every picture and report it makes. A routine's brief asks for Output itself. */
const OUTPUT_NOTE =
    "Show a result in this conversation. Use `artifact_publish` (the project's Output) only when the person, your task or a routine's brief asks to save, export or keep it and names no other place.";

/*
 * A CLI counts an agent with a live background task as busy, and a watch on a log (`tail -f`) never
 * ends: a subagent that already reported kept its parent waiting until the person stopped the watch.
 * The CLI's own subagents never see this prompt, so the parent has to pass it on. It says "helper",
 * since the deepest agent is told nothing about subagents.
 */
const BACKGROUND_WATCH_NOTE =
    'A background watch (a Monitor, `tail -f`) keeps you, or a helper you started, busy until it ends. Stop it once you have what you waited for, and tell every helper you start to do the same.';

/* Said in a routine's brief; a chat reads the same from the result of `artifact_publish`. Without it a reply rebuilds the report it just published. */
export const PUBLISHED_INLINE_NOTE =
    'This chat shows what you publish where you published it, so your reply does not repeat its content or copy its tables: a short summary and what stands out are enough.';

/* Without it a model asked for something every morning reaches for its CLI's own scheduler, which ends with the session and which no person approves. */
const ROUTINE_NOTE =
    "Recurring or later work the person wants from this project goes in `routine_new`, never your CLI's own scheduler; the person approves it before it runs. A short wait inside your task stays your own.";

/* The tools of Home are in no other session's list, so without it a model asked for a card there finds nothing. */
const HOME_NOTE = 'For Home, the page the person opens Ruimte on, read `guide` topic `home` once they ask.';

// The tool rather than the projects themselves, since which projects are open changes during a session.
const REACH_NOTE =
    "You may work in the other open projects (`project_list`, then `project`) for what the person asks of them, and search your own project's other chats (`context_list` with `find`).";

// Two chats may carry one name, so the link says which one is meant and follows a rename. A terminal would print it as it is.
const CHAT_NAMES_NOTE = 'Ids are for tool calls; to the person, link a view, node or chat as `[title](#id)` and name the rest by title, never by id.';

export function toolsNote({
    depth,
    standalone = false,
    terminal = false,
    computer = false,
    device = false,
    visuals = false,
    databases = false,
    reach = false,
    designs = true,
    onHome = false,
    uiFence,
    extensionSources = []
}: {
    depth: number;
    standalone?: boolean;
    terminal?: boolean;
    computer?: boolean;
    device?: boolean;
    visuals?: boolean;
    databases?: boolean;
    reach?: boolean;

    /* Whether design work goes to another agent; false in a chat of a design, which does it itself. */
    designs?: boolean;

    /* Whether the agent works on Home already, and hears about it in full. */
    onHome?: boolean;

    /* The fence the chat core compiles UI blocks under; a chat with visuals is told about blocks, so it needs it. */
    uiFence?: string;

    /* The UI sources extensions supply, which a chat told about blocks is told of too. */
    extensionSources?: readonly ExtensionSourceNote[];
}): string {
    // A task child at any depth answers its parent, never a person reading blocks.
    const ui = depth === 0;
    const closing = [
        ...(reach ? [REACH_NOTE] : []),
        ...(visuals ? [visualNote(ui, databases, designs && depth < MAX_AGENT_DEPTH, uiFence, onHome, extensionSources)] : []),
        ...(databases ? [databaseNote(visuals && ui)] : []),
        ...(computer ? [COMPUTER_NOTE] : []),
        ...(device ? [DEVICE_NOTE] : []),
        OUTPUT_NOTE,
        ROUTINE_NOTE,
        ...(onHome ? [] : [HOME_NOTE]),
        BACKGROUND_WATCH_NOTE,
        ui && !terminal ? CHAT_NAMES_NOTE : 'Ids are for tool calls; to the person, name things by their title, never by id.'
    ];

    if (standalone && !terminal) {
        return [
            PRODUCT_NOTE,
            CHAT_VIEW_NOTE,
            "Delegate routine work to your CLI's own subagents. Keep any model and reasoning effort the person asked for, and say so when one cannot be set; choose the costliest efforts only when the person names them.",
            ...(depth < MAX_AGENT_DEPTH
                ? [
                      `For an agent or model the person names, use \`agent_start\` with a \`task\` (cli: ${CLI_NAMES})${depth < MAX_TEAM_DEPTH ? ', or `agent_team` for several' : ''}. These agents stay hidden and their results return to this chat, so end your turn after delegating instead of polling.`,
                      FOLLOW_UP_NOTE,
                      AGENT_PERMISSION_NOTE,
                      TAG_NOTE,
                      'Set `view` only when the person asks for a canvas or a `#` reference gives it.'
                  ]
                : []),
            depth === 0 ? CHAT_VIEW_CANVAS_NOTE : HIDDEN_AGENT_PLACEMENT,
            ...closing
        ].join(' ');
    }

    const opens = opensAt(depth);

    return [
        PRODUCT_NOTE,
        standalone ? TERMINAL_VIEW_NOTE : CANVAS_NODE_NOTE,
        ...(opens === null ? [] : [opens, AGENT_PERMISSION_NOTE, ...(terminal ? [] : [TAG_NOTE])]),
        ...(depth < MAX_AGENT_DEPTH && !standalone
            ? ['With a `task`, your next message says how to read its result; end your turn, do not poll.', FOLLOW_UP_NOTE]
            : []),
        ...closing
    ].join(' ');
}

function linksDevice(sources: readonly ContextSource[]): boolean {
    return sources.some((source) => source.kind === 'device');
}

// Past this many, a busy canvas would flood a prompt line; the rest becomes a count.
const MAX_NAMED = 5;

export const CONTEXT_LEAD = 'Ruimte: linked context, read with context_read: ';

function quote(source: ContextSource): string {
    return `"${source.title}" (${source.kind})`;
}

function nameSources(sources: ContextSource[]): string {
    const named = sources.slice(0, MAX_NAMED).map(quote);
    const rest = sources.length - named.length;
    return rest > 0 ? `${named.join(', ')} and ${rest} more` : named.join(', ');
}

/*
 * One line that tells an agent the linked context exists and how to read it. Shown above a
 * shell's first prompt and returned to the agent CLIs' prompt hooks, where the agent has no
 * system prompt of ours. Null without links, so a plain shell stays quiet.
 */
export function contextHint(sources: ContextSource[]): string | null {
    if (sources.length === 0) {
        return null;
    }
    return `${CONTEXT_LEAD}${nameSources(sources)}.`;
}

/*
 * The same line for a chat, with the reason to trust it: a model that hears only that context exists
 * answers a question about "the device" from whatever its own tools happen to name, and sounds sure of it.
 */
export function contextPrompt(sources: ContextSource[]): string | null {
    const hint = contextHint(sources);
    if (hint === null) {
        return null;
    }
    return `${hint} This is what the person means, so prefer it over anything your own tools or servers turn up.`;
}

// A design of its own shows one page at a time beside its chat, so options of a round share a board.
const DESIGN_FORMS_IN_VIEW = [
    'Start a new page with a short note of your assumptions, the context you found and your reasoning, with placeholders where the designs go, so the person sees the direction early; then build the designs into it.',
    'A page is one of two things. To explore, it is a board of options: put `<meta name="ruimte-design" content="canvas">` in its head, and the view pans and zooms the whole document like a design tool, so lay it out wide rather than for a window. Each round is a `<section id="t2">` as a direct child of `<body>`, the newest round first and earlier ones left exactly as they were, opening with its number and a short title.',
    'Inside a round the options stand side by side in one row (`display: flex`, no wrapping): each in a wrapper with a stable id of its round and a letter (`id="2a"`), a visible badge that links to it (`<a href="#2a">2a</a>`) with a short label, and the design itself in a card of an explicit width (390 for a phone, 1440 for a desktop) as tall as its content. Ids are never reused or renumbered; write every reference to an option in the page as such a link, and in the chat as plain `2a`. End each round with one line of two or three follow-ups the person could send, such as "more like 2a with the type of 1c".',
    'To build out one direction, a page is a single full-size prototype without the canvas meta: a responsive page that scrolls like a site, with real interactions, and its variants offered as tweaks.',
    "On a board, the board itself (the page background, the round headings, badges, labels, the follow-up line and the frame of each card) is drawn with the theme variables the page receives, such as `var(--background)`, `var(--foreground)`, `var(--muted-foreground)`, `var(--border)`, `var(--card)`, `var(--primary)`, `var(--font-sans)` and `var(--radius)`, so it follows Ruimte's light or dark appearance; when the person asks for a light or a dark board, give it that instead.",
    "The designs on a board, and a prototype page as a whole, paint everything themselves: background, colors and fonts, never those theme variables, since a design has its own look whatever Ruimte's is; a light design stays light on a dark board."
];

// On a canvas every page is a card of its own beside the chat, so the canvas is the board and an option is a page.
const DESIGN_FORMS_ON_CANVAS = [
    'This design stands on a canvas: every HTML page of the folder is an artboard of its own beside this chat, the most recently changed first, and the person opens one at a time. So never draw a board and never use the `ruimte-design` canvas meta.',
    'To explore, each option is a page of its own, a single design at its real width (390 for a phone, 1440 for a desktop) as tall as its content, named by its round, its letter and a short label (`2a Onboarding.html`). A later round adds pages and leaves the earlier ones exactly as they were; ids are never reused or renumbered. Refer to an option in the chat as plain `2a`, and end a round with one line of two or three follow-ups the person could send, such as "more like 2a with the type of 1c".',
    'To build out one direction, a page is a full-size prototype: a responsive page that scrolls like a site, with real interactions, and its variants offered as tweaks.',
    "Every page paints everything itself: background, colors and fonts, never the theme variables the page receives, since a design has its own look whatever Ruimte's is."
];

/*
 * How a design is made here, for a chat beside a Design view and a hidden design agent alike. Every
 * convention a tool of the view reads (the canvas meta, the option ids, the tweaks) is spelled out,
 * since the view finds an option or a tweak only by them, also in a folder opened as a Design later.
 */
const DESIGN_CRAFT = {
    work: 'Work like a designer.',
    context:
        'Then gather context before you draw: the theme and tokens, components, screens, copy and brand of this project or of what the person points you at, and copy the assets you need into `assets/` beside the page. A design rooted in what exists is better than one from scratch; invent colors, type and patterns only where there is nothing to follow.',
    options:
        'Give three or more options that differ on axes you can name (layout, density, tone, hierarchy, interaction, metaphor), from the expected to the bolder; never shades of one idea. Keep to what was asked: no filler sections, decoration or content nobody requested, and where you lack an icon, image or component, draw a clear placeholder rather than a poor attempt.',
    tweaks: 'Tweaks are declared in the page as `<script type="application/json" id="ruimte-tweaks">` holding an object of entries such as `"accent": {"label": "Accent", "type": "color", "options": ["#5b5bd6", "#e5484d"], "value": "#5b5bd6"}`, with the types color, range (`min`, `max`, `step`, `unit`), select (`options`), toggle and text. The view draws their controls and saves a person\'s values into `value`. Read them as `var(--tweak-accent)` in CSS, as `[data-tweak-nav="tabs"]` on the root element, or from `window.ruimteTweaks` and the `ruimte:tweaks` event. Add two or three for what editing in place cannot do (a layout variant, a flag that changes many elements, density), never for a single color or a piece of copy.',
    answers:
        'answer with the tools of the view: a comment on an element, text they changed in place, styles they set by hand, a drawing over the page, or tweaks. Each reaches you as a message that names the page, the option, a CSS selector and a piece of the markup; change exactly that element and leave the rest of the design as it is.',
    edits: 'A `<style id="ruimte-edits">` block holds the styles a person set by hand, as rules with `!important`. Leave it alone, except that a rule for an element you change goes with that change, and when they ask you to fold it in, move each rule into the source of its element and remove the block.',
    pages: 'Write each page as one self-contained HTML file in that folder with a descriptive name, such as `Onboarding.html`, assets by relative path and libraries from a public CDN; these files are the exception to keeping visual sources outside the project. The folder holds only pages meant for the person. Write anything you try or check outside it, or remove it before the turn ends.',
    check: "Before you end a turn, check every page you changed with `visual_preview` at its width. Name the page's path as `design_page` instead of passing `html`, so it draws with the folder's files as the person sees it. Fix what the console reports; a board draws without its pan and zoom there."
};

/* What a chat beside a Design view is told: the craft, and how the person there sees the pages and talks back. */
function designNote(path: string, onCanvas: boolean): string {
    return [
        `You are a designer working with the person on a design in the folder \`${path}\`, also when you run in another checkout. They see each HTML page of that folder beside this chat, pick one at a time, and every write shows at once.`,
        `They ${DESIGN_CRAFT.answers}`,
        DESIGN_CRAFT.work,
        "When a request starts something new or leaves the audience, the content, the look or the number of options open, ask first, in one round: put every question you need into one call of your CLI's own question tool, each with a few concrete options and your default first, and skip what the request already settles.",
        DESIGN_CRAFT.context,
        ...(onCanvas ? DESIGN_FORMS_ON_CANVAS : DESIGN_FORMS_IN_VIEW),
        DESIGN_CRAFT.options,
        DESIGN_CRAFT.tweaks,
        DESIGN_CRAFT.edits,
        'Use text the person gives you word for word; style it, but rewrite it only when they ask. For a small request, change only what was asked; for a significant revision, copy the page and change the copy (`Onboarding v2.html`).',
        DESIGN_CRAFT.pages,
        'Never show a design with `visual_show`, since the view shows the folder.',
        DESIGN_CRAFT.check,
        'Then reply in a sentence or two: what you made and what to look at.'
    ].join(' ');
}

const MIB = 1024 * 1024;

/*
 * What a hidden design agent hears beside its task: the same craft for its folder, in the form of a Design
 * view, since the card of its task opens the folder as one beside this agent's own thread. Nobody sits
 * beside it while it works, so it asks nothing until the person writes to it.
 */
export function designTaskNote(path: string): string {
    return [
        `You are a designer making a design in the folder \`${path}\` for the chat that started you. Its brief answers what a designer would ask, so ask nothing: settle what it leaves open yourself and state your assumptions on the page. That chat shows a card of your task with each page you write.`,
        `From the card the person opens the design, sees each page beside your own thread and may write to you there. They also ${DESIGN_CRAFT.answers}`,
        DESIGN_CRAFT.work,
        DESIGN_CRAFT.context,
        ...DESIGN_FORMS_IN_VIEW,
        DESIGN_CRAFT.options,
        DESIGN_CRAFT.tweaks,
        DESIGN_CRAFT.edits,
        DESIGN_CRAFT.pages,
        `A page with what it carries stays under ${DESIGN_PAGE_MAX_BYTES / MIB} MiB, and an asset under ${DESIGN_ASSET_MAX_BYTES / MIB} MiB.`,
        'Never show a page with `visual_show`; the card shows your pages.',
        DESIGN_CRAFT.check,
        'End with the path of every page you made, relative to the project folder, the one to look at first named first.'
    ].join(' ');
}

/* Who hears about Home as its session starts: the chat a person asks from there, or the run of a routine in Chats, which nobody sits beside. */
export type HomeNoteRole = 'chat' | 'routine';

const HOME_ROLE_NOTES: Record<HomeNoteRole | 'visitor', string> = {
    chat: 'You are a chat of Home on one device of the person. They may go on in this chat while your answer is open, and once they close it their next question starts a new chat that knows nothing of this one, so whatever has to stay goes on the page. A line in front of a message names the device, the revision of its page and the cards that stand there now, each with its id, column and title. Call `home_read` only when you need what a card says or the page of another device. A change goes to your own device, unless the person names others or asks for all of them. First decide which of two things the message is. A question wants to know something now ("Which pull requests wait on me?", "What did the agents do yesterday?", "Is the release out?"). Answer it in your reply and leave the page as it is: call no `home_layout`, `home_fill` or `home_card`, however long the answer or the list. Start with the answer itself in one or two sentences, since your last reply is what the person sees over the page, and put a UI block under them only where a table or numbers read better; it shows there too. When they ask to keep an answer on Home, put it on the page as a card. A change is about the page: the person asks to show, add, move, rewrite, follow or remove something ("Show what changed this week", "Keep an eye on the builds"), also when they do not name Home. Put that on the page and reply in one or two sentences without a UI block. A message that asks for both gets both. When you cannot tell, answer it as a question and offer in one sentence to put it on the page.',
    routine: 'This run may write Home. It has no device it was asked from, so name the devices your brief means in `devices`, after `home_read` lists them.',
    visitor:
        'Change Home only when the person asks you to. `tool_list` prints these four tools and `tool_run` runs them. Nobody asks you from a device, so name the ones the person means in `devices`, after `home_read` lists them; it also prints the id of your own project. Add or change one card with `home_card`, and use `home_layout` only for a page the person wants written anew. A card marked hidden is not yours to read: keep it by giving only its id.'
};

/*
 * The blocks and props a card draws that the catalog does not name to an agent yet, since a chat may still be open in
 * a client that cannot draw them. A Home that cannot either shows their text.
 */
export const HOME_BLOCKS_NOTE = [
    'A card also takes blocks and props that the list of components leaves out.',
    '`<Schedule><Each items={$runs} as="run"><Run at={run.at} state={run.state} project={run.projectId}>{run.title}</Run></Each></Schedule>` shows what is planned, read from `routines` or written with a time, a date or words such as "Every Monday" in `at`.',
    '`<Countdown until="2027-01-29" from="2026-12-01">The site goes live</Countdown>` counts down to a moment by itself; without `from` it draws no bar.',
    '`<Projects><Project id="<projectId>" name="acme-web">Version 2 is live</Project></Projects>` says a thing about each of a few projects, and a lone `<Project id="<projectId>" name="acme-web"/>` is a chip in a sentence; both open the project.',
    'News is `<Sources layout="feature">` with a Source per item, whose `detail` says why it matters; the first is drawn large, so put the one that matters most there. A `feed` you show whole is a plain list: `<Sources><Each items={@Filter($news, item, item.url != null)} as="item"><Source title={item.title} url={item.url}/></Each></Sources>`. For a summary in your own words, write the text and put `<Sources layout="hosts">` under it.',
    '`<Weather condition="partly" temperature={4} facts={["Wind SW 4", "Sunset 16:41"]}>Dry until 14:00, then rain</Weather>` is the weather and `<NowPlaying title="Random Access Memories" detail="Daft Punk" place="Living room"/>` what plays. No source keeps either up to date, so look them up as you write, say in the `note` of the card for when the weather holds, and leave `position` out.',
    '`<Lines><Line tone="success">The release is live</Line></Lines>` holds a few short remarks.',
    '`<Stats layout="rows">` gives each number a line, which suits a `trend`; `<Progress layout="segments">` and `<Parts layout="bar">` are the other form of these two.',
    'A Chart with one series takes `target` with `good="below"` or `good="above"` to color its best bars, `now` to mark this hour, and a sentence between its tags that says what it shows.',
    'Set `badge` and `tone` on a Summary to say in two or three words how something stands, and make a few words of a text **bold** where they carry it.'
].join(' ');

/*
 * What an agent that writes Home hears; a `visitor` is any other agent, which reads it from `guide` once a person
 * asks it for something there. `catalogFence` is set for one that was not told about UI blocks already.
 */
export function homeNote(role: HomeNoteRole | 'visitor', reach: boolean, catalogFence: string | undefined): string {
    const sources = homeSourceExamples()
        .map(({ name, args, fields }) => `${name} ${args}${fields === null ? '' : ` with ${fields.join(', ')}`}`)
        .join('; ');

    return [
        "Home is the page a person opens Ruimte on, one per device and each with cards of its own. Beside Ruimte's own column it has two columns you fill, `first` and `second`; a card with `wide` takes both while all three fit. A narrower screen shows one or two columns at a time, which the person pages through in that order, and a wide card then leads `first`, so put what matters most in `first`. `home_read` lists the devices and prints a page, `home_layout` sets which cards stand where, `home_fill` fills one of them, and `home_card` puts one card on, replaces it or takes it off and leaves the rest alone. `home_layout` needs the `revision` you know the page by, the newest one you were given: `home_read` prints it, and so does every write. It is refused once somebody else wrote the page since.",
        HOME_ROLE_NOTES[role],
        'A title is a label of one to three words that says what the card is about ("Releases", "Tonight"), never a sentence. The news itself stands in the block and in the heading of the page. The `note` of a card says its span or its source in a few words, such as "since Monday". A person may be watching the page while you work and wants to see something at once. So the first thing you do for a card you add or write anew is `home_layout`, also for a single one, in your first call and before you look anything up, with the title of each card. The cards that stay go along by their id, without a title. To move one or make it wide, add only its new `column` or `wide`: it keeps what it says and needs no `home_fill`. Then call `home_fill` for one card at a time, first those that only read live data, which need no looking up, then each other card as soon as you know what it says and before you look up the next. Give the page its heading with the last one, never one that says you are still at work. A card holds the thing itself, never only the names of what it is about or where to find it: a card about news lists the headlines, each with its time and a link. Headlines and other news come from the live source `feed`, which reads the RSS or Atom address of a site by itself and stays up to date: give each site a query and a table of its own, leave a kind of item out with `without` or keep one with `only` (words in the title, the category or the address, such as ["/downloads/"]), and look an address up when you do not know it. What no source gives you look up now, with your web search or by fetching the page or the feed, before you fill the card, and you never write it from memory. When you cannot reach it, leave the card empty and say so in your reply. A refused `home_fill` wrote nothing, so put right what it names and call it again in the same turn. A card still empty when your turn ends goes, or says again what it said before. Keep to a few cards a person takes in at a glance, keep the id of a card you write again, and leave cards nobody asked you to change as they are.',
        ...(catalogFence === undefined
            ? []
            : [uiSessionNote({ fenceLanguage: catalogFence, catalog: 'names', detailHint: UI_DETAIL_HINT }) + UI_CHILDREN_NOTE]),
        `The body of a card is Ruimte UI markup without a fence, and shows no Image, Gallery, Compare or Model. A choice on a card starts a new chat of Home, which knows only the label and the context of that choice, so let these say what is meant. Prefer live data over numbers you type, which go stale: $rows = @Query("source", {args}), read in items={$rows} as="row" as {row.title}. Only a card reads these sources, where \`project\` null means every project open on this machine but Chats, and for routines Chats too, and never another machine of the person: ${sources}. In a Table, name the few columns that matter and give each Column a \`title\` in the person's language, a state \`as="tag"\` with \`tones\`, a time \`as="date"\` and what is used of a plan \`as="percent"\`. A row with a \`url\` opens it when the person presses the row, so give the url no column; that goes for rows you looked up and wrote as $rows = [{...}] too, which is how a card lists headlines or links. A list is cut off and does not say so: each of these at ${HOME_MAX_ROWS} rows, pulls at the ${HOME_MAX_PULLS} newest of a code host, pulls and ci at ${HOME_MAX_CHECKOUTS} checkouts, and a code host that does not answer is left out while there is something else to show. So never present a count as a total. projects takes the state open, closed or all, last opened first, and with \`days\` only those worked in over so many days, 1 being today; a list of everything the person worked on asks for the state all. A $name holds only literal JSON or one @Query, so @Filter, @Count and the like stand where they are read: items={@Filter($rows, row, row.state == "open")}. agents misses a chat nobody opened since Ruimte started. The state of an agent is ${HOME_ROWS.agents.shape.state.options.join(', ')}, that of ci ${HOME_ROWS.ci.shape.state.options.join(', ')}, and the lastState of a routine ${HOME_ROWS.routines.shape.lastState.unwrap().options.join(', ')}. ${HOME_PROJECT_SOURCES.join(', ')} need \`project\` on the card, the id of an open project. A person sees what a card reads and you do not, so never claim to know it.`,
        HOME_BLOCKS_NOTE,
        'For a Home that is written again every morning, propose a routine with `routine_new`, whose brief says what to look up and which devices to write; it runs once the person approves it.',
        ...(reach
            ? []
            : [
                  'You cannot read the other open projects yourself. When that is what the person asks for, say they can turn on "Agents may reach all open projects" under Agents in the settings.'
              ])
    ].join(' ');
}

interface HomePromptDevice {
    id: string;
    name: string;
    kind: string;
    page: { rev: number; heading: { title: string } | null; cards: readonly { id: string; column: string; wide?: boolean; title: string }[] };
}

/* What a chat of Home hears in front of a prompt: its device, and what stands there, so it need not read the page before it changes it. */
export function homePromptNote({ page, ...device }: HomePromptDevice, card: string | null): string {
    const from = `Ruimte: this message comes from ${JSON.stringify(device.name)} (${device.kind}, device ${device.id})`;

    const cards = page.cards.map(({ id, column, wide, title }) => `${id} (${column}${wide === true ? ', wide' : ''}) ${JSON.stringify(title)}`);
    const heading = page.heading === null ? 'no heading' : `the heading ${JSON.stringify(page.heading.title)}`;
    const stands =
        cards.length === 0
            ? `Its page (revision ${page.rev}) has ${heading} and no cards.`
            : `Its page (revision ${page.rev}) has ${heading} and these cards: ${cards.join('; ')}.`;

    return `${from}${card === null ? '' : `, where the person pressed a choice on the card ${JSON.stringify(card)}`}. ${stands}`;
}

export interface ChatPromptOptions {
    sources: ContextSource[];
    depth: number;
    standalone?: boolean;
    computer?: boolean;
    visuals?: boolean;
    databases?: boolean;
    reach?: boolean;

    /* The fence the chat core compiles UI blocks under (`ChatCore.uiFence`), which the note about blocks teaches. */
    uiFence?: string;

    extensionSources?: readonly ExtensionSourceNote[];

    design?: { folder: string; onCanvas: boolean } | null;

    home?: HomeNoteRole | null;
}

/* The part of a chat's prompt that is about Ruimte's tools, without the names of what is linked. */
export function chatNote({
    sources,
    depth,
    standalone,
    computer,
    visuals,
    databases,
    reach,
    uiFence,
    extensionSources,
    design,
    home
}: ChatPromptOptions): string {
    const designs = design === null || design === undefined;
    const onHome = home !== null && home !== undefined;
    const tools = toolsNote({
        depth,
        standalone,
        computer,
        device: linksDevice(sources),
        visuals,
        databases,
        reach,
        designs,
        onHome,
        uiFence,
        extensionSources
    });

    return [
        tools,
        ...(designs ? [] : [designNote(design.folder, design.onCanvas)]),
        ...(!onHome ? [] : [homeNote(home, reach === true, visuals === true && depth === 0 ? undefined : uiFence)])
    ].join(' ');
}

/*
 * What an agent is told once at the start of a chat process, so it knows the tools without being
 * nagged every turn. Claude Code takes it as a system prompt and Codex as a thread's developer instructions.
 */
export function chatPrompt(options: ChatPromptOptions): string {
    const note = chatNote(options);
    const prompt = contextPrompt(options.sources);
    return prompt === null ? note : `${note} ${prompt}`;
}

/*
 * The tools note goes only with a session start, so it is not repeated on every prompt. Every hook names
 * what is linked and carries the queued messages; a prompt also says which links came and went.
 */
export function hookContext(
    event: string,
    sources: ContextSource[],
    turn: {
        changed?: string | null;
        messages?: readonly string[];
        depth?: number;
        tools?: boolean;
        computer?: boolean;
        standalone?: boolean;
        reach?: boolean;
    } = {}
): string | null {
    const start = event === 'SessionStart';
    const hint = contextHint(sources);
    const parts = [
        ...(start && turn.tools !== false
            ? [
                  toolsNote({
                      depth: turn.depth ?? 0,
                      standalone: turn.standalone,
                      terminal: true,
                      computer: turn.computer === true,
                      device: linksDevice(sources),
                      reach: turn.reach === true
                  })
              ]
            : []),
        ...(hint === null ? [] : [hint]),
        ...(start || !turn.changed ? [] : [turn.changed]),
        ...(turn.messages ?? [])
    ];
    return parts.length === 0 ? null : parts.join(' ');
}

/*
 * What an agent that already knows the tools must hear at the start of its next turn: which
 * links came and went since the previous one. Null when the set is the same, so a chat is
 * never nagged. Sources are matched by id; a renamed one is not a change.
 */
export function contextChangeNote(previous: ContextSource[], current: ContextSource[]): string | null {
    const before = new Set(previous.map((source) => source.id));
    const after = new Set(current.map((source) => source.id));
    const added = current.filter((source) => !before.has(source.id));
    const removed = previous.filter((source) => !after.has(source.id));
    if (added.length === 0 && removed.length === 0) {
        return null;
    }
    const parts = ['Ruimte: the linked context changed since your last turn.'];
    if (added.length > 0) {
        parts.push(`Added: ${nameSources(added)}.`);
    }
    if (removed.length > 0) {
        parts.push(`Removed: ${nameSources(removed)}.`);
    }
    parts.push(current.length === 0 ? 'Nothing is linked now.' : '`context_list` lists it and `context_read` reads one item.');
    return parts.join(' ');
}

/*
 * What a chat of a design hears at the start of its next turn once its design's folder moved, as
 * sharing it or moving it between a canvas and a view of its own does. Its CLI was told the old
 * folder when it started; null while the folder is the one it knows.
 */
export function designMovedNote(previous: string | null, current: string | null): string | null {
    if (previous === null || current === null || previous === current) {
        return null;
    }

    return `Ruimte: the pages of your design now live in \`${current}\`. Read and write them there from now on, never in \`${previous}\`.`;
}
