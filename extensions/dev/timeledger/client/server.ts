import { useServer } from '@ruimte/extension/client';
import type { Api } from '../server';
import type { LedgerEvents } from '../shared/api';

export function useLedger() {
    return useServer<Api, LedgerEvents>({ reloadOn: ['ledger.changed'] });
}
