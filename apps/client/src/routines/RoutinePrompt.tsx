import { MessageMarkdown } from '@adecore/agents-react/chat/ui';
import type { RoutineEntry } from '@ruimte/contracts';
import { useReferables } from '@/chat/referables';
import { canBeApproved } from '@/routines/agenda';
import { useProject } from '@/state/project';
import { HeldText } from '@/surface/HeldText';

export function RoutinePrompt({ endpointId, entry }: { endpointId: string; entry: RoutineEntry }) {
    const openProjectId = useProject((s) => s.current?.projectId ?? null);
    const referables = useReferables(endpointId, '');
    if (entry.routine.kind !== 'agent') {
        return null;
    }
    // Drawn as markdown, a comment or a link would hide a part of what a yes covers.
    if (canBeApproved(entry)) {
        return (
            <p className="break-words whitespace-pre-wrap">
                <HeldText text={entry.routine.prompt} />
            </p>
        );
    }
    const picked = entry.routine.picked;
    // Only the project open here has views this window can name; another project's stay their text.
    const items = openProjectId === entry.projectId ? referables.items : [];
    const references = [...(picked?.references ?? []), ...(picked?.chats ?? [])].flatMap((id) => {
        const name = items.find((item) => item.id === id)?.name;
        return name === undefined || name === '' ? [] : [{ id, name }];
    });
    return <MessageMarkdown text={entry.routine.prompt} mentions={picked?.mentions} skills={picked?.skills} references={references} />;
}
