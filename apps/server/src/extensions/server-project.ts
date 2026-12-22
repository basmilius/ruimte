import { EXTENSION_FILE_MAX_BYTES, extensionCallPermission, fileExtensionsProblem, isUint8Array, writeBytesProblem } from '@ruimte/contracts/extension-client';
import {
    EXTENSION_PROJECT_CALL_NAMES,
    EXTENSION_SERVER_PROJECT_CALLS,
    extensionArgsToJson,
    extensionCallSignal,
    extensionProjectCalls,
    extensionValueFromJson
} from '@ruimte/contracts/extension-project-calls';
import { projectSettingKey } from '@ruimte/contracts/extension-providers';
import type * as PublicServer from '../../../../packages/extension/server';
import { missingPermission } from './policy.ts';
import type { KeyValues } from './server-api.ts';

type Result<Value> = PublicServer.Result<Value>;

interface InProjectOptions {
    /* The id of the extension, for the reason of a refusal. */
    id: string;
    permissions: ReadonlySet<string>;
    ask(method: string, args: unknown[], signal?: AbortSignal): Promise<Result<unknown>>;
    storage: Pick<KeyValues, 'get'>;
}

/* What `files.watch` asked for, by the number the machine names it under. */
type FileWatches = Map<number, (change: PublicServer.FileChange) => void>;

export interface InProject {
    inProject: typeof PublicServer.inProject;
    fileChanged(watch: number, paths: string[] | null): void;
}

/* Why the arguments of a write or a find never reach the machine: the extension's own mistake, or bytes no frame carries. */
function heldBack({ id, permissions }: InProjectOptions, call: string, args: readonly unknown[]): Result<never> | null {
    if (call === 'files.find') {
        const { extensions } = (args[0] as PublicServer.FindFiles | undefined) ?? {};
        const problem = extensions === undefined ? null : fileExtensionsProblem(call, extensions);

        if (problem !== null) {
            throw new TypeError(problem);
        }
    }

    if (call !== 'files.writeBytes') {
        return null;
    }

    const [, bytes, options] = args;
    const problem = writeBytesProblem(bytes, options);

    if (problem !== null) {
        throw new TypeError(problem);
    }

    if (!isUint8Array(bytes) || bytes.byteLength <= EXTENSION_FILE_MAX_BYTES) {
        return null;
    }

    const refused = missingPermission(id, extensionCallPermission(call) ?? call, permissions);

    return { ok: false, error: refused ?? { code: 'limit', message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes` } };
}

/*
 * `inProject` of `server/`: every call of `ProjectApi` made from the one list of them and asked of the machine, which checks its
 * permission and its arguments. Only a listener has to stay in this process, so `files.watch` is made here.
 */
export function createInProject(options: InProjectOptions): InProject {
    const watches: FileWatches = new Map();
    let nextWatch = 1;
    const call = async (projectId: string, name: string, given: readonly unknown[]): Promise<Result<unknown>> => {
        const { args, signal } = extensionCallSignal(given);
        const held = heldBack(options, name, args);

        if (held !== null) {
            return held;
        }

        const answer = await options.ask('project', [projectId, name, extensionArgsToJson(args)], signal);

        // In an object, since a call with nothing to answer crosses the pipe as nothing at all.
        return answer.ok ? { ok: true, value: extensionValueFromJson((answer.value as { value?: unknown } | null)?.value) } : answer;
    };
    const watchFiles = async (projectId: string, path: string, listener: (change: PublicServer.FileChange) => void): Promise<Result<() => void>> => {
        const watch = nextWatch;

        nextWatch += 1;
        // Before the ask, so a change the machine reports with its answer is heard.
        watches.set(watch, listener);

        const watching = await call(projectId, 'files.watch', [path, watch]);

        if (!watching.ok) {
            watches.delete(watch);

            return watching;
        }

        return {
            ok: true,
            value: () => {
                if (watches.delete(watch)) {
                    void options.ask('files.unwatch', [watch]);
                }
            }
        };
    };

    return {
        inProject({ id: projectId }) {
            const areas = extensionProjectCalls(
                (name, args) => call(projectId, name, args),
                [...EXTENSION_PROJECT_CALL_NAMES, ...Object.keys(EXTENSION_SERVER_PROJECT_CALLS)]
            );

            return {
                ...areas,
                files: {
                    ...areas.files,
                    watch: (path: string, listener: (change: PublicServer.FileChange) => void) => watchFiles(projectId, path, listener)
                },
                // The client's section writes the key into what this extension stores, so the read needs no ask of its own.
                projectSettings: { get: (key: string) => options.storage.get(projectSettingKey(projectId, key)) }
                // Built from the list that `ProjectApi` types, so its keys are those of the type.
            } as unknown as PublicServer.ServerProjectApi;
        },
        fileChanged: (watch, paths) => watches.get(watch)?.({ paths })
    };
}
