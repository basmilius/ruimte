interface Fiber {
    flags: number;
    type: unknown;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
}

// React's own mark for a component whose function ran in this commit.
const PERFORMED_WORK = 1;

function nameOf({ type }: Fiber): string | null {
    // A component is its function, or what `memo` wraps around one.
    const component = typeof type === 'function' ? type : (type as { type?: unknown } | null)?.type;

    return typeof component === 'function' ? component.name : null;
}

/* The tree React committed last under `host`. It has no public door; React DevTools reads the same field. */
function committedTree(host: HTMLElement): Fiber {
    const key = Object.keys(host).find((name) => name.startsWith('__reactContainer$'));

    if (key === undefined) {
        throw new Error('React keeps its root under another name now, so nothing can be counted');
    }

    return (host as unknown as Record<string, { stateNode: { current: Fiber } }>)[key]!.stateNode.current;
}

/* Counts which components ran, by name. Hand `onCommit` to `renderApp`, and `during` answers what ran while its steps did. */
export function componentRenders(host: HTMLElement) {
    // React keeps a fiber it did not render, with everything under it, so one this has not met was built in this commit.
    const seen = new WeakSet<Fiber>();
    let counts: Record<string, number> = {};

    return {
        onCommit(): void {
            const stack = [committedTree(host)];

            while (stack.length > 0) {
                const fiber = stack.pop()!;

                if (seen.has(fiber)) {
                    continue;
                }

                seen.add(fiber);

                if (fiber.alternate !== null) {
                    seen.delete(fiber.alternate);
                }

                const name = nameOf(fiber);

                if (name !== null && (fiber.flags & PERFORMED_WORK) !== 0) {
                    counts[name] = (counts[name] ?? 0) + 1;
                }

                for (let child = fiber.child; child !== null; child = child.sibling) {
                    stack.push(child);
                }
            }
        },
        async during(steps: () => Promise<void>): Promise<Record<string, number>> {
            counts = {};
            await steps();

            return counts;
        }
    };
}
