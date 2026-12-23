import { defineCanvasOverlay, defineExtensionSettings, defineWidget, storage, type Text } from '@ruimte/extension/client';
import { PET_SETTINGS_KEY, usePetSettings } from './pet-settings';
import { petSpritesChanged, PET_SPRITES_KEY } from './sprites-key';

function row(id: string): { id: string; label: Text; description: Text } {
    return { id: `pets.${id}`, label: { t: `pets.${id}.label` }, description: { t: `pets.${id}.description` } };
}

defineExtensionSettings({
    component: () => import('./settings/PetsPane'),
    section: {
        group: 'workspace',
        after: 'extensions',
        icon: 'paw-print',
        label: { t: 'section.label' },
        description: { t: 'section.description' },
        search: ['enabled', 'place', 'inViews', 'subagents', 'visitor', 'beam', 'sprite', 'custom', 'agents'].map(row)
    }
});
defineCanvasOverlay({ id: 'pets', space: 'canvas', component: () => import('./canvas/CanvasPets').then((module) => ({ default: module.CanvasPets })) });
defineCanvasOverlay({
    id: 'pets-on-nodes',
    space: 'node',
    component: () => import('./canvas/CanvasPets').then((module) => ({ default: module.CanvasNodePet }))
});
defineCanvasOverlay({ id: 'pets-roaming', component: () => import('./canvas/CanvasPets').then((module) => ({ default: module.CanvasRoamingPets })) });
defineWidget({ id: 'pets-view', slots: { viewAccessory: true }, component: () => import('./ViewPetWidget') });
// Another window that changes the settings or the figures a person added, which this one follows.
storage.computer.watch(PET_SETTINGS_KEY, () => void usePetSettings.getState().reload());
storage.computer.watch(PET_SPRITES_KEY, petSpritesChanged);
