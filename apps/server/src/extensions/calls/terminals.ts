import { terminalProfileRefusal } from '../policy.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { assertInProject, type ExtensionGrant, type ProjectCallHandlers } from './call.ts';

/* Refuses a profile the manifest may not supply here. */
export function assertProfile(extension: string, grant: ExtensionGrant, profile: string): void {
    if (grant.manifest === null) {
        throw new ExtensionRefusal('not-found', `No extension ${extension} on this machine`);
    }

    const refused = terminalProfileRefusal(grant.manifest, profile, grant.proposedAllowed);

    if (refused !== null) {
        throw new ExtensionRefusal(refused.code, refused.message);
    }
}

export const terminalsCalls: ProjectCallHandlers<'terminals'> = {
    'terminals.read': (context, terminal) => {
        assertInProject(context, 'terminal', terminal.id);

        return context.machine.terminals().read(terminal.id);
    },
    'terminals.open': async ({ machine, extension, projectId, grant }, options = {}) => {
        const { profile, title, cwd, near } = options;

        if (profile !== undefined) {
            assertProfile(extension, grant, profile);
        }

        const { nodeId } = await machine.terminals().open(extension, { projectId, profile, title, cwd, beside: near?.[0]?.id }, grant.check);

        return { id: nodeId };
    },
    // Typed only into a terminal this extension opened, which the port decides on the machine's own record.
    'terminals.write': async (context, terminal, text) => {
        // One of another project is none here; one that is nowhere is no terminal it opened, which the port says.
        if (context.machine.projects().projectOfNode(terminal.id) !== null) {
            assertInProject(context, 'terminal', terminal.id);
        }

        await context.machine.terminals().write(context.extension, terminal.id, text);
    }
};
