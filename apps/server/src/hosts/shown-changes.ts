import type { HostBranchChange, HostChange, HostCheckLogResult, HostUnreachableReason } from '@ruimte/contracts';
import { HostError, type HostCheckout, type HostProvider } from './provider.ts';
import type { HostRegistry } from './registry.ts';

// Under the minute at which a client asks again, and long enough for several windows to share one read.
const CHANGE_TTL_MS = 30_000;
// A host that refused, over its rate limit too, is left alone longer.
const FAILURE_TTL_MS = 120_000;

const UNREACHABLE: ReadonlySet<string> = new Set<HostUnreachableReason>(['gh-missing', 'gh-unauthenticated', 'gh-failed']);

function unreachableReason(e: unknown): HostUnreachableReason | null {
    return e instanceof HostError && UNREACHABLE.has(e.code) ? (e.code as HostUnreachableReason) : null;
}

/* Answers kept for a short while, with a read that is still out shared by whoever asks meanwhile. */
class ShortCache<Value> {
    private readonly entries = new Map<string, { until: number; failed: boolean; value: Promise<Value> }>();
    private readonly now: () => number;

    constructor(now: () => number) {
        this.now = now;
    }

    get(key: string, retry: boolean): Promise<Value> | null {
        const entry = this.entries.get(key);

        return entry === undefined || entry.until <= this.now() || (retry && entry.failed) ? null : entry.value;
    }

    keep(key: string, value: Promise<Value>): Promise<Value> {
        for (const [known, entry] of this.entries) {
            if (entry.until <= this.now()) {
                this.entries.delete(known);
            }
        }

        const entry = { until: this.now() + CHANGE_TTL_MS, failed: false, value };
        this.entries.set(key, entry);
        value.catch(() => {
            entry.failed = true;
            entry.until = this.now() + FAILURE_TTL_MS;
        });

        return value;
    }
}

interface ShownBranch {
    cwd: string;
    change?: HostBranchChange;
}

/* What a person sees of the changes on a host. It reads only when a client asks, and one read serves every client that asks shortly after. */
export class ShownChanges {
    private readonly registry: Pick<HostRegistry, 'here' | 'checkouts' | 'resolve'>;
    private readonly ofBranch: ShortCache<HostBranchChange | null>;
    private readonly whole: ShortCache<HostChange>;

    constructor(registry: Pick<HostRegistry, 'here' | 'checkouts' | 'resolve'>, now: () => number) {
        this.registry = registry;
        this.ofBranch = new ShortCache(now);
        this.whole = new ShortCache(now);
    }

    /*
     * The change of the branch checked out in each folder, read in one go per repository. A folder on no host, or a
     * branch without a change, comes back without one; a host that is out of reach is said once for all of them.
     */
    async branches(cwds: readonly string[], retry: boolean): Promise<{ branches: ShownBranch[]; unreachable?: HostUnreachableReason }> {
        const places = await Promise.all(
            cwds.map(async (cwd) => {
                const here = await this.registry.here(cwd).catch(() => null);

                return { cwd, here };
            })
        );
        const repos = new Map<string, { provider: HostProvider; checkout: HostCheckout; names: Set<string> }>();

        for (const { here } of places) {
            if (here !== null && here.branch !== null) {
                const key = `${here.provider.id}:${here.checkout.locator}`;
                const repo = repos.get(key) ?? { provider: here.provider, checkout: here.checkout, names: new Set() };
                repo.names.add(here.branch);
                repos.set(key, repo);
            }
        }

        const found = new Map<string, HostBranchChange>();
        let unreachable: HostUnreachableReason | null = null;

        await Promise.all(
            [...repos].map(async ([repo, { provider, checkout, names }]) => {
                try {
                    for (const [name, change] of await this.changesOf(repo, provider, checkout, [...names], retry)) {
                        found.set(`${repo}\n${name}`, change);
                    }
                } catch (e) {
                    const reason = unreachableReason(e);

                    // A repository the account cannot see has no change to show, which is no failure.
                    if (reason === null && !(e instanceof HostError)) {
                        throw e;
                    }

                    unreachable ??= reason;
                }
            })
        );

        return {
            branches: places.map(({ cwd, here }) => {
                const change = here === null ? undefined : found.get(`${here.provider.id}:${here.checkout.locator}\n${here.branch}`);

                return { cwd, ...(change === undefined ? {} : { change }) };
            }),
            ...(unreachable === null ? {} : { unreachable })
        };
    }

    async change(folder: string, ref: string): Promise<HostChange> {
        return (await this.read(folder, ref)).change;
    }

    async checkLog(folder: string, ref: string, wanted: { check: string; workflow?: string }, tail?: number): Promise<HostCheckLogResult> {
        const { change, provider, checkout } = await this.read(folder, ref);
        // Two workflows may each have a job of the same name.
        const check = change.checks.find(
            (candidate) => candidate.name === wanted.check && (wanted.workflow === undefined || candidate.workflow === wanted.workflow)
        );

        if (check === undefined) {
            throw new HostError('not-found', `${change.ref} has no check named ${wanted.check}`);
        }

        return { check, ...(await provider.checkLog(checkout, check, tail)) };
    }

    private async read(folder: string, ref: string): Promise<{ change: HostChange; provider: HostProvider; checkout: HostCheckout }> {
        const { provider, checkout, number } = await this.registry.resolve(folder, ref, null);
        const own = (await this.registry.checkouts(folder)).some(
            (candidate) => candidate.provider === checkout.provider && candidate.locator.toLowerCase() === checkout.locator.toLowerCase()
        );

        // The person's CLI reads every repository of their account, and a client gets only those of the project it names.
        if (!own) {
            throw new HostError('unknown-ref', `${ref} is not in a repository of this project`);
        }

        const key = `${provider.id}:${checkout.locator}#${number}`;
        const change = await (this.whole.get(key, true) ?? this.whole.keep(key, provider.change(checkout, number)));

        return { change, provider, checkout };
    }

    private async changesOf(
        repo: string,
        provider: HostProvider,
        checkout: HostCheckout,
        names: readonly string[],
        retry: boolean
    ): Promise<[string, HostBranchChange][]> {
        const reads = new Map<string, Promise<HostBranchChange | null>>();
        const missing: string[] = [];

        for (const name of names) {
            const kept = this.ofBranch.get(`${repo}\n${name}`, retry);

            if (kept === null) {
                missing.push(name);
            } else {
                reads.set(name, kept);
            }
        }

        if (missing.length > 0) {
            const batch = provider.changesOfBranches(checkout, missing);

            for (const name of missing) {
                reads.set(
                    name,
                    this.ofBranch.keep(
                        `${repo}\n${name}`,
                        batch.then((changes) => changes.get(name) ?? null)
                    )
                );
            }
        }

        const read = await Promise.all([...reads].map(async ([name, change]) => [name, await change] as const));

        return read.flatMap(([name, change]) => (change === null ? [] : [[name, change] as [string, HostBranchChange]]));
    }
}
