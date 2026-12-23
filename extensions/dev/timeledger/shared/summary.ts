/** The settings of the weekly summary, which `client/` draws and `server/` reads. */
export const SUMMARY_DEFAULTS = {
    summary: false,
    /** `1` for Monday to `7` for Sunday, as text since a select keeps text. */
    weekday: '5',
    /** `HH:MM` on the clock of the machine. */
    time: '17:00'
};
