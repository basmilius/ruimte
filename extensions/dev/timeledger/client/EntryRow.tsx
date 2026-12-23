import { host, useLocale } from '@ruimte/extension/client';
import { Button, Field, IconButton, Input, ListRow } from '@ruimte/extension/ui';
import { useState, type FormEvent } from 'react';
import type { LedgerRow } from '../shared/api';
import { clockOf, minutesIn } from '../shared/hours';
import { EditIcon } from './icons';
import { useLedger } from './server';

export function EntryRow({ row }: { row: LedgerRow }) {
    const { t } = useLocale();
    const [editing, setEditing] = useState(false);
    const branch = row.branch ?? t('entry.noBranch');

    return (
        <>
            <ListRow variant="inset" selected={editing} className="timeledger-entry">
                <span className="timeledger-name">
                    {row.projectName} <small>{branch}</small>
                </span>
                {row.running && <span className="timeledger-running" role="img" aria-label={t('entry.running')} title={t('entry.running')} />}
                {row.corrected && <small title={t('entry.counted', { time: clockOf(row.counted) })}>{t('entry.corrected')}</small>}
                <span className="timeledger-time">{clockOf(row.minutes)}</span>
                <IconButton
                    size="sm"
                    label={t('entry.edit', { project: row.projectName, branch })}
                    aria-expanded={editing}
                    onClick={() => setEditing(!editing)}
                >
                    <EditIcon />
                </IconButton>
            </ListRow>
            {editing && <EntryForm row={row} onDone={() => setEditing(false)} />}
        </>
    );
}

function EntryForm({ row, onDone }: { row: LedgerRow; onDone(): void }) {
    const { t } = useLocale();
    const ledger = useLedger();
    const [text, setText] = useState(() => clockOf(row.minutes));
    const [wrong, setWrong] = useState(false);
    const [saving, setSaving] = useState(false);

    const correct = async (minutes: number | null) => {
        setSaving(true);

        const { project, branch, day } = row;
        const corrected = await ledger.correct({ project, branch, day }, minutes);

        setSaving(false);

        if (corrected.ok) {
            onDone();
        } else {
            host.notify(corrected.error.message, { tone: 'error' });
        }
    };

    const submit = (event: FormEvent) => {
        event.preventDefault();

        const minutes = minutesIn(text);

        if (minutes === null) {
            setWrong(true);

            return;
        }

        void correct(minutes);
    };

    return (
        <form className="timeledger-form" onSubmit={submit}>
            <Field label={t('entry.time')} hint={t('entry.hint', { time: clockOf(row.counted) })} error={wrong ? t('entry.wrong') : undefined}>
                <Input
                    size="sm"
                    value={text}
                    autoFocus
                    onChange={(event) => {
                        setText(event.target.value);
                        setWrong(false);
                    }}
                />
            </Field>
            <div className="timeledger-buttons">
                <Button type="submit" size="sm" variant="primary" disabled={saving}>
                    {t('entry.save')}
                </Button>
                <Button size="sm" variant="ghost" onClick={onDone}>
                    {t('entry.cancel')}
                </Button>
                {row.corrected && (
                    <Button size="sm" variant="ghost" disabled={saving} onClick={() => void correct(null)}>
                        {t('entry.restore')}
                    </Button>
                )}
            </div>
        </form>
    );
}
