import type { ProjectCallMachine } from './calls/call.ts';

type Ports = { [Name in keyof ProjectCallMachine]: ReturnType<ProjectCallMachine[Name]> };

/* A machine with only the ports a test hands it. A call that reaches another one fails by its name. */
export function machineWith(ports: { readonly [Name in keyof Ports]?: Partial<Ports[Name]> }): ProjectCallMachine {
    const portOf =
        <Name extends keyof Ports>(name: Name) =>
        (): Ports[Name] => {
            const port = ports[name];

            if (port === undefined) {
                throw new Error(`This test has no ${name}`);
            }

            return port as Ports[Name];
        };

    return {
        projects: portOf('projects'),
        actions: portOf('actions'),
        // Every process that ends lets go of its watches and problems, whichever port the test is about.
        files: () => ({ unwatchAll: () => undefined, ...ports.files }) as Ports['files'],
        git: portOf('git'),
        nodes: portOf('nodes'),
        agents: portOf('agents'),
        chats: portOf('chats'),
        terminals: portOf('terminals'),
        problems: () => ({ drop: () => undefined, ...ports.problems }) as Ports['problems'],
        databases: portOf('databases'),
        processes: portOf('processes'),
        usage: portOf('usage'),
        drawings: portOf('drawings'),
        diagrams: portOf('diagrams')
    };
}
