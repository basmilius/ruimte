import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { EXTENSION_CLI_FILE } from '@ruimte/service/runtime';
import { bunRuntime, type LanguageRuntime } from '../language/runtime.ts';
import { COMPILED } from '../version.ts';

/* The command line of `ruimte extension` for a process of its own; `execArgv` holds the conditions a checkout resolves its packages with. */
export function extensionCommand(
    arguments_: readonly string[],
    compiled: boolean = COMPILED,
    runtime: LanguageRuntime = bunRuntime(compiled),
    execArgv: readonly string[] = process.execArgv
): string[] {
    // Beside `main.ts` and not beside this module: the compiler follows a path it can read, and would compile that module in after all.
    const script = compiled ? join(dirname(runtime.command), EXTENSION_CLI_FILE) : join(dirname(Bun.main), 'cli', 'extension-main.ts');

    return [runtime.command, ...runtime.args, ...(compiled ? [] : execArgv), script, ...arguments_];
}

/*
 * Runs `ruimte extension` on Bun itself. It bundles, installs and tests, and one call to `Bun.build`
 * in the daemon would keep Bun's bundler and JIT in its binary, 65 MB that nothing else there uses.
 */
export function runExtensionCli(arguments_: readonly string[]): Promise<number> {
    const [command = '', ...args] = extensionCommand(arguments_);
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...bunRuntime().env } });

    // Ctrl+C reaches both, and `dev` still has a link to take back, so this side only waits.
    process.on('SIGINT', () => undefined);
    process.on('SIGTERM', () => child.kill('SIGTERM'));

    return new Promise((resolve) => {
        child.once('error', (error) => {
            console.error(`Could not start ${command}: ${error.message}`);
            resolve(1);
        });
        child.once('exit', (code) => resolve(code ?? 1));
    });
}
