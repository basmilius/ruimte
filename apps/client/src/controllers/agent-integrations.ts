import { messageOf } from '@adecore/ui';
import type { AgentIntegration, AgentIntegrationFile, AgentIntegrationReport, AgentIntegrationsSummary, AgentKind, FromMachine } from '@ruimte/contracts';
import { useState } from 'react';
import { createDialogState } from '@/registry/dialog-state';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { hasLocalMachine } from '@/state/local-machine';
import { serverInfoOf, useServers } from '@/state/server';
import { transportFor } from '@/transport/index';

/* The CLIs' own names, which no language translates. */
export const INTEGRATION_NAMES: Partial<Record<AgentKind, string>> = {
    claude: 'Claude Code',
    codex: 'Codex',
    antigravity: 'Antigravity',
    copilot: 'GitHub Copilot',
    grok: 'Grok'
};

type IntegrationEntry = Pick<FromMachine<AgentIntegrationsSummary>['providers'][number], 'state' | 'reviewed'>;

/* Wired up by an earlier release and not shown to a person yet. */
export function isMigrated(entry: IntegrationEntry): boolean {
    return entry.state === 'on' && !entry.reviewed;
}

export function awaitsChoice(entry: IntegrationEntry): boolean {
    return entry.state === 'unset' || isMigrated(entry);
}

/* The CLIs a person still has to decide about. `--no-hooks` leaves nothing to decide. */
export function askingProviders(summary: FromMachine<AgentIntegrationsSummary> | null | undefined): string[] {
    return !summary || summary.fixed ? [] : summary.providers.filter(awaitsChoice).map((entry) => entry.provider);
}

export function pendingReview(summary: FromMachine<AgentIntegrationsSummary> | null | undefined): boolean {
    return askingProviders(summary).length > 0;
}

/* Migrated providers left without a choice, minus those the person already answered or is answering. */
export function providersToKeep(
    summary: FromMachine<AgentIntegrationsSummary> | null | undefined,
    answered: readonly string[],
    busy: string | null
): AgentIntegration['provider'][] {
    return (summary?.providers ?? [])
        .filter((entry) => isMigrated(entry) && entry.provider !== busy && !answered.includes(entry.provider))
        .map((entry) => entry.provider);
}

function localSummary(): FromMachine<AgentIntegrationsSummary> | null {
    return serverInfoOf(LOCAL_ENDPOINT_ID).agentIntegrations;
}

/* A state of a newer machine is neither on nor waiting on a choice, so its switch shows off and nothing asks about it. */
export function useAgentIntegrations(): FromMachine<AgentIntegrationsSummary> | null {
    return useServers((s) => (hasLocalMachine() ? (s.byEndpoint[LOCAL_ENDPOINT_ID]?.agentIntegrations ?? null) : null));
}

/* The files the integration writes, with their paths; only the app on this machine is told. */
export async function loadIntegrationFiles(): Promise<AgentIntegrationFile[]> {
    const link = transportFor(LOCAL_ENDPOINT_ID);
    if (!link) {
        return [];
    }
    return (await link.request('endpoint.agentIntegrations', {})).files;
}

/* Allows or refuses one provider on this computer's machine and answers what happened in each file. */
export async function setAgentIntegration(provider: AgentKind, on: boolean): Promise<AgentIntegrationReport[]> {
    const link = transportFor(LOCAL_ENDPOINT_ID);
    if (!link) {
        throw new Error('The machine is not answering');
    }
    const { summary, report } = await link.request('endpoint.setAgentIntegration', { provider, on });
    useServers.getState().setAgentIntegrations(LOCAL_ENDPOINT_ID, summary);
    return report;
}

/* One showing of the consent for the CLIs' global settings, a new object every time, with the CLIs it leaves out. */
export interface AgentIntegrationsOpening {
    id: number;
    skipped: ReadonlySet<string>;
}

export const agentIntegrationsDialog = createDialogState<AgentIntegrationsOpening>();

let openings = 0;

/* The CLIs whose question the person saw and may have left for later, which holds until the next start. */
let putOff: ReadonlySet<string> = new Set();

export function integrationsPutOff(): ReadonlySet<string> {
    return putOff;
}

/*
 * What there is to show and ask while the questions of `skipped` wait: the summary without them. Whatever asks
 * takes its questions, its focus and whether it is finished from here, so none of them brings a skipped CLI back.
 */
export function withoutSkipped<Summary extends FromMachine<AgentIntegrationsSummary> | null>(summary: Summary, skipped: ReadonlySet<string>): Summary {
    return summary === null ? summary : { ...summary, providers: summary.providers.filter((entry) => !awaitsChoice(entry) || !skipped.has(entry.provider)) };
}

export function putOffAgentIntegrations(summary: FromMachine<AgentIntegrationsSummary> | null): void {
    putOff = new Set([...putOff, ...askingProviders(summary)]);
}

/*
 * Opens the consent dialog once this computer's machine has something to ask and the welcome is out of
 * the way. "Not now" puts off the CLIs it asked about for this run, and so does leaving them in the
 * onboarding. A CLI found later still gets its question, and an undecided one asks again at the next start.
 */
export function startAgentIntegrationsPrompt(welcome: { up(): boolean; subscribe(listener: () => void): () => void }): () => void {
    putOff = new Set();
    const check = (): void => {
        if (!hasLocalMachine()) {
            return;
        }
        const pending = pendingReview(withoutSkipped(localSummary(), putOff));
        if (pending && agentIntegrationsDialog.get() === null && !welcome.up()) {
            openings += 1;
            agentIntegrationsDialog.set({ id: openings, skipped: putOff });
        }
    };
    const offServers = useServers.subscribe(check);
    const offDialog = agentIntegrationsDialog.store.subscribe((state, before) => {
        if (before.request !== null && state.request === null) {
            putOffAgentIntegrations(localSummary());
        }
        check();
    });
    const offOnboarding = welcome.subscribe(check);
    check();
    return () => {
        offServers();
        offDialog();
        offOnboarding();
    };
}

/* Turns a CLI's integration on or off and keeps what each change reported, one at a time. */
export function useIntegrationChoice() {
    const [reports, setReports] = useState<Record<string, AgentIntegrationReport[]>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<{ provider: AgentKind; message: string } | null>(null);

    const change = async (provider: AgentKind, on: boolean): Promise<void> => {
        setBusy(provider);
        setError(null);

        try {
            const report = await setAgentIntegration(provider, on);
            setReports((current) => ({ ...current, [provider]: report }));
        } catch (e) {
            setError({ provider, message: messageOf(e) });
        } finally {
            setBusy(null);
        }
    };

    return { reports, busy, error, change };
}
