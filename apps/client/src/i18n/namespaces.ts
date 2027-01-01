/*
 * One file per surface, per language, so two people never write in the same file. The features of the
 * side panels (files, git, language) share `panels`.
 */
export const NAMESPACES = [
    'common',
    'settings',
    'panels',
    'usage',
    'models',
    'shell',
    'chat',
    'canvas',
    'plan',
    'voice',
    'project',
    'machines',
    'browser',
    'browser-runs',
    'drawing',
    'prompts',
    'processes',
    'agents',
    'conflicts',
    'computer',
    'onboarding',
    'state',
    'launches',
    'databases',
    'inline-edit',
    'output',
    'routines',
    'home'
] as const;
