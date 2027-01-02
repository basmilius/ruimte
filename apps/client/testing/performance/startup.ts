import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { measureDialogs, serveBuiltClient } from './bench';

const runs = Number(process.env.BENCH_RUNS ?? 9);
const language = process.env.BENCH_LANGUAGE ?? 'en';
const latency = Number(process.env.BENCH_LATENCY ?? 0);
const screens = process.env.BENCH_SCREENS === '1';
const cpuRate = Number(process.env.BENCH_CPU_RATE ?? 1);
if (!Number.isFinite(cpuRate) || cpuRate < 1) {
    throw new Error('BENCH_CPU_RATE must be at least 1');
}
const profile = await mkdtemp(join(tmpdir(), 'ruimte-startup-bench-'));
const samples: unknown[] = [];
const server = serveBuiltClient(
    `Object.defineProperty(navigator,'languages',{value:[${JSON.stringify(language)}]});
                    ${screens ? "Object.defineProperty(navigator,'connection',{value:{saveData:true}});" : ''}
                    window.benchReady=new Promise((resolve,reject)=>{
                        const timeout=setTimeout(()=>reject(new Error('Start screen did not appear')),10000);
                        new MutationObserver((_,observer)=>{
                        if(document.querySelector('#root button')){
                            clearTimeout(timeout);
                            observer.disconnect();
                            const resources=performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.js')).map(r=>({name:r.name,bytes:r.decodedBodySize}));
                            requestAnimationFrame(()=>resolve({ready:performance.now(),resources,language:document.documentElement.lang,errors:window.benchErrors}));
                        }
                    }).observe(document.documentElement,{childList:true,subtree:true});});`,
    () => latency
);
try {
    for (let i = 0; i < runs; i++) {
        const view = new Bun.WebView({ backend: { type: 'chrome', url: false }, headless: true, dataStore: { directory: join(profile, String(i)) } });
        try {
            // Every sample starts without the client state retained by Chrome's shared profile.
            await view.navigate('about:blank');
            await view.cdp('Storage.clearDataForOrigin', { origin: `http://127.0.0.1:${server.port}`, storageTypes: 'all' });
            if (cpuRate !== 1) {
                await view.navigate('about:blank');
                await view.cdp('Emulation.setCPUThrottlingRate', { rate: cpuRate });
            }
            await view.navigate(`http://127.0.0.1:${server.port}`);
            await view.resize(1200, 800);
            const sample = await view.evaluate<{ ready: number; resources: { name: string; bytes: number }[]; language: string; errors: string[] }>(
                'window.benchReady'
            );
            if (sample.errors.length > 0) {
                throw new Error(sample.errors.join('\n'));
            }
            if (sample.language !== language) {
                throw new Error(`Expected ${language}, got ${sample.language}`);
            }
            const dialogs = screens ? await measureDialogs(view) : {};
            samples.push({
                readyMs: sample.ready,
                jsRequests: sample.resources.length,
                jsBytes: sample.resources.reduce((sum, resource) => sum + resource.bytes, 0),
                ...(screens ? { dialogs } : {})
            });
        } finally {
            view.close();
        }
    }
    console.log(JSON.stringify({ benchmark: 'cold-start-screen', runs, language, latency, cpuRate, samples }, null, 2));
} finally {
    await server.stop(true);
    await rm(profile, { recursive: true, force: true });
}
