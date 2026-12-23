/*
 * The page of a test host: draws a surface with the project's own React into the page a `*.dom.test.tsx` file has,
 * and waits for what React does after each step, over turns of the event loop rather than a clock.
 */
import type * as PublicTesting from '../../../../packages/extension/testing';
import { fromProject, nodeContextOf, react, type ReactDomClient, type ReactModule } from './test-react.ts';

type Screen = PublicTesting.TestScreen;
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

// Turns of the event loop a step waits for React before it gives up; no wall clock is read.
const MAX_TURNS = 200;
const SUSPENDED = 'ruimte-suspended';
const PRESSABLE = 'button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"], summary, label';

// What is on the page, by what takes it off, with what waits until React is done with it.
const mounted = new Map<() => void, () => Promise<void>>();

/*
 * A step inside React's `act`, which renders what it scheduled and shows what resolved without a timer of its own, so a
 * test under fake timers moves on. The flag is on only for the step: an update a test makes itself draws unwarned.
 */
async function step(module: ReactModule, work: () => unknown): Promise<void> {
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = scope.IS_REACT_ACT_ENVIRONMENT;

    scope.IS_REACT_ACT_ENVIRONMENT = true;

    try {
        await module.act(async () => {
            await work();
        });
    } finally {
        scope.IS_REACT_ACT_ENVIRONMENT = before;
    }
}

/* One turn of the event loop: `setImmediate`, which the fake timers of `bun test` leave running, unlike `setTimeout`. */
function turn(module: ReactModule): Promise<void> {
    return step(module, () => new Promise((resolve) => setImmediate(resolve)));
}

/* Does something a person does outside a screen, and answers once every screen drew what it changed. */
export async function drawn(work: () => void): Promise<void> {
    if (mounted.size === 0) {
        work();

        return;
    }

    await step(react(), work);

    for (const settled of [...mounted.values()]) {
        await settled();
    }
}

export function unmountAll(): void {
    for (const unmount of [...mounted.keys()]) {
        unmount();
    }
}

function textOf(element: Element): string {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/* The names a person knows an element by. */
function namesOf(element: Element): string[] {
    return [element.getAttribute('aria-label') ?? '', textOf(element)].filter((name) => name !== '');
}

/* The names a person knows a field by. */
function fieldNamesOf(container: HTMLElement, field: Field): string[] {
    const labels = [
        ...[...container.querySelectorAll('label[for]')].filter((label) => field.id !== '' && label.getAttribute('for') === field.id),
        ...(field.getAttribute('aria-labelledby') ?? '').split(/\s+/).flatMap((id) => [...container.querySelectorAll('[id]')].filter((each) => each.id === id)),
        ...[field.closest('label')].filter((label) => label !== null)
    ];

    return [field.getAttribute('placeholder') ?? '', field.name, field.getAttribute('aria-label') ?? '', ...labels.map(textOf)].filter((name) => name !== '');
}

/* The one element left of these, without those another of them stands in. A throw names each when more than one is left. */
function only<Found extends HTMLElement>(elements: Found[], sought: string, namesFor: (element: Found) => string[]): Found | null {
    const innermost = elements.filter((element) => !elements.some((other) => other !== element && element.contains(other)));

    if (innermost.length > 1) {
        const each = innermost.map((element) => `<${element.tagName.toLowerCase()}> ${namesFor(element)[0] ?? ''}`);

        throw new Error(`${innermost.length} elements here go by ${sought}: ${each.join(', ')}. Name it in full, or hand over the element itself`);
    }

    return innermost[0] ?? null;
}

/* What goes by `text`: something a person presses before anything else, and one with exactly that name before one that holds it. */
function findIn(container: HTMLElement, text: string): HTMLElement | null {
    for (const among of [PRESSABLE, '*']) {
        const elements = [...container.querySelectorAll<HTMLElement>(among)];

        for (const goes of [(name: string) => name === text, (name: string) => name.includes(text)]) {
            const found = only(
                elements.filter((element) => namesOf(element).some(goes)),
                text,
                namesOf
            );

            if (found !== null) {
                return found;
            }
        }
    }

    return null;
}

function fieldIn(container: HTMLElement, name: string): Field | null {
    const fields = [...container.querySelectorAll<Field>('input, textarea, select')];
    const named = (goes: (each: string) => boolean): Field | null =>
        only(
            fields.filter((field) => fieldNamesOf(container, field).some(goes)),
            name,
            (field) => fieldNamesOf(container, field)
        );

    return named((each) => each === name) ?? named((each) => each.includes(name));
}

async function settle(module: ReactModule, check: () => unknown, failure: () => string): Promise<void> {
    let last: unknown = null;

    for (let turns = 0; turns < MAX_TURNS; turns++) {
        try {
            if (check() !== false) {
                return;
            }

            last = null;
        } catch (e) {
            last = e;
        }

        await turn(module);
    }

    throw last instanceof Error ? last : new Error(failure());
}

function needsPage(): void {
    if (typeof document === 'undefined') {
        throw new Error('render draws into a page: name the test file *.dom.test.tsx, and ruimte extension test gives it one');
    }
}

/* The component and props of a definition, with its lazy import loaded, or a component of the test's own. */
async function drawable(target: object, options: { params?: unknown; context?: object; props?: object }): Promise<[unknown, object]> {
    if ('frame' in target) {
        throw new Error('A frame surface runs in its own page in Ruimte; render draws component surfaces');
    }

    if (typeof target === 'object' && 'component' in target && typeof target.component === 'function') {
        const loaded = (await (target.component as () => Promise<{ default: unknown }>)()).default;

        return [loaded, { params: options.params, ...(options.context === undefined ? {} : { context: options.context }), ...options.props }];
    }

    return [
        target,
        {
            ...(options.params === undefined ? {} : { params: options.params }),
            ...(options.context === undefined ? {} : { context: options.context }),
            ...options.props
        }
    ];
}

/* `isAsking` says whether an answer on screen is asked again, which a step gives the turns to come. */
export async function render(
    target: object,
    options: { node?: string; params?: unknown; context?: object; props?: object } = {},
    isAsking: () => boolean = () => false
): Promise<Screen> {
    needsPage();

    const module = react();
    const { createRoot } = fromProject<ReactDomClient>('react-dom/client');
    const [component, props] = await drawable(target, options);
    const container = document.createElement('div');
    const failure: { error: unknown } = { error: null };
    const first = { committed: false };

    // Beside the surface under one Suspense, so its effect runs only once the surface itself is on the page.
    const Committed = (): null => {
        module.useEffect(() => {
            first.committed = true;
        });

        return null;
    };

    // A surface that throws while it draws rejects the render, where Ruimte would show it failed in its own rectangle.
    class Boundary extends module.Component {
        static getDerivedStateFromError(error: unknown): object {
            failure.error = error;

            return { failed: true };
        }

        render(): unknown {
            return (this.state as { failed?: boolean } | null)?.failed === true ? null : (this.props as { children?: unknown }).children;
        }
    }

    document.body.append(container);

    // The render rejects with what the boundary caught, so React need not print it too.
    const root = createRoot(container, { onCaughtError: () => undefined });
    const unmount = (): void => {
        if (mounted.delete(unmount)) {
            root.unmount();
            container.remove();
        }
    };
    const after = async (): Promise<void> => {
        await turn(module);

        // One that never answers holds up nothing, since what was on screen still is.
        for (let turns = 0; turns < MAX_TURNS && isAsking(); turns++) {
            await turn(module);
        }

        // A surface that still shows its fallback rejects the step, so a click never resolves on a page that is not there yet.
        await settle(
            module,
            () => failure.error !== null || container.querySelector(SUSPENDED) === null,
            () => `It is still waiting for what it suspends on, after ${MAX_TURNS} turns`
        );

        if (failure.error !== null) {
            const { error } = failure;

            failure.error = null;
            throw error;
        }
    };

    mounted.set(unmount, after);

    try {
        await step(module, () =>
            root.render(
                module.createElement(
                    Boundary,
                    null,
                    module.createElement(
                        module.Suspense,
                        { fallback: module.createElement(SUSPENDED) },
                        module.createElement(nodeContextOf(module).Provider, { value: options.node ?? null }, module.createElement(component, props)),
                        module.createElement(Committed)
                    )
                )
            )
        );
        await settle(
            module,
            () => failure.error !== null || first.committed,
            () => `It is still waiting for what it suspends on, after ${MAX_TURNS} turns`
        );
        await after();
    } catch (e) {
        unmount();

        throw e;
    }

    return {
        container,
        text: () => textOf(container),
        find: (text) => findIn(container, text),
        async click(target) {
            const element = typeof target === 'string' ? findIn(container, target) : target;

            if (element === null) {
                throw new Error(`Nothing says ${target} here. The page says: ${textOf(container)}`);
            }

            // The page of a test has a label press its control even after the control took the click itself, which counts it twice.
            const pressed = element.matches('[role="checkbox"], [role="switch"], [role="radio"]') ? (element.closest('label') ?? element) : element;

            await step(module, () => (pressed as HTMLElement).click());
            await after();
        },
        async type(target, text) {
            const field = typeof target === 'string' ? fieldIn(container, target) : target;

            if (field === null || !('value' in field)) {
                throw new Error(`No field ${String(target)} here`);
            }

            if (field instanceof HTMLSelectElement) {
                const option = [...field.options].find((each) => textOf(each) === text || each.value === text);

                if (option === undefined) {
                    throw new Error(`${String(target)} has no option ${text}. It has ${[...field.options].map(textOf).join(', ')}`);
                }

                await step(module, () => {
                    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(field, option.value);
                    field.dispatchEvent(new Event('change', { bubbles: true }));
                });
                await after();

                return;
            }

            // Through the element's own setter, so React sees a change as it does when a person types.
            const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;

            await step(module, () => {
                Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, text);
                field.dispatchEvent(new Event('input', { bubbles: true }));
            });
            await after();
        },
        until: (check) => settle(module, check, () => `Still not so after ${MAX_TURNS} turns. The page says: ${textOf(container)}`),
        unmount
    };
}
