import { messageOf } from '@adecore/ui';
import type { AgentKind, CliVersion, RegistryAgent, RegistryCatalog } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { fireAndForget } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { transportFor } from '@/transport/index';
import { setMachineProviders } from '@/transport/machine-providers';

/* Never rejects: what a person did before it stands either way, and the list is read again when the link comes back. */
export async function listProvidersAgain(endpointId: string): Promise<void> {
    await fireAndForget(
        'provider.list',
        transportFor(endpointId)
            ?.request('provider.list', {})
            .then(({ providers }) => setMachineProviders(endpointId, providers))
    );
}

export interface RegistryCatalogState {
    /* False on a machine that answers no `provider.registry`, which then has no page to add a provider from. */
    answers: boolean;
    catalog: RegistryCatalog | null;
    /* While a person's refresh is on its way; the first read shows as a catalog that is still null. */
    loading: boolean;
    error: string | null;
    /* Only the app on the machine itself may install, since that downloads a program and makes it runnable there. */
    local: boolean;
    refresh(): void;
    install(id: string): Promise<RegistryAgent | null>;
}

export function useRegistryCatalog(endpointId: string): RegistryCatalogState {
    const answers = useMachineAnswers(endpointId, 'provider.registry');
    const [catalog, setCatalog] = useState<RegistryCatalog | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [asked, setAsked] = useState(0);

    useEffect(() => {
        const link = transportFor(endpointId);
        if (!link || !answers) {
            return;
        }
        let live = true;
        link.request('provider.registry', { refresh: asked > 0 }).then(
            (result) => {
                if (live) {
                    setCatalog(result.catalog);
                    setError(null);
                    setLoading(false);
                }
            },
            (e: unknown) => {
                if (live) {
                    setError(messageOf(e));
                    setLoading(false);
                }
            }
        );
        return () => {
            live = false;
        };
    }, [endpointId, answers, asked]);

    const place = (agent: RegistryAgent): void => {
        setCatalog((current) => current && { ...current, agents: current.agents.map((entry) => (entry.id === agent.id ? agent : entry)) });
    };

    async function install(id: string): Promise<RegistryAgent | null> {
        const link = transportFor(endpointId);
        const agent = catalog?.agents.find((entry) => entry.id === id);
        if (!link || agent === undefined) {
            return null;
        }
        place({ ...agent, state: 'installing' });
        try {
            const result = await link.request('provider.installAgent', { id });
            place(result.agent);
            if (result.agent.state === 'installed') {
                await listProvidersAgain(endpointId);
            }
            return result.agent;
        } catch (e) {
            place({ ...agent, state: 'failed', error: messageOf(e) });
            return null;
        }
    }

    return {
        answers,
        catalog: answers ? catalog : null,
        loading,
        error,
        local: endpointId === LOCAL_ENDPOINT_ID,
        refresh: () => {
            setLoading(true);
            setError(null);
            setAsked((count) => count + 1);
        },
        install
    };
}

export interface CliVersionsState {
    /* False on a machine that answers no `provider.versions`, which then shows no version section. */
    answers: boolean;
    versionOf(kind: AgentKind): CliVersion | null;
    checking: ReadonlySet<AgentKind>;
    local: boolean;
    check(kind: AgentKind): Promise<void>;
    update(kind: AgentKind): Promise<void>;
    remove(kind: AgentKind): Promise<void>;
}

export function useCliVersions(endpointId: string): CliVersionsState {
    const answers = useMachineAnswers(endpointId, 'provider.versions');
    const [versions, setVersions] = useState<CliVersion[]>([]);
    const [checking, setChecking] = useState<ReadonlySet<AgentKind>>(new Set());

    useEffect(() => {
        const link = transportFor(endpointId);
        if (!link || !answers) {
            return;
        }
        let live = true;
        link.request('provider.versions', {}).then(
            (result) => {
                if (live) {
                    setVersions(result.versions);
                }
            },
            // Without an answer the detail simply has no version section.
            () => undefined
        );
        return () => {
            live = false;
        };
    }, [endpointId, answers]);

    const place = (version: CliVersion): void => {
        setVersions((current) => [...current.filter((entry) => entry.provider !== version.provider), version]);
    };
    const marking = (kind: AgentKind, on: boolean): void => {
        setChecking((current) => {
            const next = new Set(current);
            if (on) {
                next.add(kind);
            } else {
                next.delete(kind);
            }
            return next;
        });
    };
    const versionOf = (kind: AgentKind): CliVersion | null => versions.find((entry) => entry.provider === kind) ?? null;

    async function check(kind: AgentKind): Promise<void> {
        const link = transportFor(endpointId);
        if (!link) {
            return;
        }
        marking(kind, true);
        try {
            const [version] = (await link.request('provider.versions', { provider: kind, refresh: true })).versions;
            if (version) {
                place(version);
            }
        } catch (e) {
            const known = versionOf(kind);
            if (known) {
                place({ ...known, error: messageOf(e) });
            }
        } finally {
            marking(kind, false);
        }
    }

    async function update(kind: AgentKind): Promise<void> {
        const link = transportFor(endpointId);
        const known = versionOf(kind);
        if (!link || known === null) {
            return;
        }
        place({ ...known, state: 'updating' });
        try {
            place((await link.request('provider.update', { provider: kind })).version);
            await listProvidersAgain(endpointId);
        } catch (e) {
            place({ ...known, state: 'failed', error: messageOf(e) });
        }
    }

    async function remove(kind: AgentKind): Promise<void> {
        const link = transportFor(endpointId);
        const known = versionOf(kind);
        if (!link || known === null) {
            return;
        }
        try {
            await link.request('provider.removeAgent', { id: kind });
            setVersions((current) => current.filter((entry) => entry.provider !== kind));
            await listProvidersAgain(endpointId);
        } catch (e) {
            place({ ...known, state: 'failed', error: messageOf(e) });
        }
    }

    return { answers, versionOf, checking, local: endpointId === LOCAL_ENDPOINT_ID, check, update, remove };
}
