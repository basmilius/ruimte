import type { ThreadCard } from '@adecore/agents-react';
import { useChatRow } from '@adecore/agents-react/state';
import type { ArtifactSummary } from '@ruimte/contracts';
import { useEffect, useRef, useState } from 'react';
import { useChatArtifacts } from '@/output/artifacts';
import { groupsBetweenItems } from '@/output/saved-groups';
import { SavedCard, type Saved } from '@/output/SavedCard';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

const NO_CARDS: readonly ThreadCard[] = [];

/*
 * A card in the thread for every version this chat saved to Output, at the moment it was saved. The
 * cards are the client's own rows between the chat's items and never a chat item, so the thread on
 * the wire, and every client that reads it, stays as it was. A chat's scope is the machine it runs on.
 */
export function useOutputThreadCards(scopeId: string, chatId: string): readonly ThreadCard[] {
    const answers = useMachineAnswers(scopeId, 'artifact.list');
    const artifacts = useChatArtifacts(scopeId, chatId, answers);
    const read = useReadVersions(scopeId, artifacts);
    const structure = useChatRow(chatId, (row) => row?.structure);
    const itemTimes = structure === undefined ? [] : Object.values(structure).map((item) => item.createdAt);
    // Output survives a clear; only versions from the conversation still in this thread belong here.
    const from = itemTimes.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...itemTimes);
    const saved = artifacts
        .flatMap((summary) => {
            const versions = summary.versionCount > 1 ? read[summary.artifactId] : undefined;

            return versions ?? [{ artifact: summary, version: summary.latest, latest: true }];
        })
        .filter((entry) => entry.version.provenance.chatId === chatId && entry.version.createdAt >= from);
    const groups = groupsBetweenItems(saved, itemTimes);
    const shape = `${scopeId}\n\n${groups
        .map((group) => group.map((entry) => `${entry.version.versionId}:${entry.latest}:${entry.artifact.title}:${entry.artifact.kind}`).join('\n'))
        .join('\n\n')}`;
    const [held, setHeld] = useState<{ shape: string; cards: readonly ThreadCard[] }>({ shape: '', cards: NO_CARDS });
    // The thread lays its rows out again on every new array, so a new one is made only when what it shows changed.
    if (held.shape !== shape) {
        setHeld({ shape, cards: groups.map((group) => cardOf(scopeId, group)) });
    }
    return held.cards;
}

/*
 * Every version of the artifacts of more than one, by artifact. An artifact is read again only when its
 * own summary changed. What an older read found stays until the next lands, so a card never blinks out.
 */
function useReadVersions(endpointId: string, artifacts: readonly ArtifactSummary[]): Readonly<Record<string, Saved[]>> {
    const asked = useRef(new Map<string, ArtifactSummary>());
    const [read, setRead] = useState<Readonly<Record<string, Saved[]>>>({});

    useEffect(() => {
        const known = asked.current;
        const several = artifacts.filter((summary) => summary.versionCount > 1);
        const wanted = several.filter((summary) => known.get(summary.artifactId) !== summary);

        // An item that went to one version and back is read again.
        known.clear();

        for (const summary of several) {
            known.set(summary.artifactId, summary);
        }

        if (wanted.length === 0) {
            return;
        }

        const transport = machineTransport(endpointId);
        void Promise.all(
            wanted.map(async (summary) => ({
                summary,
                result: await orNull('artifact.get', transport.request('artifact.get', { artifactId: summary.artifactId }))
            }))
        ).then((answers) => {
            // Checked once all of them are in, since a newer read of one may have landed while this one waited for the rest.
            const current = answers.filter(({ summary }) => known.get(summary.artifactId) === summary);
            const landed: Record<string, Saved[]> = {};

            for (const { summary, result } of current) {
                if (result === null) {
                    known.delete(summary.artifactId);
                } else {
                    landed[summary.artifactId] = result.versions.map((version, index) => ({ artifact: result.artifact, version, latest: index === 0 }));
                }
            }

            setRead((held) => ({ ...held, ...landed }));
        });
    }, [endpointId, artifacts]);

    return read;
}

// Placed at the last version, so a turn's card stands under the commands that made it.
function cardOf(endpointId: string, group: readonly Saved[]): ThreadCard {
    const first = group[0]!.version;
    return {
        id: `output:${first.versionId}`,
        at: group.at(-1)!.version.createdAt,
        render: () => <SavedCard endpointId={endpointId} saved={group} />
    };
}
