import { allowsDesktopStartup } from './debug-startup';
import { electron } from './electron';

// Chromium starts its remote debugger during initialization. Run this before loading the shell.
const { app } = electron;
if (!allowsDesktopStartup(app.isPackaged, process.argv, (name) => app.commandLine.hasSwitch(name))) {
    console.error('Ruimte does not allow browser or Node debugging switches in packaged builds.');
    process.exit(1);
}
