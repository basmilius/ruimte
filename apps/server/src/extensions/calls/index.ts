import type { ExtensionServerProjectCall } from '@ruimte/contracts/extension-project-calls';
import { agentsCalls } from './agents.ts';
import type { ProjectCallContext, ProjectCallHandlers } from './call.ts';
import { canvasCalls } from './canvas.ts';
import { chatsCalls } from './chats.ts';
import { contextCalls } from './context.ts';
import { databaseCalls } from './database.ts';
import { filesCalls } from './files.ts';
import { gitCalls } from './git.ts';
import { plansCalls } from './plans.ts';
import { problemsCalls } from './problems.ts';
import { diagramsCalls, drawingsCalls } from './sheets.ts';
import { terminalsCalls } from './terminals.ts';
import { viewsCalls } from './views.ts';
import { worktreesCalls } from './worktrees.ts';

/* Every call the machine answers itself, for `server/` and a client alike. The calls that are an action of the machine have no handler here. */
const HANDLERS: ProjectCallHandlers = {
    ...filesCalls,
    ...gitCalls,
    ...worktreesCalls,
    ...canvasCalls,
    ...viewsCalls,
    ...drawingsCalls,
    ...diagramsCalls,
    ...chatsCalls,
    ...plansCalls,
    ...agentsCalls,
    ...terminalsCalls,
    ...databaseCalls,
    ...contextCalls,
    ...problemsCalls
};

export type ProjectCallHandler = (context: ProjectCallContext, ...args: unknown[]) => unknown;

/* The handler of a call, whose arguments `parseExtensionProjectArgs` held to the call's own. */
export function projectCallHandler(call: ExtensionServerProjectCall): ProjectCallHandler | undefined {
    return Object.hasOwn(HANDLERS, call) ? (HANDLERS[call as keyof ProjectCallHandlers] as ProjectCallHandler) : undefined;
}
