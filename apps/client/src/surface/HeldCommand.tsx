import { isSecretReference, type LaunchHeld } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { visibleText } from '@/surface/visible-text';

/*
 * One launch waiting on approval, with every variable the approval covers, since a change to those alone asks again.
 * The port of the worktree names the value it replaces, which the approval covers and the port itself does not.
 */
export function HeldCommand({ held }: { held: LaunchHeld }) {
    const { t } = useTranslation('launches');
    const port = held.worktreePort;
    const replaced = port === undefined ? undefined : held.env?.[port.variable];
    const variables = Object.entries(held.env ?? {}).filter(([key]) => key !== port?.variable);

    return (
        <code className="block rounded-md bg-surface-sunken px-2 py-1.5 font-mono break-all whitespace-pre-wrap text-text">
            {port !== undefined && (
                <span className="block">
                    <span className="text-text-faint">{visibleText(port.variable)}=</span>
                    {port.port}{' '}
                    <span className="text-text-faint">
                        {replaced === undefined
                            ? t('worktreePort')
                            : t('worktreePortInstead', { value: isSecretReference(replaced) ? t('edit.secret') : visibleText(replaced) })}
                    </span>
                </span>
            )}
            {variables.map(([key, value]) => (
                <span key={key} className="block">
                    <span className="text-text-faint">{visibleText(key)}=</span>
                    {isSecretReference(value) ? <span className="text-text-muted">{t('edit.secret')}</span> : visibleText(value)}
                </span>
            ))}
            <span className="text-text-faint">{visibleText(held.cwd)} $ </span>
            {visibleText(held.command)}
        </code>
    );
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
