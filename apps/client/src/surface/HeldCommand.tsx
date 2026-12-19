import { isSecretReference, type LaunchHeld } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { visibleText } from '@/surface/visible-text';

/*
 * One launch waiting on approval, with every variable the approval covers, since a change to those alone asks again.
 * The launches and the approval card in the prompt stack draw it alike, so both say exactly what a yes lets run.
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
