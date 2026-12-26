import { PromptDialog } from '@adecore/ui';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { closeWarning, type ClosingAnswer } from '@/clients/project/project-sessions';

export interface ProjectToClose extends ClosingAnswer {
    endpointId: string;
    projectId: string;
    name: string;
    /* The agent that asked for the close; absent when the person asked for it themselves. */
    agent?: string;
}

/* The confirmation before a project closes, with what closing would end; the person's answer is the close. */
export function CloseProjectDialog({ closing, onClose }: { closing: ProjectToClose | null; onClose(): void }) {
    const { t } = useTranslation(['shell', 'project', 'common']);

    const close = async (): Promise<void> => {
        onClose();

        if (closing !== null) {
            await perform('project.close', { endpointId: closing.endpointId, projectId: closing.projectId }).catch(ignoreRefusal);
        }
    };

    const asked = closing?.agent === undefined ? '' : `${t('project:askClose.asked', { agent: closing.agent })} `;

    return (
        <PromptDialog
            open={closing !== null}
            title={t('projectMenu.closeTitle', { name: closing?.name ?? '' })}
            description={closing === null ? '' : `${asked}${closeWarning(closing.sessions, closing.otherClients)}`}
            confirmLabel={t('common:action.close')}
            confirmIcon={X}
            danger={closing !== null && closing.otherClients === 0 && closing.sessions !== 0}
            onConfirm={() => void close()}
            onOpenChange={onClose}
        />
    );
}
