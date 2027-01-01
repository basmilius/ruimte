import { errorText } from '../error-text.ts';
import { SecretFiles } from '../secrets/secret-files.ts';
import { SecretService } from '../secrets/secret-service.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';
import { cardPorts } from './card-ports.ts';
import type { LaunchesBundle } from './launches.ts';
import type { DaemonSeams } from './seams.ts';

/* The cards in which an agent asks a person for a secret, and the files a value for its own commands goes to. */
export interface SecretsBundle {
    service: SecretService;
}

interface SecretsInput {
    home: string;
    stores: AgentStores;
    agents: AgentsBundle;
    launches: LaunchesBundle;
    seams: Pick<DaemonSeams, 'clock'>;
}

/* A card for a launch hands its value to the launch's own store; every other card writes files. */
export function wireSecrets({ home, stores, agents, launches, seams }: SecretsInput): SecretsBundle {
    const { chats, answered } = cardPorts(() => agents);
    const service = new SecretService({
        store: launches.secretStore,
        files: new SecretFiles(home, () => seams.clock.now()),
        launches: launches.store,
        chats: {
            ...chats,
            answered,
            record: (nodeId, record) =>
                void agents.chats.addSecret(nodeId, record).catch((e: unknown) => console.error(`Keeping a secret card in its chat failed: ${errorText(e)}`))
        }
    });

    service.follow(stores.lifecycle);

    return { service };
}
