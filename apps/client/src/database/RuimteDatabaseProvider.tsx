import { DatabaseProvider, type DatabaseAction, type DatabaseNotice, type DatabaseSelectionAction } from '@adecore/database';
import { MessageSquarePlus } from 'lucide-react';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { databaseClientFor } from '@/database/client';
import { databaseFiles, databaseStorage } from '@/database/environment';
import { actOnDatabase } from '@/database/open';
import { takeDatabaseSelection } from '@/database/selection-port';
import { desktop } from '@/desktop/bridge';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { browserStorage } from '@/state/stored-json';
import { useToasts } from '@/state/toasts';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { useConnection } from '@/workspace/context';

function showNotice(notice: DatabaseNotice): void {
    useToasts.getState().show({
        kind: notice.tone,
        title: notice.title,
        ...(notice.description === undefined ? {} : { description: notice.description, output: notice.description }),
        ...(notice.action === undefined ? {} : { action: notice.action })
    });
}

/*
 * The workspace's client and what Ruimte hands every database view. `keepTableFocus` leaves the keyboard
 * where it is when a table opens, for a tree whose next arrow key is its own.
 */
export function RuimteDatabaseProvider({ keepTableFocus = false, children }: { keepTableFocus?: boolean; children: ReactNode }) {
    const { t } = useTranslation('chat');
    const { endpointId } = useConnection();
    const projectId = useProject((state) => state.current?.projectId ?? '');
    const client = databaseClientFor(endpointKey(endpointId, projectId));
    const storage = databaseStorage(browserStorage(), endpointId, projectId);
    const files = databaseFiles(endpointId, desktop());
    const shortcut = useKeyOf('selectionToChat');
    const selectionAction: DatabaseSelectionAction = {
        label: () => t('selection.title'),
        icon: MessageSquarePlus,
        shortcut,
        run: takeDatabaseSelection
    };
    const onAction = (action: DatabaseAction) => actOnDatabase(action, { source: null, focus: !(keepTableFocus && action.kind === 'open-table') });

    return (
        <DatabaseProvider
            client={client}
            onAction={onAction}
            onNotice={showNotice}
            selectionAction={selectionAction}
            storage={storage}
            files={files}
            numberNotation="region"
        >
            {children}
        </DatabaseProvider>
    );
}

/* Inside a provider above, the actions of one tab's views, so a designer that saved its table turns that tab into the table's designer. */
export function DatabaseTabProvider({ tabKey, children }: { tabKey: string; children: ReactNode }) {
    const onAction = (action: DatabaseAction) => actOnDatabase(action, { source: tabKey, focus: true });
    return <DatabaseProvider onAction={onAction}>{children}</DatabaseProvider>;
}
