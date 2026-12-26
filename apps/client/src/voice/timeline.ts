import type { VoiceAction, VoiceUtterance } from '@/voice/state';

export type VoiceTimelineEntry =
    | { kind: 'utterance'; item: VoiceUtterance }
    | { kind: 'action'; item: VoiceAction }
    | { kind: 'action-group'; items: VoiceAction[]; order: number };

export function voiceTimeline(transcript: VoiceUtterance[], actions: VoiceAction[]): VoiceTimelineEntry[] {
    const ordered = [...transcript.map((item) => ({ kind: 'utterance' as const, item })), ...actions.map((item) => ({ kind: 'action' as const, item }))].sort(
        (left, right) => left.item.order - right.item.order
    );
    const grouped: VoiceTimelineEntry[] = [];
    for (const entry of ordered) {
        const previous = grouped.at(-1);
        if (entry.kind !== 'action' || entry.item.kind !== 'note') {
            grouped.push(entry);
        } else if (previous?.kind === 'action' && previous.item.kind === 'note') {
            grouped[grouped.length - 1] = { kind: 'action-group', items: [previous.item, entry.item], order: previous.item.order };
        } else if (previous?.kind === 'action-group') {
            previous.items.push(entry.item);
        } else {
            grouped.push(entry);
        }
    }
    return grouped;
}
