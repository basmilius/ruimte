import { antigravityUsageDirectory, copilotUsageDirectory } from '@adecore/agents/providers';
import { limitAccountsOf, limitsFileIn, usageAccountsOf, usageRootsOf, UsageMonitor, UsageService, type LimitAccounts } from '@adecore/agents/usage';
import type { ServerConfig } from '../config.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { claudeApiUsageRoots } from '../providers/anthropic-claude-api-provider.ts';
import { ANTIGRAVITY_USAGE_COMMAND, readAntigravityPlan } from '../usage/antigravity-plan.ts';
import { readGrokPlan } from '../usage/grok-plan.ts';
import { followPlan } from '../usage/nanogpt-live.ts';
import { sessionAccountsOf } from '../usage/session-accounts.ts';
import type { AgentsBundle } from './agents.ts';
import type { ProvidersBundle } from './providers.ts';
import type { DaemonSeams } from './seams.ts';

export interface UsageBundle {
    usage: UsageService;
    limits: UsageMonitor;
}

export function wireUsage(
    config: ServerConfig,
    providers: ProvidersBundle,
    agents: AgentsBundle,
    projects: ProjectStore,
    seams: Pick<DaemonSeams, 'clock' | 'usage'>
): UsageBundle {
    const { sessions, chats } = agents;
    const usage = new UsageService({
        home: config.home,
        allowPriceFetch: config.priceFetch,
        knownProjects: () => projects.known(),
        // A subscription API, Copilot and Antigravity leave no transcript the scan reads, so the daemon keeps a log of their turns.
        roots: () => [
            ...usageRootsOf(providers.accounts),
            { provider: 'nanogpt', path: providers.nanogpt.usageDirectory },
            ...claudeApiUsageRoots(providers.claudeApi),
            { provider: 'copilot', path: copilotUsageDirectory(config.home) },
            { provider: 'antigravity', path: antigravityUsageDirectory(config.home) }
        ],
        sessionAccounts: () =>
            sessionAccountsOf(
                chats.list(),
                sessions.list().map(({ sessionId }) => ({ agent: sessions.get(sessionId)?.agent ?? null, launch: sessions.get(sessionId)?.launch ?? null }))
            ),
        accounts: () => usageAccountsOf(providers.accounts, providers.nameOfCli)
    });
    const limitAccounts = withoutNanoGptUntilKeyed(
        limitAccountsOf(providers.accounts, providers.nameOfCli, process.env),
        () => providers.nanogpt.apiKey !== ''
    );
    const installed = async (kind: 'grok' | 'antigravity'): Promise<boolean> =>
        (await providers.providers.list()).some((provider) => provider.kind === kind && provider.installed);
    const limits = new UsageMonitor({
        providers: providers.providers,
        accounts: limitAccounts,
        now: () => seams.clock.now(),
        ...(seams.usage.probe === null ? {} : { probe: seams.usage.probe }),
        file: limitsFileIn(config.home),
        plans: {
            nanogpt: () => providers.nanogpt.readPlan(),
            grok: async (account) =>
                (await installed('grok'))
                    ? readGrokPlan(limitAccounts.envFor('grok', account.id))
                    : { unavailable: { reason: 'not-installed', message: null } },
            antigravity: async (account) => {
                if (!(await installed('antigravity'))) {
                    return { unavailable: { reason: 'not-installed', message: null } };
                }
                const env = limitAccounts.envFor('antigravity', account.id);
                // This read starts `agy`, so whatever stands in for a CLI's own probe stands in for it too.
                return seams.usage.probe?.('antigravity', ANTIGRAVITY_USAGE_COMMAND, env) ?? readAntigravityPlan(env);
            }
        }
    });
    providers.accounts.listen(() => limits.accountsChanged());
    providers.nanogpt.onChange(() => {
        limits.accountsChanged();
        void limits.refresh(false);
    });
    providers.nanogpt.onCall(
        followPlan(() => providers.nanogpt.readPlan(), { apply: ({ plan, windows }) => limits.applyLive({ kind: 'nanogpt', plan, windows }) })
    );
    return { usage, limits };
}

/* NanoGPT has no CLI to install, so without a key it is a provider nobody set up and its plan is left out of the limits. */
export function withoutNanoGptUntilKeyed(accounts: LimitAccounts, keyed: () => boolean): LimitAccounts {
    return { ...accounts, list: () => accounts.list().filter((account) => account.kind !== 'nanogpt' || keyed()) };
}
