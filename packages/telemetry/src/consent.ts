/*
 * Whether a build reports anything: only a release stamped with `RUIMTE_TELEMETRY`, and never while the person set
 * `DO_NOT_TRACK` (consoledonottrack.com), which wins over every switch of Ruimte's own. The caller reads the stamp as
 * the literal `process.env.RUIMTE_TELEMETRY`, since the build's `--define` replaces only that expression and the
 * variable is not in the environment of a running release.
 */
export function reportsIn(stampedRelease: boolean, env: Readonly<Record<string, string | undefined>>): boolean {
    return stampedRelease && !doNotTrack(env);
}

/* Any value but empty, `0` or `false` asks for no tracking. */
export function doNotTrack(env: Readonly<Record<string, string | undefined>>): boolean {
    const value = env.DO_NOT_TRACK?.trim().toLowerCase();

    return value !== undefined && value !== '' && value !== '0' && value !== 'false';
}
