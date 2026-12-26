import { parseServerArgs } from '../config.ts';
import { runExtension } from './extension.ts';

/* `ruimte extension` in a process of its own, with the arguments the daemon's binary was given. */
const config = parseServerArgs(process.argv.slice(2));

process.exit(await runExtension(config.args, { port: config.port, home: config.home }));
