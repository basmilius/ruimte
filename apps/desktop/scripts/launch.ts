import { createRequire } from 'node:module';
import { join } from 'node:path';
import { launchElectron, prepareMacDevelopmentApp } from '@adecore/dev/electron';
import { MACHINE_HEALTH_PATH } from '@ruimte/contracts';
import { DEV_PORT } from '@ruimte/service/runtime';
import { LAUNCHER_PIPE_VARIABLE } from '../src/launcher-pipe';

const MICROPHONE_REASON = 'Ruimte uses the microphone only while you test it or run a GPT-Live conversation.';

const executable = prepareMacDevelopmentApp({
    electron: createRequire(import.meta.url)('electron') as string,
    outputDirectory: join(import.meta.dirname, '../dist'),
    name: 'Ruimte Dev',
    bundleId: 'app.ruimte.desktop.dev',
    plist: {
        NSMicrophoneUsageDescription: MICROPHONE_REASON,
        NSAudioCaptureUsageDescription: MICROPHONE_REASON
    }
});

// The built-client run waits out native daemon preparation before opening a window that needs it.
const daemon = process.env.RUIMTE_DEV_WAIT_FOR_DAEMON === '1' ? `http://127.0.0.1:${process.env.RUIMTE_PORT ?? DEV_PORT}${MACHINE_HEALTH_PATH}` : undefined;

await launchElectron({ executable, waitFor: [process.env.RUIMTE_DEV_URL, daemon], quitPipe: LAUNCHER_PIPE_VARIABLE });
