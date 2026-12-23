import { artifacts, host, useLocale, useProject, useStorage } from '@ruimte/extension/client';
import { Button, IconButton, Select } from '@ruimte/extension/ui';
import { useState, useTransition } from 'react';
import type { LedgerRow, LedgerWeek } from '../shared/api';
import { addDays, noonOf } from '../shared/days';
import { clockOf } from '../shared/hours';
import { EntryRow } from './EntryRow';
import { csvOf, markdownOf, sumOf, type ExportWords } from './export';
import { NextIcon, PreviousIcon } from './icons';
import { useLedger } from './server';
import './timeledger.css';

type Scope = 'all' | 'project';

export default function WeekPanel() {
    const { t } = useLocale();
    const [day, setDay] = useState<string | null>(null);
    const [turning, startTurning] = useTransition();
    const ledger = useLedger();
    const week = ledger.week.use(day);

    if (!week.ok) {
        return (
            <div className="timeledger-empty" role="alert">
                <strong>{t('panel.failed')}</strong>
                <span>{week.error.message}</span>
                <Button variant="secondary" onClick={() => ledger.week.reload(day)}>
                    {t('panel.retry')}
                </Button>
            </div>
        );
    }

    return <Week week={week.value} turning={turning} onTurn={(next) => startTurning(() => setDay(next))} />;
}

function Week({ week, turning, onTurn }: { week: LedgerWeek; turning: boolean; onTurn(day: string | null): void }) {
    const { t, format } = useLocale();
    const project = useProject();
    const [scope, setScope] = useStorage<Scope>('scope', 'all', 'computer');
    const rows = week.rows.filter((row) => scope === 'all' || row.project === project.id);
    const days = Array.from({ length: 7 }, (_, i) => addDays(week.from, i));
    const isCurrent = days.includes(week.today);
    const range = t('panel.range', { from: format.formatDay(noonOf(week.from)), to: format.formatDayWithYear(noonOf(addDays(week.from, 6))) });

    return (
        <div className="timeledger-panel" aria-busy={turning}>
            <header className="timeledger-head">
                <IconButton label={t('panel.previous')} onClick={() => onTurn(addDays(week.from, -7))}>
                    <PreviousIcon />
                </IconButton>
                <span className="timeledger-range">{range}</span>
                <IconButton label={t('panel.next')} disabled={isCurrent} onClick={() => onTurn(addDays(week.from, 7))}>
                    <NextIcon />
                </IconButton>
            </header>
            <div className="timeledger-bar">
                <Select<Scope>
                    label={t('panel.scope')}
                    size="sm"
                    value={scope}
                    items={[
                        { value: 'all', label: t('panel.allProjects') },
                        { value: 'project', label: t('panel.thisProject') }
                    ]}
                    onValueChange={setScope}
                />
                {!isCurrent && (
                    <Button size="sm" variant="ghost" onClick={() => onTurn(null)}>
                        {t('panel.thisWeek')}
                    </Button>
                )}
            </div>
            <WeekChart days={days} today={week.today} rows={rows} />
            {rows.length === 0 ? (
                <div className="timeledger-empty">
                    <strong>{t('panel.empty')}</strong>
                    <span>{t(isCurrent ? 'panel.emptyNow' : 'panel.emptyThen')}</span>
                </div>
            ) : (
                <>
                    {days.map((day) => (
                        <Day key={day} day={day} rows={rows.filter((row) => row.day === day)} />
                    ))}
                    <Exports week={week} rows={rows} range={range} />
                </>
            )}
        </div>
    );
}

function WeekChart({ days, today, rows }: { days: string[]; today: string; rows: LedgerRow[] }) {
    const { t, format } = useLocale();
    const totals = days.map((day) => sumOf(rows.filter((row) => row.day === day)));
    const most = Math.max(...totals, 1);

    return (
        <section className="timeledger-week">
            <div className="timeledger-total">
                <strong>{clockOf(sumOf(rows))}</strong>
                <span>{t('panel.hours')}</span>
            </div>
            <ol className="timeledger-chart">
                {days.map((day, i) => (
                    <li
                        key={day}
                        aria-label={`${format.formatWeekday(noonOf(day), 'long')} ${clockOf(totals[i] ?? 0)}`}
                        aria-current={day === today ? 'date' : undefined}
                    >
                        <span className="timeledger-column">
                            <span style={{ height: `${((totals[i] ?? 0) / most) * 100}%` }} />
                        </span>
                        <span>{format.formatWeekday(noonOf(day), 'short')}</span>
                    </li>
                ))}
            </ol>
        </section>
    );
}

function Day({ day, rows }: { day: string; rows: LedgerRow[] }) {
    const { format } = useLocale();

    if (rows.length === 0) {
        return null;
    }

    return (
        <section>
            <h3 className="timeledger-day">
                <span>
                    {format.formatWeekday(noonOf(day), 'long')} {format.formatDay(noonOf(day))}
                </span>
                <span>{clockOf(sumOf(rows))}</span>
            </h3>
            {rows.map((row) => (
                <EntryRow key={JSON.stringify([row.project, row.branch])} row={row} />
            ))}
        </section>
    );
}

function Exports({ week, rows, range }: { week: LedgerWeek; rows: LedgerRow[]; range: string }) {
    const { t } = useLocale();
    const [publishing, setPublishing] = useState(false);
    const words: ExportWords = {
        title: t('export.title', { range }),
        day: t('export.day'),
        project: t('export.project'),
        branch: t('export.branch'),
        hours: t('export.hours'),
        counted: t('export.counted'),
        total: t('export.total'),
        noBranch: t('entry.noBranch')
    };
    const name = `hours-${week.from}`;

    const saveFile = () =>
        host.busy({ title: { t: 'export.saving' }, toast: true }, async (_signal, toast) => {
            const saved = await host.saveFile({
                name: `${name}.csv`,
                // The mark in front has a spreadsheet read the names as UTF-8.
                bytes: new TextEncoder().encode(`\uFEFF${csvOf(rows, words)}`),
                mime: 'text/csv',
                announce: toast
            });

            if (!saved.ok) {
                toast?.fail(saved.error.code === 'unavailable' ? { t: 'export.desktopOnly' } : saved.error.message);
            }
        });

    const publish = async () => {
        setPublishing(true);

        const published = await artifacts.publish(
            [
                { name: `${name}.md`, text: markdownOf(rows, words) },
                { name: `${name}.csv`, text: csvOf(rows, words) }
            ],
            { title: words.title, kind: 'report', key: name }
        );

        setPublishing(false);
        host.notify(published.ok ? { t: 'export.published' } : published.error.message, { tone: published.ok ? 'neutral' : 'error' });
    };

    return (
        <footer className="timeledger-exports">
            <Button variant="secondary" size="sm" onClick={() => void saveFile()}>
                {t('export.file')}
            </Button>
            <Button variant="secondary" size="sm" disabled={publishing} onClick={() => void publish()}>
                {t('export.output')}
            </Button>
        </footer>
    );
}
