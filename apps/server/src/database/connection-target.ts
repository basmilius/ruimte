import type { DatabaseConnection } from '@ruimte/contracts';

/* What leads a connection somewhere and logs it in, so a password handed over for one never goes to another. */
export function connectionTarget(config: DatabaseConnection['config']): string {
    const { password: _password, readOnly: _readOnly, database: _database, create: _create, ...rest } = config;
    return JSON.stringify(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));
}
