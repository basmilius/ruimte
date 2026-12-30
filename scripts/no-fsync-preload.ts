import { open } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';

/*
 * The unit runs flush nothing to disk. An fsync only decides what is left after a power cut, which no unit test can
 * show, and on a Windows runner it took more than half of the run. `bunfig.toml` and `windows-ci.bunfig.toml` load
 * this; the integration runs keep the real one.
 */

const fs = createRequire(import.meta.url)('node:fs') as Record<string, unknown>;

function flushed(_descriptor: number, done: (error: null) => void): void {
    queueMicrotask(() => done(null));
}

Object.assign(fs, { fsync: flushed, fdatasync: flushed });
// Bun gives the named bindings of an ESM import the new functions only when asked.
syncBuiltinESMExports();

// Every file `node:fs/promises` opens shares this prototype, which nothing exports.
const handle = await open(import.meta.path, 'r');
Object.assign(Object.getPrototypeOf(handle) as object, { sync: async () => undefined, datasync: async () => undefined });
await handle.close();
