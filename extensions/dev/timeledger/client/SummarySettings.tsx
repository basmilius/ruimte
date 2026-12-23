import { host, useLocale } from '@ruimte/extension/client';
import { Button, Input, Select, SettingsRow, SettingsSection, Switch } from '@ruimte/extension/ui';
import { useState } from 'react';
import type { SummarySettings as Summary } from '../shared/api';
import { addDays, noonOf } from '../shared/days';
import { useLedger } from './server';
import './timeledger.css';

const A_MONDAY = '2026-01-05';

export default function SummarySettings() {
    const { t } = useLocale();
    const ledger = useLedger();
    const summary = ledger.summary.use();

    if (!summary.ok) {
        return (
            <div className="timeledger-empty" role="alert">
                <span>{summary.error.message}</span>
                <Button variant="secondary" onClick={() => ledger.summary.reload()}>
                    {t('panel.retry')}
                </Button>
            </div>
        );
    }

    return <SummaryForm stored={summary.value} />;
}

function SummaryForm({ stored }: { stored: Summary }) {
    const { t, format } = useLocale();
    const ledger = useLedger();
    const [summary, setSummary] = useState(stored);
    const [time, setTime] = useState(stored.time);

    const change = async (patch: Partial<Summary>) => {
        const next = { ...summary, ...patch };

        setSummary(next);

        const saved = await ledger.saveSummary(next);

        if (saved.ok) {
            ledger.summary.reload();
        } else {
            setSummary(summary);
            setTime(summary.time);
            host.notify(saved.error.message, { tone: 'error' });
        }
    };

    return (
        <SettingsSection title={t('settings.title')}>
            <SettingsRow
                label={t('settings.enabled')}
                description={t('settings.enabledHint')}
                control={<Switch checked={summary.enabled} label={t('settings.enabled')} onCheckedChange={(enabled) => void change({ enabled })} />}
            />
            <SettingsRow
                label={t('settings.when')}
                description={t('settings.whenHint')}
                muted={!summary.enabled}
                control={
                    <span className="timeledger-when">
                        <Select
                            label={t('settings.day')}
                            value={String(summary.weekday)}
                            disabled={!summary.enabled}
                            items={[1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
                                value: String(weekday),
                                label: format.formatWeekday(noonOf(addDays(A_MONDAY, weekday - 1)), 'long')
                            }))}
                            onValueChange={(weekday) => void change({ weekday: Number(weekday) })}
                        />
                        <Input
                            type="time"
                            aria-label={t('settings.time')}
                            value={time}
                            disabled={!summary.enabled}
                            onChange={(event) => setTime(event.target.value)}
                            onBlur={() => {
                                if (time === '') {
                                    setTime(summary.time);
                                } else if (time !== summary.time) {
                                    void change({ time });
                                }
                            }}
                        />
                    </span>
                }
            />
        </SettingsSection>
    );
}
