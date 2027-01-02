const LANGUAGES: Record<string, string> = {
    astro: 'astro',
    c: 'c',
    cc: 'cpp',
    cjs: 'javascript',
    comp: 'glsl',
    cpp: 'cpp',
    cs: 'csharp',
    css: 'css',
    dart: 'dart',
    diff: 'diff',
    dockerfile: 'docker',
    ex: 'elixir',
    exs: 'elixir',
    fish: 'fish',
    frag: 'glsl',
    fsh: 'glsl',
    fx: 'hlsl',
    geom: 'glsl',
    glsl: 'glsl',
    go: 'go',
    graphql: 'graphql',
    h: 'c',
    hlsl: 'hlsl',
    hpp: 'cpp',
    htm: 'html',
    html: 'html',
    ini: 'ini',
    java: 'java',
    js: 'javascript',
    json: 'json',
    json5: 'json5',
    jsonc: 'jsonc',
    jsx: 'jsx',
    kt: 'kotlin',
    less: 'less',
    lua: 'lua',
    markdown: 'markdown',
    md: 'markdown',
    mdx: 'mdx',
    // Shiki has no Metal grammar; Metal is a dialect of C++.
    metal: 'cpp',
    mjs: 'javascript',
    mts: 'typescript',
    patch: 'diff',
    php: 'php',
    phtml: 'php',
    pl: 'perl',
    prisma: 'prisma',
    ps1: 'powershell',
    py: 'python',
    r: 'r',
    rb: 'ruby',
    rs: 'rust',
    scala: 'scala',
    scss: 'scss',
    sh: 'shellscript',
    sql: 'sql',
    svelte: 'svelte',
    swift: 'swift',
    tesc: 'glsl',
    tese: 'glsl',
    toml: 'toml',
    ts: 'typescript',
    tsx: 'tsx',
    twig: 'twig',
    vert: 'glsl',
    vsh: 'glsl',
    vue: 'vue',
    // Shiki has no WESL grammar; WESL is WGSL with imports and conditions.
    wesl: 'wgsl',
    wgsl: 'wgsl',
    xml: 'xml',
    yaml: 'yaml',
    yml: 'yaml',
    zig: 'zig',
    zsh: 'shellscript'
};

// Files a person knows by name alone; there is no extension to go on.
const BY_NAME: Record<string, string> = {
    '.env': 'dotenv',
    '.gitignore': 'ignore',
    '.gitattributes': 'ignore',
    dockerfile: 'docker',
    makefile: 'make'
};

export function languageOf(name: string): string | undefined {
    const lower = name.toLowerCase();
    const dot = lower.lastIndexOf('.');
    const known = LANGUAGES[dot > 0 ? lower.slice(dot + 1) : ''] ?? BY_NAME[lower];

    // `.env.local` and `.env.example` end on a suffix that says which environment, not what the file holds.
    if (known === undefined && lower.startsWith('.env.')) {
        return 'dotenv';
    }

    return known;
}
