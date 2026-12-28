import type { Area } from '../area.ts';
import type { ExternalChatSessions } from '../chat/external.ts';
import type { ProjectChatSearch } from '../chat/project-search.ts';
import type { ProjectSearch } from '../search/project-search.ts';

export interface ChatSearchDeps {
    search: ProjectChatSearch;
    external: ExternalChatSessions;
    /* Everything of a project, its chats included. */
    project: ProjectSearch;
}

export function chatSearchArea({ search, external, project }: ChatSearchDeps): Area {
    return {
        name: 'chat search',
        handlers: (dispatcher) => {
            dispatcher.register('chat.search', (payload, client) => search.search(payload, client.id));
            dispatcher.register('chat.searchCancel', (payload, client) => {
                search.cancel(payload.searchId, client.id);
                return {};
            });
            dispatcher.register('chat.external', (payload, client) => external.list(payload.projectId, client.id));
            dispatcher.register('project.search', (payload, client) => project.search(payload, client.id));
            dispatcher.register('project.searchCancel', (payload, client) => {
                project.cancel(payload.searchId, client.id);
                return {};
            });
        },
        stop: [{ phase: 'halt', label: 'Stopping the search of projects', run: () => project.stop() }]
    };
}
