const DEBUG_SWITCHES = [
    'remote-debugging-port',
    'remote-debugging-pipe',
    'inspect',
    'inspect-brk',
    'inspect-wait',
    'inspect-port',
    'inspect-brk-node',
    'inspect-brk-host',
    'enable-node-inspector-integration'
];

export function allowsDesktopStartup(packaged: boolean, argv: readonly string[], hasSwitch: (name: string) => boolean): boolean {
    return !packaged || !DEBUG_SWITCHES.some((name) => hasSwitch(name) || argv.some((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`)));
}
