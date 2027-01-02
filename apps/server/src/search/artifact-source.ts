import type { ProjectSearchHit } from '@ruimte/contracts';
import type { Artifacts } from '../artifacts/artifacts.ts';
import type { SearchSource } from './project-search.ts';
import { titleMatcher, unmarked } from './title-match.ts';

interface ArtifactSourceDeps {
    artifacts: Pick<Artifacts, 'list'>;
    titleOf(chatId: string): string | null;
}

/* The Output of the project by title and kind, from the register the machine holds in memory. */
export function artifactSource({ artifacts, titleOf }: ArtifactSourceDeps): SearchSource {
    return {
        find: async ({ projectId, query }) => {
            const match = titleMatcher(query);

            return {
                hits: (await artifacts.list({ projectId })).flatMap(({ artifactId, title, kind, latest }): ProjectSearchHit[] => {
                    const found = match(title) ?? (match(kind) === null ? null : unmarked(title));
                    const { chatId } = latest.provenance;
                    const chatTitle = chatId === undefined ? null : titleOf(chatId);

                    return found === null
                        ? []
                        : [
                              {
                                  type: 'artifact',
                                  artifactId,
                                  title,
                                  kind,
                                  version: latest.number,
                                  ...(chatTitle === null ? {} : { chatTitle }),
                                  ...found,
                                  at: latest.createdAt
                              }
                          ];
                })
            };
        }
    };
}
