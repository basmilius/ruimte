// werift's @peculiar/x509 imports this before tsyringe, but a compiled bundle runs tsyringe first and the daemon dies on start.
import 'reflect-metadata';
import { settledHealth } from '@ruimte/service/health';
import { portTaken, startMachine } from './cli/start.ts';
import { forgetInheritedSession, parseServerArgs } from './config.ts';
import { holdHome } from './disk/home-lock.ts';
import { errorText } from './error-text.ts';
import { stampConsole } from './telemetry/log-time.ts';
import { reportFatal, startTelemetry, telemetrySettings } from './telemetry/reporter.ts';
import { startWatchdog } from './telemetry/watchdog.ts';

function fail(error: unknown): never {
    console.error(errorText(error));
    process.exit(1);
}

/*
 * For what nothing caught, a throw at the top level of this module too: without a listener Bun prints it
 * with a code frame of the bundle. A release build reports it first, which never takes longer than two seconds.
 */
function crash(error: unknown): void {
    console.error(errorText(error));
    void reportFatal(error).finally(() => process.exit(1));
}
process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

/* One binary, several jobs. The daemon is imported only when it serves, so the CLI commands do not pay for loading the terminal emulator. */
const arguments_ = process.argv.slice(2);
if (arguments_[0] === 'device-helper') {
    const deviceId = arguments_[1];
    if (!deviceId || arguments_.length !== 2) {
        fail(new Error('Usage: ruimte device-helper <device-id>'));
    }
    const { runDeviceHelper } = await import('./devices/native-helper.ts');
    process.exit(await runDeviceHelper(deviceId));
}
if (arguments_[0] === 'visual-render') {
    const { runRenderChild } = await import('./visuals/render-child.ts');
    process.exit(await runRenderChild());
}
if (arguments_[0] === 'linux-runtime') {
    const { runLinuxRuntime } = await import('./cli/linux-runtime.ts');
    process.exit(
        await runLinuxRuntime(arguments_.slice(1), {
            fetch,
            untar: async (archive, into) => {
                // `tar` is on macOS, Linux and Windows 10 and later alike.
                const code = await Bun.spawn(['tar', '-xzf', archive, '-C', into], { stdio: ['ignore', 'inherit', 'inherit'] }).exited;
                if (code !== 0) {
                    throw new Error(`tar could not unpack ${archive}`);
                }
            },
            line: (text) => console.log(text)
        })
    );
}

const config = parseServerArgs(arguments_);

if (config.command === 'version') {
    const { VERSION } = await import('./version.ts');
    console.log(VERSION);
    process.exit(0);
}

if (config.command === 'service') {
    const { runService } = await import('./cli/service.ts');
    const { COMPILED } = await import('./version.ts');
    process.exit(await runService(config.args, { port: config.port, ruimteHome: config.home, compiled: COMPILED }));
}

if (config.command === 'status') {
    const { runStatus } = await import('./cli/status.ts');
    process.exit(await runStatus({ port: config.port, home: config.home, json: config.json === true, check: config.check === true }));
}

if (config.command === 'closed-lid') {
    const { runClosedLid } = await import('./cli/closed-lid.ts');
    const { closedLidRulePath } = await import('./power/closed-lid.ts');
    const { readLocalSecret } = await import('./auth/local-secret.ts');
    const { readMachineStatus } = await import('./cli/machine-status.ts');
    const { fileExists } = await import('@adecore/utils/fs');
    const { userInfo } = await import('node:os');
    const uid = process.getuid?.() ?? -1;
    process.exit(
        await runClosedLid({
            action: config.args[0] ?? '',
            platform: process.platform,
            uid,
            user: userInfo().username,
            rulePresent: () => fileExists(closedLidRulePath(uid)),
            runAttached: (command) => Bun.spawn(command, { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }).exited,
            status: async () => {
                const secret = await readLocalSecret(config.home).catch(() => null);
                if (secret === null) {
                    return null;
                }
                const answer = await readMachineStatus(config.port, secret, (input, init) => fetch(input, init));
                return 'status' in answer ? answer.status : null;
            },
            out: (line) => console.log(line),
            err: (line) => console.error(line)
        })
    );
}

if (config.command === 'login') {
    const { runLogin } = await import('./cli/login.ts');
    // Ctrl+C withdraws the code, so it stops working on the approval page as well.
    const stop = new AbortController();
    process.once('SIGINT', () => stop.abort());
    process.exit(await runLogin({ port: config.port, home: config.home, addressBookUrl: process.env.RUIMTE_PULSAR_URL, signal: stop.signal }));
}

if (config.command === 'logout') {
    const { runLogout } = await import('./cli/logout.ts');
    process.exit(await runLogout({ port: config.port, home: config.home }));
}

if (config.command === 'join') {
    const { runJoin } = await import('./cli/join.ts');
    process.exit(await runJoin({ port: config.port, home: config.home, accountId: config.args[0] ?? '' }));
}

if (config.command === 'notify') {
    const { runNotify } = await import('./cli/notify.ts');
    process.exit(
        await runNotify({ port: config.port, home: config.home, ...(config.node === undefined ? {} : { node: config.node }), text: config.args.join(' ') })
    );
}

if (config.command === 'extension') {
    const { runExtension } = await import('./cli/extension.ts');
    process.exit(await runExtension(config.args, { port: config.port, home: config.home }));
}

if (config.command === 'voice') {
    const { processKeyReader, runVoice } = await import('./cli/voice.ts');
    process.exit(
        await runVoice({
            args: config.args,
            home: config.home,
            interactive: process.stdin.isTTY === true,
            readKey: processKeyReader(process.stdin, (text) => process.stderr.write(text))
        })
    );
}

// Only after the CLI commands: `ruimte notify` runs inside a session and needs these to find it.
forgetInheritedSession(process.env);
// Read into the config already; a shell must not pass it on to a daemon started by hand inside a session.
delete process.env.RUIMTE_SERVICE;
// The desktop app sets it on the daemon it starts as its child, for the reports only.
const launchedByDesktop = process.env.RUIMTE_LAUNCHED_BY === 'desktop';
delete process.env.RUIMTE_LAUNCHED_BY;

// The daemon installs listeners of its own that let a lost TURN server pass, which these would end the process on.
process.off('uncaughtException', crash);
process.off('unhandledRejection', crash);
try {
    const refused = await startMachine(config, {
        portTaken,
        // A machine that is still wiring itself holds the port too; it is waited for, so it is never called another program.
        askRunningMachine: (port) => settledHealth(port),
        holdHome: () => {
            const hold = holdHome(config.home, config.port);

            return 'holder' in hold ? hold.holder : null;
        },
        wait: (ms) => Bun.sleep(ms),
        start: async () => {
            // A terminal shows the greeting as it is; a log file needs the time of every line.
            if (!process.stdout.isTTY) {
                stampConsole();
            }
            const launcher = config.underService ? 'service' : launchedByDesktop ? 'desktop' : 'standalone';
            const telemetry = telemetrySettings(launcher, config.home);
            if (telemetry !== null) {
                await startTelemetry(telemetry);
            }
            startWatchdog(telemetry);
            const { startDaemon } = await import('./daemon.ts');
            await startDaemon(config, launcher);
        },
        err: (line) => console.error(line)
    });
    if (refused !== null) {
        process.exit(refused);
    }
} catch (e) {
    crash(e);
}
