import { ExtensionRefusal } from '../refusal.ts';
import type { ProjectCallHandlers } from './call.ts';

export const filesCalls: ProjectCallHandlers<'files'> = {
    'files.readText': async ({ machine, projectId }, path, options) => {
        const read = await machine.files().readText(projectId, path);

        return options?.version === true ? read : read.text;
    },
    'files.readBytes': async ({ machine, projectId }, path, options) => {
        const read = await machine.files().readBytes(projectId, path);

        return options?.version === true ? read : read.bytes;
    },
    'files.write': ({ machine, projectId }, path, text, options) => machine.files().writeText(projectId, path, text, options?.version),
    'files.writeBytes': ({ machine, projectId }, path, bytes, options) =>
        machine.files().writeBytes(projectId, path, bytes, { replace: options?.replace, version: options?.version }),
    'files.list': ({ machine, projectId }, folder) => machine.files().list(projectId, folder),
    'files.find': ({ machine, projectId }, options) => machine.files().find(projectId, options ?? {}),
    'files.search': ({ machine, projectId }, text, options) => machine.files().search(projectId, text, options ?? {}),
    'files.createFolder': ({ machine, projectId }, path) => machine.files().createFolder(projectId, path),
    'files.rename': ({ machine, projectId }, path, to) => machine.files().rename(projectId, path, to),
    // The client asked its person before this; `server/` has nobody to ask, and the trash gives it back.
    'files.remove': async ({ machine, projectId }, path) => {
        await machine.files().remove(projectId, path);

        return true;
    },
    'files.watch': async ({ extension, machine, projectId, server, grant }, path, watch) => {
        if (server === null) {
            throw new ExtensionRefusal('unavailable', 'A client follows files over a watch of its own');
        }

        if (!Number.isInteger(watch) || watch < 1) {
            throw new ExtensionRefusal('invalid-input', 'files.watch takes a path and a listener');
        }

        const name = server.watchName(watch);

        await machine.files().watch(extension, name, projectId, path, (paths) => server.fileChanged(watch, paths));

        // The extension may have been turned off while the path was judged, after its watches were let go.
        try {
            grant.check();
        } catch (e) {
            machine.files().unwatch(extension, name);

            throw e;
        }

        return null;
    }
};
