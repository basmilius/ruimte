import { messageOf } from '@adecore/ui';
import type { DeviceInfo, GitIdentity, GitIdentityResult, RemoteLink } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { rankCandidates, type RemoteCandidate } from '@/project/remote-candidates';
import { endpointById } from '@/state/endpoints';
import type { Transport } from '@/transport-api/transport';
import { orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { pool, transportFor } from '@/transport/index';
import { ensureMachine } from '@/workspace/reach';

type Checkouts =
    | { state: 'loading' }
    | { state: 'error'; message: string }
    | { state: 'ready'; candidates: RemoteCandidate[]; links: RemoteLink[]; here: GitIdentity | null; linkedFolder: string | null };

/* What this project is, as far as the other machine can tell whether it holds the same repository. */
async function identityHere(transport: Transport, folder: string | null): Promise<GitIdentity | null> {
    if (folder === null || !machineAnswers(transport.connection, 'git.identity')) {
        return null;
    }
    const answer = await orNull('git.identity', transport.request('git.identity', { paths: [folder] }));
    return firstIdentity(answer?.identities ?? []);
}

/* The identity of the one path a request asked for, unless the machine could not read it. */
export function firstIdentity(identities: GitIdentityResult['identities']): GitIdentity | null {
    const identity = identities[0];
    return identity === undefined || 'error' in identity ? null : identity;
}

/*
 * The projects of another machine that could be this project's checkout there, the ones of the same
 * repository first. Looking at a machine is asking for it, so its link is brought up first and held
 * for as long as the dialog is open.
 */
export function useRemoteCheckouts(
    machineId: string,
    projectId: string | null,
    folder: string | null,
    here: Transport | null
): { checkouts: Checkouts; retry(): void } {
    const [checkouts, setCheckouts] = useState<Checkouts>({ state: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const retry = (): void => {
        setCheckouts({ state: 'loading' });
        setAttempt((before) => before + 1);
    };

    useEffect(() => {
        if (here === null) {
            return;
        }
        const controller = new AbortController();
        let release: (() => void) | null = null;
        void (async () => {
            try {
                const endpointId = await ensureMachine(machineId, controller.signal);
                const endpoint = endpointById(endpointId);
                release = endpoint === null ? null : pool.hold(endpoint);
                const there = transportFor(endpointId);
                if (there === null) {
                    throw new Error('The machine is no longer known.');
                }
                const [mine, listed, linksHere] = await Promise.all([
                    identityHere(here, folder),
                    there.request('project.list', {}),
                    projectId === null || !machineAnswers(here.connection, 'remote.list')
                        ? null
                        : orNull('remote.list', here.request('remote.list', { projectId }))
                ]);
                const links = linksHere?.links ?? [];
                const projects = listed.projects.filter((project) => project.available).slice(0, 50);
                const { identities } =
                    projects.length === 0 || !machineAnswers(there.connection, 'git.identity')
                        ? { identities: [] }
                        : await there.request('git.identity', { paths: projects.map((project) => project.folder) });
                // The folder there of the project this one is linked to already, which linking again keeps the nodes in.
                const linked = links.find((link) => link.machineId === machineId);
                const linkedFolder = listed.projects.find((project) => project.projectId === linked?.remoteProjectId)?.folder ?? null;
                if (!controller.signal.aborted) {
                    setCheckouts({ state: 'ready', candidates: rankCandidates(mine, projects, identities), links, here: mine, linkedFolder });
                }
            } catch (e) {
                if (!controller.signal.aborted) {
                    setCheckouts({ state: 'error', message: messageOf(e) });
                }
            }
        })();
        return () => {
            controller.abort();
            release?.();
        };
    }, [machineId, projectId, folder, here, attempt]);

    return { checkouts, retry };
}

export function useRemoteDevices(machineId: string, enabled: boolean): { devices: DeviceInfo[] | null; failed: boolean; retry(): void } {
    const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    const retry = (): void => {
        setFailed(false);
        setAttempt((before) => before + 1);
    };

    useEffect(() => {
        if (!enabled) {
            return;
        }
        let current = true;
        void ensureMachine(machineId)
            .then((endpointId) => transportFor(endpointId)?.request('device.list', {}))
            .then((answer) => {
                if (current) {
                    setDevices(answer?.devices ?? []);
                    setFailed(answer === undefined);
                }
            })
            .catch(() => {
                if (current) {
                    setFailed(true);
                }
            });
        return () => {
            current = false;
        };
    }, [machineId, enabled, attempt]);

    return { devices, failed, retry };
}

/* What a checkout here holds, for the "Start from" choices: the branch, how many files changed and whether the branch has an upstream. */
export interface CheckoutState {
    /* The root of the checkout, which is all of what goes along. */
    root: string;
    branch: string | null;
    changed: number;
    upstream: boolean;
}

/* Whether two checkouts are of one repository, as a worktree and the checkout it was made from are. */
async function sameRepository(here: Transport, root: string, projectFolder: string): Promise<boolean> {
    const project = await here.request('git.status', { cwd: projectFolder });

    if (!project.repo) {
        return false;
    }

    const projectRoot = project.root ?? projectFolder;

    if (projectRoot === root) {
        return true;
    }

    const { identities } = await here.request('git.identity', { paths: [root, projectRoot] });
    const [own, ours] = identities.map((identity) => ('error' in identity ? [] : identity.rootCommits));

    return own?.some((commit) => ours?.includes(commit)) ?? false;
}

/* Null for a folder that is gone, holds no repository of its own (a worktree set) or is a checkout of another repository than the project. */
async function readCheckout(here: Transport, folder: string, projectFolder: string): Promise<CheckoutState | null> {
    const status = await here.request('git.status', { cwd: folder });

    if (!status.repo) {
        return null;
    }

    const root = status.root ?? folder;

    if (folder !== projectFolder && !(await sameRepository(here, root, projectFolder))) {
        return null;
    }

    return { root, branch: status.branch, changed: status.files.length, upstream: status.upstream !== null };
}

/* The checkout `folder` lies in, as this machine can send it; `reading` until it answered. */
export function useCheckoutState(
    here: Transport | null,
    folder: string | null,
    projectFolder: string | null,
    enabled: boolean
): { checkout: CheckoutState | null; reading: boolean } {
    const [read, setRead] = useState<{ folder: string; checkout: CheckoutState | null } | null>(null);
    const asked = enabled && here !== null && projectFolder !== null ? folder : null;

    useEffect(() => {
        if (asked === null || here === null || projectFolder === null) {
            return;
        }

        let current = true;

        void orNull('git.status', readCheckout(here, asked, projectFolder)).then((checkout) => {
            if (current) {
                setRead({ folder: asked, checkout });
            }
        });

        return () => {
            current = false;
        };
    }, [here, asked, projectFolder]);

    const answered = asked !== null && read?.folder === asked;

    return { checkout: answered ? read.checkout : null, reading: asked !== null && !answered };
}
