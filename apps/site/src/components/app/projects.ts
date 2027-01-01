/** The invented projects of the scenes, each with the letter and color of its icon. */
export const PROJECTS = {
    web: { name: 'acme-web', letter: 'A', color: '#f54900' },
    api: { name: 'shop-api', letter: 'S', color: '#00a63e' },
    mobile: { name: 'mobile', letter: 'M', color: '#155dfc' }
} as const;

export type ProjectKey = keyof typeof PROJECTS;
