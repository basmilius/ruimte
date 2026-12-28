import { Select } from '@adecore/ui';
import { SettingsRow, SettingsSection } from '@adecore/ui/settings';
import { useTranslation } from 'react-i18next';
import { addCustomSoundPack } from '@/attention/custom-sounds';
import { useSoundPackItems } from '@/attention/sound-pack-items';
import { SoundPackRows } from '@/attention/SoundPackRows';
import { useProjectSettingsSubject } from '@/project/project-settings-subject';
import { endpointKey } from '@/state/keys';
import { useSettings } from '@/state/settings';
import { soundPackName } from '@/state/sound-packs';
import { NO_SOUND_PACK, withProjectSounds } from '@/state/sounds';

const AS_IN_SETTINGS = '';
const NEW_PACK = 'new';

/*
 * The pack this project's notifications sound in, or no sound at all, so a person hears which project
 * calls. This client's own, kept in its settings and never in the project file.
 */
export function ProjectSoundsPane() {
    const { t } = useTranslation('shell');
    const { t: settingsWords } = useTranslation('settings');
    const { project, endpointId } = useProjectSettingsSubject();
    const key = endpointKey(endpointId, project.projectId);
    const projects = useSettings((s) => s.projectSounds);
    const pack = useSettings((s) => s.soundPack);
    const custom = useSettings((s) => s.customSoundPacks);
    const packs = useSoundPackItems();
    const update = useSettings((s) => s.update);
    const sounds = projects[key] ?? {};

    return (
        <SettingsSection>
            <SettingsRow
                searchId="sounds.pack"
                label={t('projectSettings.soundsPack')}
                description={t('projectSettings.soundsPackNote')}
                control={
                    <Select
                        label={t('projectSettings.soundsPack')}
                        size="sm"
                        value={sounds.pack ?? AS_IN_SETTINGS}
                        onValueChange={(value) => {
                            if (value === NEW_PACK) {
                                addCustomSoundPack(settingsWords('agents.sounds.newPackName'), key);
                            } else {
                                update({ projectSounds: withProjectSounds(projects, key, { pack: value === AS_IN_SETTINGS ? undefined : value }) });
                            }
                        }}
                        items={[
                            { value: AS_IN_SETTINGS, label: t('projectSettings.soundsAsInSettings', { pack: soundPackName(pack, custom, settingsWords) }) },
                            ...packs,
                            { value: NEW_PACK, label: settingsWords('agents.sounds.newPack') }
                        ]}
                    />
                }
            />
            {sounds.pack !== undefined && sounds.pack !== NO_SOUND_PACK && <SoundPackRows key={sounds.pack} pack={sounds.pack} />}
        </SettingsSection>
    );
}
