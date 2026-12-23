import { isSecretReference, type LaunchHeld } from '@ruimte/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleText } from '@/surface/visible-text';

interface HeldProgramProps {
    command: string;
    cwd: string;
    env?: Readonly<Record<string, string>>;
    /* How a value reads, for a caller whose values may stand for something else. */
    showValue?: (value: string) => ReactNode;
}

/*
 * A program that waits for a person's yes, wherever that yes is asked: every variable it gets, the folder it runs in and
 * the command, each with what would hide a part of it made visible.
 */
export function HeldProgram({ command, cwd, env = {}, showValue = visibleText }: HeldProgramProps) {
    return (
        <code className="block rounded-md bg-surface-sunken px-2 py-1.5 font-mono break-all whitespace-pre-wrap text-text">
            {Object.entries(env).map(([key, value]) => (
                <span key={key} className="block">
                    <span className="text-text-faint">{visibleText(key)}=</span>
                    {showValue(value)}
                </span>
            ))}
            <span className="text-text-faint">{visibleText(cwd)} $ </span>
            {visibleText(command)}
        </code>
    );
}

/*
 * One launch waiting on approval, with every variable the approval covers, since a change to those alone asks again.
 */
export function HeldCommand({ held }: { held: LaunchHeld }) {
    const { t } = useTranslation('launches');
    const showValue = (value: string): ReactNode =>
        isSecretReference(value) ? <span className="text-text-muted">{t('edit.secret')}</span> : visibleText(value);

    return <HeldProgram command={held.command} cwd={held.cwd} env={held.env ?? {}} showValue={showValue} />;
}

/* Every launch a yes covers, each under its name when a group starts them. */
export function HeldCommands({ held, group }: { held: readonly LaunchHeld[]; group: boolean }) {
    return (
        <ul className="flex min-w-0 flex-col gap-1.5">
            {held.map((launch) => (
                <li key={launch.launchId} className="flex min-w-0 flex-col gap-1">
                    {group && <span className="text-xs text-text-muted">{visibleText(launch.name ?? launch.launchId)}</span>}
                    <HeldCommand held={launch} />
                </li>
            ))}
        </ul>
    );
}
