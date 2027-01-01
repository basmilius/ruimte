import { messageOf } from '@adecore/ui';
import { MAX_TITLE_LENGTH } from '@ruimte/actions';
import { clipText } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { agentDesignDialog, type AgentDesign } from '@/design/agent-design-dialog';
import { useDesignOffered } from '@/design/design-create';
import { listDesignFolder } from '@/design/design-read';
import { revealDesignWhenItLands } from '@/project/views';
import { useDesignChat } from '@/state/design-chat';
import { useDesignById } from '@/state/design-places';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';

interface DesignAgentStore {
    /* The folder of each agent asked about, by `endpointKey` of its project and itself, since its chat can move to another project; null for an agent that makes no design. It changes only once its design is kept, and the project says where it is then. */
    folders: Readonly<Record<string, string | null>>;
    keep(key: string, folder: string | null): void;
    forget(key: string): void;
}

export const useDesignAgents = create<DesignAgentStore>((set) => ({
    folders: {},
    keep: (key, folder) => set((state) => ({ folders: { ...state.folders, [key]: folder } })),
    forget: (key) =>
        set((state) => {
            const { [key]: _forgotten, ...folders } = state.folders;

            return { folders };
        })
}));

const asking = new Set<string>();

/*
 * The folder of a task's child when it is a hidden design agent, absolute; null for any other child, for a
 * machine from before design agents, and while the machine has not answered.
 */
export function useDesignAgentFolder(endpointId: string, projectId: string | null, childId: string | undefined): string | null {
    const answers = useMachineAnswers(endpointId, 'design.agent');
    // Beside `answers`, which stays true while the link is down.
    const linked = useEndpointConnection(endpointId).status === 'open';
    const key = childId === undefined || projectId === null ? null : endpointKey(endpointId, `${projectId}/${childId}`);
    // Undefined while nobody asked yet.
    const folder = useDesignAgents((state) => (key === null ? null : state.folders[key]));
    const known = folder !== undefined;
    const kept = useDesignById(childId);
    const isKept = kept !== null;

    // Asked again once the kept design is deleted, since its chat went with it.
    useEffect(() => {
        if (isKept && known && key !== null) {
            useDesignAgents.getState().forget(key);
        }
    }, [isKept, known, key]);

    useEffect(() => {
        if (!linked || !answers || isKept || key === null || known || projectId === null || childId === undefined || asking.has(key)) {
            return;
        }

        asking.add(key);

        // A failed ask is asked again once the link is back or the row mounts again; the row stays a plain row meanwhile.
        void orNull('design.agent', machineTransport(endpointId).request('design.agent', { projectId, agentId: childId })).then((answer) => {
            asking.delete(key);

            if (answer !== null) {
                useDesignAgents.getState().keep(key, answer.folder);
            }
        });
    }, [linked, answers, isKept, key, known, projectId, childId, endpointId]);

    return answers ? (kept?.folder ?? folder ?? null) : null;
}

/* The "Open design" button of the card of this task, which the keyboard goes back to once the design closes. */
export function openDesignButton(taskId: string): HTMLElement | null {
    const card = [...document.querySelectorAll<HTMLElement>('[data-design-card]')].find((candidate) => candidate.dataset.designCard === taskId);

    return card?.querySelector<HTMLElement>('[data-open-design]') ?? null;
}

/*
 * Opens the design of a hidden design agent over the window, on `page`, which `picked` says a person picked
 * themselves. A folder that is gone by now says so in a toast instead, and opens nothing.
 */
export async function openAgentDesign(design: AgentDesign, page: { file: string | null; picked: boolean }): Promise<void> {
    const read = await listDesignFolder(design.endpointId, design.folder);

    if (read.kind === 'missing') {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:design.card.gone') });

        return;
    }

    useDesignChat.getState().openAgentPage(design.agentId, page.file, page.picked);
    agentDesignDialog.set(design);
}

export interface KeepDesign {
    /* Whether the project has the design as one of its own already, which a press then only goes to. */
    kept: boolean;
    busy: boolean;
    /* Resolves whether the design is on its way to the screen. */
    run(): Promise<boolean>;
}

/*
 * Keeps the design of a hidden design agent as a Design view of the project and goes to it. The agent's own chat comes
 * along as the first chat of the view, also while it works, so its pages keep arriving there. Null where the project or
 * its machine cannot.
 */
export function useKeepDesign({ endpointId, agentId, title, folder }: Pick<AgentDesign, 'endpointId' | 'agentId' | 'title' | 'folder'>): KeepDesign | null {
    const offered = useDesignOffered();
    const answers = useMachineAnswers(endpointId, 'design.keep');
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const kept = useDesignById(agentId) !== null;
    const [busy, setBusy] = useState(false);

    if (!offered || !answers || projectId === null) {
        return null;
    }

    const keep = async (): Promise<boolean> => {
        if ((await listDesignFolder(endpointId, folder)).kind === 'missing') {
            useToasts.getState().show({ kind: 'error', title: i18next.t('shell:design.card.gone') });

            return false;
        }

        const name = clipText(title.trim(), MAX_TITLE_LENGTH) || i18next.t('shell:nodeKinds.design');
        const { designId } = await machineTransport(endpointId).request('design.keep', { projectId, agentId, name });

        revealDesignWhenItLands(designId);

        return true;
    };

    const run = async (): Promise<boolean> => {
        if (kept) {
            revealDesignWhenItLands(agentId);

            return true;
        }

        setBusy(true);

        try {
            return await keep();
        } catch (error) {
            useToasts.getState().show({ kind: 'error', title: i18next.t('shell:design.failedAction'), description: messageOf(error) });

            return false;
        } finally {
            setBusy(false);
        }
    };

    return { kept, busy, run };
}
