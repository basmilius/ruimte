import { resolve } from 'node:path';
import { runLinkCommand } from '@adecore/dev/link';

await runLinkCommand({
    root: resolve(import.meta.dirname, '..'),
    // The daemon image never sees the root manifest, so its own carries a copy of the catalog.
    catalogCopies: ['apps/server/docker/workspace-package.json']
});
