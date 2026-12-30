import { CHAT_PREFERENCES_KEY, CHAT_STASH_KEY, reloadChatPreferences, reloadStash } from '@adecore/agents-react/chat';
import { reloadUsagePreferences, USAGE_PREFERENCES_KEY } from '@adecore/agents-react/state';
import { BUILT_INS_DISABLED_KEY, followDisabledBuiltIns } from '@/extensions/built-ins';
import { applyStoredExtensionTheme, EXTENSION_THEME_STORAGE_KEY } from '@/extensions/themes';
import { followLanguageAndRegion } from '@/i18n/index';
import { ENDPOINTS_STORAGE_KEY, useEndpoints } from '@/state/endpoints';
import { FORGOTTEN_MACHINES_STORAGE_KEY, reloadForgottenMachines } from '@/state/forgotten-machines';
import { HOME_CHATS_STORAGE_KEY, HOME_FOLDS_STORAGE_KEY, HOME_MACHINE_STORAGE_KEY, reloadHome } from '@/state/home';
import { LAST_SEEN_STORAGE_KEY, reloadLastSeen } from '@/state/last-seen';
import { followOtherWindows, type StorageTarget } from '@/state/other-windows';
import { reloadRoutineFailures, ROUTINE_FAILURES_KEY } from '@/state/routine-failures';
import { SETTINGS_STORAGE_KEY, useSettings } from '@/state/settings';
import { useTheme } from '@/state/theme';
import { THEME_STORAGE_KEY } from '@/state/theme-key';
import { reloadViewPins, VIEW_PINS_STORAGE_KEY } from '@/state/view-pins';
import { reloadOverrides, SHORTCUT_OVERRIDES_KEY } from '@/surface/shortcut-overrides';

/* A language or a region picked in another window redraws this one too; reading the setting alone would not. */
function reloadSettings(): void {
    const before = useSettings.getState();
    useSettings.getState().reload();
    const after = useSettings.getState();

    if (before.language !== after.language || before.formatRegion !== after.formatRegion) {
        void followLanguageAndRegion();
    }
}

/*
 * The keys a person means for the whole app: the machines this client knows (with the keys it
 * pinned for them), the ones they forgot and when each last had a link, the settings, the theme, the keys they rebound, the defaults a new agent starts with, the prompts they stashed, how the usage
 * page reads, which built-ins are off, which failed routines they looked at, which views they pinned, and the machine, the folds and the chats of Home (whose device id is read from the storage each time). What a window keeps for itself (the open view, the camera,
 * the panels) stays out of it.
 */
export function startSharedStorage(target?: StorageTarget | null): () => void {
    const stops = [
        followOtherWindows(ENDPOINTS_STORAGE_KEY, () => useEndpoints.getState().reload(), target),
        followOtherWindows(FORGOTTEN_MACHINES_STORAGE_KEY, reloadForgottenMachines, target),
        followOtherWindows(SETTINGS_STORAGE_KEY, reloadSettings, target),
        followOtherWindows(THEME_STORAGE_KEY, () => useTheme.getState().reload(), target),
        followOtherWindows(SHORTCUT_OVERRIDES_KEY, reloadOverrides, target),
        followOtherWindows(EXTENSION_THEME_STORAGE_KEY, applyStoredExtensionTheme, target),
        followOtherWindows(BUILT_INS_DISABLED_KEY, followDisabledBuiltIns, target),
        followOtherWindows(CHAT_PREFERENCES_KEY, reloadChatPreferences, target),
        followOtherWindows(CHAT_STASH_KEY, reloadStash, target),
        followOtherWindows(USAGE_PREFERENCES_KEY, reloadUsagePreferences, target),
        followOtherWindows(ROUTINE_FAILURES_KEY, reloadRoutineFailures, target),
        followOtherWindows(LAST_SEEN_STORAGE_KEY, reloadLastSeen, target),
        followOtherWindows(VIEW_PINS_STORAGE_KEY, reloadViewPins, target),
        followOtherWindows(HOME_MACHINE_STORAGE_KEY, reloadHome, target),
        followOtherWindows(HOME_FOLDS_STORAGE_KEY, reloadHome, target),
        followOtherWindows(HOME_CHATS_STORAGE_KEY, reloadHome, target)
    ];
    return () => stops.forEach((stop) => stop());
}
