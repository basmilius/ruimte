import { describe, expect, test } from 'bun:test';
import { CloudflareClient, createTransport, withScope } from '@sentry/cloudflare';
import type { Env } from './env.ts';
import { telemetryOptions } from './telemetry.ts';

const ENV = { PUBLIC_ORIGIN: 'https://maps.test' } satisfies Env;

describe('the telemetry of the map service', () => {
    test('is off without a DSN', () => {
        expect(telemetryOptions(ENV)).toBeUndefined();
    });

    test('reports under the DSN and release of the deploy, without tracing', () => {
        const options = telemetryOptions({ ...ENV, OBSERVATORY_DSN: 'https://key@ingest.test/9', OBSERVATORY_RELEASE: 'maps@0123456789ab' });

        expect(options).toMatchObject({ dsn: 'https://key@ingest.test/9', release: 'maps@0123456789ab', defaultIntegrations: false, maxBreadcrumbs: 0 });
        expect(options?.tracesSampleRate).toBeUndefined();
    });

    test('sends the warnings and errors of the console, and none of its other lines', () => {
        const options = telemetryOptions({ ...ENV, OBSERVATORY_DSN: 'https://key@ingest.test/9' })!;
        const integrations = Array.isArray(options.integrations) ? options.integrations : [];
        const sent: string[] = [];
        const client = new CloudflareClient({
            ...options,
            integrations: integrations.filter((integration) => integration.name === 'ConsoleLogs'),
            stackParser: () => [],
            transport: (transportOptions) => createTransport(transportOptions, async () => ({})),
            beforeSendLog: (log) => {
                sent.push(log.level);

                return null;
            }
        });

        // The SDK wraps the console once per process and passes every line on, so its wrapper stays for the next test that needs it.
        withScope((scope) => {
            scope.setClient(client);
            client.init();

            for (const level of ['debug', 'log', 'info', 'warn', 'error'] as const) {
                console[level]('A line of the maps telemetry test');
            }
        });

        expect(sent).toEqual(['warn', 'error']);
    });

    test('sends an error without the request, so no tile path or ticket leaves', () => {
        const options = telemetryOptions({ ...ENV, OBSERVATORY_DSN: 'https://key@ingest.test/9' })!;
        const event = options.beforeSend!(
            {
                type: undefined,
                message: 'unhandled',
                request: { url: 'https://maps.ruimte.app/v1/m/grant/14/8410/5385.pbf', headers: { authorization: 'Bearer ticket' } },
                user: { ip_address: '192.0.2.7' }
            },
            {}
        );

        expect(event).toEqual({ type: undefined, message: 'unhandled' });
    });
});
