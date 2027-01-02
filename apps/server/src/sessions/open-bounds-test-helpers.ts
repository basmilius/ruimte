import { ProviderRegistry } from '../providers/registry.ts';
import type { SessionManagerOptions } from './manager.ts';

let registry: ProviderRegistry | null = null;

/* The providers as the table makes them, built when a test first asks one. */
function shipped(): ProviderRegistry {
    // Codex asks its own help for terminal flags, which a test must not start a process for.
    registry ??= new ProviderRegistry({ commands: { codexHelp: async () => '' } });

    return registry;
}

/* Bounds that let every command type, every mode start and every folder be a cwd: only for a test about something else. */
export const OPEN_BOUNDS: Pick<SessionManagerOptions, 'commands' | 'modeCeiling' | 'checkCwd' | 'providers'> = {
    commands: {
        approved: () => true,
        approve: () => Promise.resolve()
    },
    modeCeiling: () => null,
    checkCwd: () => Promise.resolve(),
    providers: {
        get: (kind) => shipped().get(kind),
        kinds: () => shipped().kinds()
    }
};
