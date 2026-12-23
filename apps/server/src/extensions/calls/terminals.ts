import { terminalProfileRefusal } from '../policy.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { assertInProject, type ExtensionGrant, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';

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

/* One of another project is none here; one that is nowhere is no terminal the extension opened, which the port says. */
function assertNotElsewhere(context: ProjectCallContext, terminal: string): void {
    if (context.machine.projects().projectOfNode(terminal) !== null) {
        assertInProject(context, 'terminal', terminal);
    }
}

export const terminalsCalls: ProjectCallHandlers<'terminals'> = {
    'terminals.read': (context, terminal) => {
        assertInProject(context, 'terminal', terminal.id);

        return context.machine.terminals().read(terminal.id);
    },
    'terminals.open': async ({ machine, extension, projectId, grant }, options = {}) => {
        const { command, profile, title, cwd, near } = options;

        if (profile !== undefined) {
            assertProfile(extension, grant, profile);
        }

        const { nodeId } = await machine.terminals().open(extension, { projectId, command, profile, title, cwd, beside: near?.[0]?.id }, grant.check);

        return { id: nodeId };
    },
    // Typed only into a terminal this extension opened, which the port decides on the machine's own record.
    'terminals.write': async (context, terminal, text) => {
        assertNotElsewhere(context, terminal.id);

        await context.machine.terminals().write(context.extension, terminal.id, text);
    },
    'terminals.stop': async (context, terminal) => {
        assertNotElsewhere(context, terminal.id);

        return context.machine.terminals().stop(context.extension, terminal.id);
    },
    'terminals.close': async (context, terminal) => {
        assertInProject(context, 'terminal', terminal.id);

        await context.machine.terminals().close(context.extension, context.projectId, terminal.id, context.grant.check);
    }
};
