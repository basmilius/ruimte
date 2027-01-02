import { isSecretReference, type LaunchHeld } from '@ruimte/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HeldMore, HeldText } from '@/surface/HeldText';
import { visibleText } from '@/surface/visible-text';

interface HeldProgramProps {
    command: string;
    cwd: string;
    env?: Readonly<Record<string, string>>;
    /* How a value reads, for a caller whose values may stand for something else. */
    showValue?: (value: string) => ReactNode;
    /* What stands before the variables. */
    lead?: ReactNode;
}

const SHOWN_VARIABLES = 8;

function heldValue(value: string): ReactNode {
    return <HeldText text={value} />;
}

/*
 * A program that waits for a person's yes, wherever that yes is asked: every variable it gets, the folder it runs in and
 * the command, each with what would hide a part of it made visible. What does not fit is counted, and shown when asked.
 */
export function HeldProgram({ command, cwd, env = {}, showValue = heldValue, lead }: HeldProgramProps) {
    const [everyVariable, setEveryVariable] = useState(false);
    const variables = Object.entries(env);
    const left = variables.length - SHOWN_VARIABLES;

    return (
        <code className="block rounded-md bg-surface-sunken px-2 py-1.5 font-mono break-all whitespace-pre-wrap text-text">
            {lead}
            {(everyVariable ? variables : variables.slice(0, SHOWN_VARIABLES)).map(([key, value]) => (
                <span key={key} className="block">
                    <span className="text-text-faint">{visibleText(key)}=</span>
                    {showValue(value)}
                </span>
            ))}
            {left > 0 && (
                <span className="block">
                    <HeldMore unit="variables" count={left} whole={everyVariable} onToggle={() => setEveryVariable(!everyVariable)} />
                </span>
            )}
            <span className="text-text-faint">{visibleText(cwd)} $ </span>
            <HeldText text={command} />
        </code>
    );
}

/*
 * One launch waiting on approval, with every variable the approval covers, since a change to those alone asks again.
 * The port of the worktree names the value it replaces, which the approval covers and the port itself does not.
 */
export function HeldCommand({ held }: { held: LaunchHeld }) {
    const { t } = useTranslation('launches');
    const port = held.worktreePort;
    const replaced = port === undefined ? undefined : held.env?.[port.variable];
    const variables = Object.fromEntries(Object.entries(held.env ?? {}).filter(([key]) => key !== port?.variable));
    const showValue = (value: string): ReactNode => (isSecretReference(value) ? <span className="text-text-muted">{t('edit.secret')}</span> : heldValue(value));
    const lead = port !== undefined && (
        <span className="block">
            <span className="text-text-faint">{visibleText(port.variable)}=</span>
            {port.port}{' '}
            <span className="text-text-faint">
                {replaced === undefined
                    ? t('worktreePort')
                    : t('worktreePortInstead', { value: isSecretReference(replaced) ? t('edit.secret') : visibleText(replaced) })}
            </span>
        </span>
    );

    return <HeldProgram command={held.command} cwd={held.cwd} env={variables} showValue={showValue} lead={lead} />;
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
