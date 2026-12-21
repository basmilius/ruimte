import { isSecretReference, type LaunchHeld } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { visibleText } from '@/surface/visible-text';

/*
 * One launch waiting on approval, with every variable the approval covers, since a change to those alone asks again.
 */
export function HeldCommand({ held }: { held: LaunchHeld }) {
    const { t } = useTranslation('launches');

    return (
        <code className="block rounded-md bg-surface-sunken px-2 py-1.5 font-mono break-all whitespace-pre-wrap text-text">
            {Object.entries(held.env ?? {}).map(([key, value]) => (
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
