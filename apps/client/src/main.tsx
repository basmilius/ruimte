import { ChatHostProvider } from '@adecore/agents-react';
import { createRoot } from 'react-dom/client';
import { App } from '@/App';
import { CHAT_HOST } from '@/chat/host';
import { applyStoredExtensionTheme } from '@/extensions/themes';
import { initI18n } from '@/i18n';
import { announceArrival } from '@/splash/arrival';
import { LOCAL_ENDPOINT_ID, localEndpointLabel, useEndpoints } from '@/state/endpoints';
import { reportCaught } from '@/telemetry/report';
import { wireClient } from '@/wiring/client';
import '@/state/theme';
import '@/state/settings';
import '@fontsource-variable/fira-code';
import '@fontsource-variable/geist';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@/styles.css';

wireClient();

/* The words come first: a screen drawn before its language is in would swap under a person. */
await initI18n().catch((error: unknown) => {
    announceArrival();
    throw error;
});

/* The row of this machine was made before the words were in, and it is on screen before the machine answers. */
useEndpoints.getState().setLabel(LOCAL_ENDPOINT_ID, localEndpointLabel());

applyStoredExtensionTheme();

createRoot(document.getElementById('root')!, {
    onCaughtError: (error, info) => {
        reportCaught(error, info);
        // What failed drew its error instead, which may be all there is of the page a start waits for.
        announceArrival();
    }
}).render(
    <ChatHostProvider host={CHAT_HOST}>
        <App />
    </ChatHostProvider>
);
