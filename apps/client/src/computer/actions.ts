import type { ToolRunStep } from '@adecore/agents-react';
import { TOOL_VERBS, type ComputerVerb } from '@/computer/tools';

type Call = Extract<ToolRunStep, { kind: 'call' }>;

export interface ComputerApp {
    name: string;
    /* Null while no call named it, such as an app the agent only opened by name. */
    bundleId: string | null;
}

export interface ComputerAction {
    id: string;
    createdAt: number;
    verb: ComputerVerb;
    /* What it was aimed at, in the words of the app; null when the call does not say, or when only typed text would. */
    object: string | null;
    app: ComputerApp | null;
    /* `held` is a call the agent may simply make again, such as one that waited for the person; `failed` is one that did not work. */
    state: 'running' | 'done' | 'held' | 'failed';
    /* The code of the refusal; null for a failure that names none. */
    code: string | null;
}

const ACT_VERBS: Readonly<Record<string, ComputerVerb>> = {
    click: 'click',
    type: 'type',
    key: 'key',
    'set-value': 'setValue',
    scroll: 'scroll',
    drag: 'drag'
};

/* Refusals the agent reads and goes on from by itself, or that only say the person has the Mac. */
const HELD = new Set([
    'awaiting-approval',
    'busy',
    'paused',
    'taken-over',
    'stopped',
    'stale-state',
    'desktop-unavailable',
    'desktop-changed',
    'not-in-session'
]);

/* Codes that say the desktop went away under the agent. */
export const DESKTOP_GONE: ReadonlySet<string> = new Set(['desktop-unavailable', 'desktop-changed']);

const REFUSAL = /^refused[\t ]([a-z-]+)/m;
// An element line of a state: `[12] Button "Send" (…)`, in a whole tree or in what changed of it.
const ELEMENT = /\[(\d+)\] [^\s"]+ "((?:[^"\\]|\\.)*)"/;
// An item of a menu listing: `  [7] Save (cmd+s) checked disabled >`, with only its title sure to be there.
const MENU_ITEM = /^\s*\[(\d+)\] (.+?)(?: \([^)]*\))?(?: checked)?(?: disabled)?(?: >)?$/;

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : null;
}

function verbOf({ tool, input }: Call): ComputerVerb {
    return TOOL_VERBS[tool] ?? ACT_VERBS[String(input.action)] ?? 'click';
}

/* So short a text sits in half the labels of an app, and tells nothing in one. */
const TELLING_CHARS = 3;

/* Keys as a person says them, unless they spell text. */
function shownKeys(keys: unknown): string | null {
    const combos = (Array.isArray(keys) ? keys : []).filter((combo): combo is string => typeof combo === 'string' && combo !== '');

    return combos.length === 0 || combos.some((combo) => [...combo].length === 1) ? null : combos.join(', ');
}

/* The text a call types, in lowercase. */
export function typedIn(input: Call['input']): string[] {
    const filled = Array.isArray(input.steps) ? input.steps.map((step: { value?: unknown } | null) => step?.value) : [];

    return [input.text, input.value, ...filled].flatMap((text) => (typeof text === 'string' && text.trim() !== '' ? [text.trim().toLowerCase()] : []));
}

function linesOf(call: Call): string[][] {
    return (call.output ?? '').split('\n').map((line) => line.split('\t'));
}

/* The app a call says it worked in. */
function answeredName(lines: readonly string[][]): string | null {
    const name = lines.find(([word]) => word === 'done')?.[2] ?? lines.find(([word]) => word === 'app')?.[1];

    return name === undefined || name === '' || name === '-' ? null : name;
}

/* Reads the calls in order, since a later one may name an element only by the number an earlier one gave it. */
/* Until the Mac answers, an app asked for by its bundle id goes by the last word of it. */
function appAskedFor(name: string): ComputerApp {
    const word = /^[\w-]+(?:\.[\w-]+)+\.([\w-]+)$/.exec(name)?.[1];

    return word === undefined ? { name, bundleId: null } : { name: word, bundleId: name };
}

class RunReader {
    private readonly apps = new Map<string, ComputerApp>();
    /* What the agent calls an app, by the name the Mac answered with: "Calculator" is "Rekenmachine" on a Dutch one. */
    private readonly names = new Map<string, string>();
    private readonly labels = new Map<string, Map<string, string>>();
    private readonly menuItems = new Map<string, string>();
    private readonly typed: string[];

    constructor(calls: readonly Call[], typed: readonly string[]) {
        this.typed = [...typed];

        // Over the whole run first, so an app does not change its name between a call and its answer.
        for (const call of calls) {
            const lines = linesOf(call);
            this.learnApps(lines);
            const asked = textOf(call.input.app);
            const answered = call.tool === 'computer_apps' ? null : answeredName(lines);

            if (asked !== null && answered !== null) {
                this.names.set(asked.toLowerCase(), answered);
            }
        }
    }

    read(call: Call): ComputerAction {
        this.typed.push(...typedIn(call.input));
        const lines = linesOf(call);
        const verb = verbOf(call);
        const app = verb === 'apps' ? null : this.appOf(call, lines);
        const object = this.objectOf(call, verb, app, lines);
        this.learnLabels(app, lines);

        return { id: call.id, createdAt: call.createdAt, verb, object, app, ...outcomeOf(call, lines) };
    }

    private learnApps(lines: readonly string[][]): void {
        for (const [word, name, bundleId, pid] of lines) {
            if (word === 'app' && name !== undefined && name !== '') {
                const app = { name, bundleId: bundleId === undefined || bundleId === '-' ? null : bundleId };

                for (const key of [name, bundleId, pid]) {
                    if (key !== undefined && key !== '-') {
                        this.apps.set(key.toLowerCase(), app);
                    }
                }
            }
        }
    }

    private appOf({ input }: Call, lines: readonly string[][]): ComputerApp | null {
        const asked = textOf(input.app);
        const name = answeredName(lines) ?? (asked === null ? null : (this.names.get(asked.toLowerCase()) ?? asked));

        return name === null ? null : (this.apps.get(name.toLowerCase()) ?? appAskedFor(name));
    }

    private objectOf(call: Call, verb: ComputerVerb, app: ComputerApp | null, lines: readonly string[][]): string | null {
        const { input } = call;

        if (verb === 'open') {
            return app?.name ?? null;
        }

        if (verb === 'menu') {
            return this.menuItemOf(input, app, lines);
        }

        if (verb === 'key') {
            return shownKeys(input.combo);
        }

        if (verb !== 'click' && verb !== 'type' && verb !== 'setValue' && verb !== 'drag' && verb !== 'read') {
            return null;
        }

        const target = lines.find(([word]) => word === 'target')?.[2];
        const element = textOf(input.element) ?? textOf(input.from);
        const label = target !== undefined && target !== '-' ? target : element === null ? undefined : this.labels.get(app?.name ?? '')?.get(element);

        return this.withoutTyped(label ?? null);
    }

    /* The path the Mac says it chose. An item asked for by its number in a listing goes by its title there until then. */
    private menuItemOf(input: Call['input'], app: ComputerApp | null, lines: readonly string[][]): string | null {
        for (const [word, text] of lines) {
            const match = word === 'menu' ? MENU_ITEM.exec(text ?? '') : null;

            if (match) {
                this.menuItems.set(`${app?.name ?? ''}\n${match[1]!}`, match[2]!);
            }
        }

        const asked = Array.isArray(input.item) ? textOf(input.item[0]) : null;

        if (asked === null) {
            return null;
        }

        const chosen = lines.find(([word, name]) => word === 'detail' && name === 'menu')?.[2];
        const path = chosen || (/^\d+$/.test(asked) ? (this.menuItems.get(`${app?.name ?? ''}\n${asked}`) ?? null) : asked);

        // The Window menu lists documents and messages by a title the agent may have typed, which stands last in the path.
        return this.withoutTyped(path?.split(' > ').at(-1) ?? null) === null ? null : this.withoutTyped(path);
    }

    /* Some apps name a field after what is in it, and what an agent typed is never told in the list. */
    private withoutTyped(label: string | null): string | null {
        const shown = label?.trim().toLowerCase() ?? '';
        const tells = this.typed.some((text) => text.includes(shown) || (text.length >= TELLING_CHARS && shown.includes(text)));

        return shown === '' || tells ? null : label;
    }

    private learnLabels(app: ComputerApp | null, lines: readonly string[][]): void {
        const name = app?.name ?? '';
        const labels = this.labels.get(name) ?? new Map<string, string>();

        for (const [word, text] of lines) {
            const match = word === 'tree' ? ELEMENT.exec(text ?? '') : null;

            if (match) {
                labels.set(match[1]!, match[2]!.replace(/\\(.)/g, '$1'));
            }
        }

        this.labels.set(name, labels);
    }
}

function outcomeOf(call: Call, lines: readonly string[][]): Pick<ComputerAction, 'state' | 'code'> {
    if (call.state === 'running') {
        return { state: 'running', code: null };
    }

    const code = REFUSAL.exec(call.output ?? '')?.[1] ?? null;

    if (code !== null) {
        return { state: HELD.has(code) || (code === 'timeout' && call.tool === 'computer_wait') ? 'held' : 'failed', code };
    }

    return { state: call.state === 'error' || lines.some(([word]) => word === 'stopped') ? 'failed' : 'done', code };
}

/*
 * What the agent did, in the words a person would use; its thoughts are not among them. `typed` is what it typed before
 * this run, since a title typed in one run may be chosen from a menu in a later one.
 */
export function computerActions(steps: readonly ToolRunStep[], typed: readonly string[] = []): ComputerAction[] {
    const calls = steps.filter((step) => step.kind === 'call');
    const reader = new RunReader(calls, typed);

    return calls.map((call) => reader.read(call));
}

/* The apps of a run by name, in the order the agent came to them. */
export function appsOf(actions: readonly ComputerAction[]): ComputerApp[] {
    const apps = new Map<string, ComputerApp>();

    for (const { app } of actions) {
        if (app !== null && (app.bundleId !== null || !apps.has(app.name))) {
            apps.set(app.name, app);
        }
    }

    return [...apps.values()];
}
