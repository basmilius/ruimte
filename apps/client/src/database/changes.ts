import type { DatabaseClient } from '@adecore/database';
import { chatNameOf, type DatabaseChangedEvent } from '@ruimte/contracts';
import { focusChat } from '@/plan/plan-actions';
import { useDocument } from '@/state/document';
import { hiddenAgents } from '@/state/hidden-agents';
import { nodesOfView } from '@/state/view-nodes';

interface ShownTable {
    readonly connectionId: string;
    readonly schema: string;
    readonly table: string;
}

/* The tables this window shows the rows of, one entry per view. */
const shown = new Set<ShownTable>();

export function showTable(table: ShownTable): () => void {
    shown.add(table);

    return () => {
        shown.delete(table);
    };
}

function agentName(id: string): string | undefined {
    const { views } = useDocument.getState();

    return (
        hiddenAgents().find((agent) => agent.id === id)?.title ??
        views.flatMap((view) => nodesOfView(view)).find((node) => node.id === id)?.title ??
        views.find((view) => view.id === id)?.name ??
        chatNameOf(views, id) ??
        undefined
    );
}

/* Tells the open tables what the machine saw somebody write. */
export function announceChange(client: Pick<DatabaseClient, 'notifyRowsChange' | 'notifySchemaChange'>, change: DatabaseChangedEvent): void {
    const { connectionId, structure, schema, table, agent, own, statement } = change;

    // The client already told its own views about a structure they changed.
    if (own && structure) {
        return;
    }

    // SQL may write a name in another case than the database keeps it in, which the views do not match.
    const same = [...shown].filter(
        (view) =>
            view.connectionId === connectionId &&
            view.schema.toLowerCase() === (schema ?? view.schema).toLowerCase() &&
            view.table.toLowerCase() === table?.toLowerCase()
    );

    // The view that submitted reads its table again by itself, so only another view of it has something to hear.
    if (own && !statement && same.length < 2) {
        return;
    }

    const name = agent === undefined ? undefined : agentName(agent);
    const by = agent === undefined || name === undefined || name === '' ? {} : { by: { id: agent, name, open: () => focusChat(agent) } };

    const about = {
        connectionId,
        ...(schema === undefined ? {} : { schema: same[0]?.schema ?? schema }),
        ...(table === undefined ? {} : { table: same[0]?.table ?? table }),
        ...by
    };

    if (structure) {
        client.notifySchemaChange(about);
    } else {
        client.notifyRowsChange(about);
    }
}
