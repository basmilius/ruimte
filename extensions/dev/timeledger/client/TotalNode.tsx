import { useLocale, useProject } from '@ruimte/extension/client';
import { Button } from '@ruimte/extension/ui';
import { clockOf } from '../shared/hours';
import { useLedger } from './server';
import './timeledger.css';

export default function TotalNode() {
    const { t } = useLocale();
    const project = useProject();
    const ledger = useLedger();
    const totals = ledger.totals.use(project.id);

    if (!totals.ok) {
        return (
            <div className="timeledger-node" role="alert">
                <span>{totals.error.message}</span>
                <Button size="sm" variant="secondary" onClick={() => ledger.totals.reload(project.id)}>
                    {t('panel.retry')}
                </Button>
            </div>
        );
    }

    const { all, week, today, running } = totals.value;

    return (
        <div className="timeledger-node">
            <strong>{clockOf(all)}</strong>
            <span>
                {running && <span className="timeledger-running" />} {t(running ? 'node.running' : 'node.total')}
            </span>
            <dl>
                <div>
                    <dt>{t('node.today')}</dt>
                    <dd>{clockOf(today)}</dd>
                </div>
                <div>
                    <dt>{t('node.week')}</dt>
                    <dd>{clockOf(week)}</dd>
                </div>
            </dl>
        </div>
    );
}
