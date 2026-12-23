import type { LaunchesDocument, LaunchSourceFailure } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { titleHere } from '@/i18n/title-here';
import type { Translate } from '@/i18n/translate';

/* A machine may name a reason this client does not know yet, which then reads as a plain failure. */
function failureText({ name, reason, said }: LaunchSourceFailure, t: Translate): string {
    if (said !== undefined) {
        return t('source.failedSaying', { name, said: titleHere(said) });
    }

    switch (reason) {
        case 'timeout':
            return t('source.timeout', { name });
        case 'stopped':
            return t('source.stopped', { name });
        case 'unreadable':
            return t('source.unreadable', { name });
        default:
            return t('source.failed', { name });
    }
}

/* Which extensions list fewer launches than they have, and why, so a missing launch does not read as one that never was. */
export function SourceFailures({ document, className }: { document: LaunchesDocument; className?: string }) {
    const { t } = useTranslation('launches');

    if (document.sourceFailures === undefined || document.sourceFailures.length === 0) {
        return null;
    }

    return (
        <div className={className}>
            {document.sourceFailures.map((failure) => (
                <p key={`${failure.extension}/${failure.source ?? ''}`} className="line-clamp-4 break-words text-xs text-text-muted">
                    {failureText(failure, t)}
                </p>
            ))}
        </div>
    );
}
