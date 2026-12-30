import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build, defaultClientConditions, type Plugin } from 'vite';

const DEV_PATH = '/__splash.js';

/*
 * The splash screen (`src/splash/main.ts`), one classic script at the top of the body: it draws before the
 * page paints for the first time and does not wait for the app's own chunks. The page's policy refuses an
 * inline script, so it is a file of its own.
 */
export function splashPage(): Plugin {
    const bundle = async (): Promise<string> => {
        const result = await build({
            configFile: false,
            root: fileURLToPath(new URL('.', import.meta.url)),
            publicDir: false,
            logLevel: 'warn',
            resolve: { conditions: ['source', ...defaultClientConditions], alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
            build: {
                write: false,
                rolldownOptions: { input: fileURLToPath(new URL('./src/splash/main.ts', import.meta.url)), output: { format: 'iife' } }
            }
        });
        const output = Array.isArray(result) ? result[0] : result;

        if (!output || !('output' in output)) {
            throw new Error('The splash screen did not build');
        }

        return output.output[0].code;
    };

    let serves = false;
    let built: Promise<{ fileName: string; source: string }> | null = null;

    const file = (): Promise<{ fileName: string; source: string }> =>
        (built ??= bundle().then((source) => ({
            fileName: `assets/splash-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js`,
            source
        })));

    return {
        name: 'ruimte-splash-page',
        configureServer: (server) => {
            serves = true;
            server.middlewares.use(DEV_PATH, (_request, response, next) => {
                bundle().then((code) => {
                    response.setHeader('content-type', 'text/javascript');
                    response.setHeader('cache-control', 'no-cache');
                    response.end(code);
                }, next);
            });
        },
        transformIndexHtml: async () => [{ tag: 'script', attrs: { src: serves ? DEV_PATH : `/${(await file()).fileName}` }, injectTo: 'body-prepend' }],
        async generateBundle() {
            this.emitFile({ type: 'asset', ...(await file()) });
        }
    };
}
