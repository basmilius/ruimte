import { createTestServer } from '@ruimte/extension/testing';
import { serverContract } from '../contract/server';
import type { ContractServer } from '../server';

serverContract(async (permissions) => {
    const server = await createTestServer<ContractServer>({
        manifest: { permissions },
        answers: {
            'agents.start': () => ({ id: 'chat-1' }),
            'chats.send': () => undefined,
            'machine.run': { 'launch.start': ({ launch }) => ({ id: launch, name: launch }) }
        }
    });

    return {
        project: 'project-a',
        call: (method, ...args) => server.call(method as never, ...(args as [never])),
        fire: (name, payload) => server.fire(name as 'chat.event', payload as { chatId: string }),
        tool: (id, input, caller) => server.tool(id).run(input, { caller }),
        logs: async () => server.logs,
        emitted: async () => server.emitted
    };
});
