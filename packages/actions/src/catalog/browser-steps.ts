import { z } from 'zod';

/* The steps of `browser_run`, which an agent writes from the `guide` topic `browser_steps`. */

const MAX_TEXT = 500;
/* The longest text one `fill` types and the longest script one `eval` runs. */
const MAX_VALUE = 20_000;
export const BROWSER_RUN_MAX_STEPS = 20;
export const BROWSER_WAIT_MAX_S = 40;

const text = z.string().min(1).max(MAX_TEXT);

/* What finds an element: one of these fields, `name` beside `role` and `nth` beside any. */
const locatorFields = {
    role: text.optional(),
    name: text.optional(),
    label: text.optional(),
    text: text.optional(),
    testId: text.optional(),
    css: text.optional(),
    nth: z.number().int().min(1).max(1000).optional()
};

const FINDERS = ['role', 'label', 'text', 'testId', 'css'] as const;

export type BrowserLocator = { [Key in keyof typeof locatorFields]?: z.infer<(typeof locatorFields)[Key]> };

function finders(step: BrowserLocator): number {
    return FINDERS.filter((field) => step[field] !== undefined).length;
}

const NEEDS_TARGET = `needs one of ${FINDERS.join(', ')}`;
const NAME_WITH_ROLE = 'name goes with role';

function oneTarget(step: BrowserLocator, context: z.RefinementCtx): void {
    if (finders(step) !== 1) {
        context.addIssue({ code: 'custom', message: NEEDS_TARGET });
    }
    strayName(step, context);
}

function strayName(step: BrowserLocator, context: z.RefinementCtx): void {
    if (step.name !== undefined && step.role === undefined) {
        context.addIssue({ code: 'custom', path: ['name'], message: NAME_WITH_ROLE });
    }
}

/* For a step that takes a target or does without: more than one is a mistake, and so is what only narrows one. */
function targetOrNone(step: BrowserLocator, context: z.RefinementCtx): void {
    if (finders(step) > 1 || (finders(step) === 0 && step.nth !== undefined)) {
        context.addIssue({ code: 'custom', message: NEEDS_TARGET });
    }
    strayName(step, context);
}

export const BrowserStepSchema = z.discriminatedUnion('do', [
    z
        .strictObject({
            do: z.literal('click'),
            ...locatorFields,
            button: z.enum(['left', 'right', 'middle']).optional(),
            count: z.number().int().min(1).max(3).optional()
        })
        .superRefine(oneTarget),
    z.strictObject({ do: z.literal('fill'), ...locatorFields, value: z.string().max(MAX_VALUE) }).superRefine(oneTarget),
    z.strictObject({ do: z.literal('press'), ...locatorFields, key: z.string().min(1).max(64) }).superRefine(targetOrNone),
    z.strictObject({ do: z.literal('select'), ...locatorFields, option: z.string().max(MAX_TEXT) }).superRefine(oneTarget),
    z.strictObject({ do: z.literal('hover'), ...locatorFields }).superRefine(oneTarget),
    z.strictObject({ do: z.literal('scroll'), ...locatorFields, to: z.enum(['up', 'down', 'top', 'bottom']).optional() }).superRefine((step, context) => {
        targetOrNone(step, context);
        if ((finders(step) === 0) === (step.to === undefined)) {
            context.addIssue({ code: 'custom', message: 'needs a target or to, and not both' });
        }
    }),
    z.strictObject({ do: z.literal('go'), url: z.string().min(1).max(8192) }),
    z.strictObject({ do: z.literal('back') }),
    z.strictObject({ do: z.literal('reload') }),
    z
        .strictObject({
            do: z.literal('wait'),
            ...locatorFields,
            gone: z.boolean().optional(),
            url: text.optional(),
            seconds: z.number().min(0.1).max(BROWSER_WAIT_MAX_S).optional()
        })
        .superRefine((step, context) => {
            targetOrNone(step, context);
            if (finders(step) === 1 ? step.url !== undefined : step.url === undefined && step.seconds === undefined) {
                context.addIssue({ code: 'custom', message: 'needs a target, url or seconds, and not both a target and url' });
            }
            if (step.gone !== undefined && finders(step) === 0) {
                context.addIssue({ code: 'custom', path: ['gone'], message: 'gone goes with a target' });
            }
        }),
    z.strictObject({ do: z.literal('eval'), script: z.string().min(1).max(MAX_VALUE) }),
    z.strictObject({ do: z.literal('look') }),
    z.strictObject({ do: z.literal('shot'), full: z.boolean().optional() }),
    z.strictObject({ do: z.literal('close') })
]);
export type BrowserStep = z.infer<typeof BrowserStepSchema>;
export type BrowserStepKind = BrowserStep['do'];

const TARGET = 'role [name] | label | text | testId | css, with [nth]';

/* What each step accepts, for the guide and for a refusal of that step. */
export const BROWSER_STEP_FIELDS: Readonly<Record<BrowserStepKind, string>> = {
    click: `${TARGET}, [button left|right|middle], [count 1-3]`,
    fill: `${TARGET}, value`,
    press: `key, [${TARGET}]`,
    select: `${TARGET}, option`,
    hover: TARGET,
    scroll: `${TARGET}, or to up|down|top|bottom`,
    go: 'url',
    back: 'no fields',
    reload: 'no fields',
    wait: `${TARGET}, [gone], [seconds]; or url, [seconds]; or seconds`,
    eval: 'script',
    look: 'no fields',
    shot: '[full]',
    close: 'no fields'
};

function isStepKind(value: unknown): value is BrowserStepKind {
    return typeof value === 'string' && Object.hasOwn(BROWSER_STEP_FIELDS, value);
}

/* The steps as an agent wrote them, or why the first wrong one is wrong and what that step accepts. */
export function readBrowserSteps(raw: readonly unknown[]): { steps: BrowserStep[] } | { problem: string; accepts: string } {
    const steps: BrowserStep[] = [];

    for (const [index, candidate] of raw.entries()) {
        const kind = typeof candidate === 'object' && candidate !== null ? (candidate as { do?: unknown }).do : undefined;

        if (!isStepKind(kind)) {
            return { problem: `step ${index + 1} needs do, the name of a step`, accepts: Object.keys(BROWSER_STEP_FIELDS).join(', ') };
        }

        const read = BrowserStepSchema.safeParse(candidate);

        if (!read.success) {
            const issue = read.error.issues[0]!;
            const field =
                issue.code === 'unrecognized_keys' ? `takes no ${issue.keys.join(', ')}` : [issue.path.join('.'), issue.message].filter(Boolean).join(': ');

            return { problem: `step ${index + 1}, ${kind}: ${field}`, accepts: `${kind} takes ${BROWSER_STEP_FIELDS[kind]}` };
        }

        steps.push(read.data);
    }

    const closes = steps.findIndex((step) => step.do === 'close');

    if (closes >= 0 && closes < steps.length - 1) {
        return { problem: `step ${closes + 1}, close: ends the session, so no step follows it`, accepts: 'close as the last step' };
    }

    return { steps };
}
