/** The keys and defaults of the project settings, which `client/` draws and `server/` falls back on. */
export const COMMAND_KEY = 'command';
export const NAME_FLAG_KEY = 'nameFlag';
export const DEFAULT_COMMAND = 'bun test {files} {name} --reporter=junit --reporter-outfile={report}';
export const DEFAULT_NAME_FLAG = '--test-name-pattern';
