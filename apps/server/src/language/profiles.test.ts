import { describe, expect, it } from 'bun:test';
import { join, normalize } from 'node:path';
import {
    activates,
    additionKindsForLanguage,
    alongsideKindsForPath,
    componentServes,
    documentLanguageId,
    initializationOptionsOf,
    KIND_PROFILES,
    kindForLanguage,
    resolveNativeTypescript,
    resolveTypescriptLib,
    usesVue,
    type Activation,
    type ProjectFacts
} from './profiles.ts';
import { LANGUAGE_KIND_PACKAGES, LANGUAGE_PACKAGE_VERSIONS, pinnedVersionsOf, versionOf } from './versions.ts';

const context = {
    installDirectory: '/home/.ruimte/language-servers/vue',
    typescriptLib: '/work/app/node_modules/typescript/lib',
    typescriptExecutable: '/work/app/node_modules/@typescript/native/lib/tsc'
};
const nativeEntry = `@typescript/typescript-${process.platform}-${process.arch}/lib/${process.platform === 'win32' ? 'tsc.exe' : 'tsc'}`;

function factsOf({ files = [], found, packageJson = null }: { files?: string[]; found?: string[]; packageJson?: string | null }): ProjectFacts {
    return {
        folder: '/work',
        packageJson,
        exists: async (path) => files.map((file) => normalize(file)).includes(path),
        ...(found === undefined ? {} : { find: async () => found })
    };
}

describe('server profiles', () => {
    it('routes a language to the kind that serves it', () => {
        expect(kindForLanguage('tsx')).toBe('typescript');
        expect(kindForLanguage('rust')).toBeNull();
        expect(kindForLanguage('plaintext', 'views/page.phtml')).toBe('php-native');
        expect(kindForLanguage('plaintext', 'notes/readme.txt')).toBeNull();
        expect(kindForLanguage('plaintext', 'templates/base.html.twig')).toBe('php-native');
        expect(kindForLanguage('plaintext', 'service/go.mod')).toBe('go');
        expect(kindForLanguage('plaintext', 'build.zig.zon')).toBe('zig');
    });

    it('keeps ESLint and Tailwind out of the kind of a language, and offers them beside it', () => {
        expect(kindForLanguage('typescript')).toBe('typescript');
        expect(additionKindsForLanguage('typescript')).toEqual(['eslint', 'tailwind']);
        expect(additionKindsForLanguage('vue')).toEqual(['eslint', 'tailwind']);
        expect(additionKindsForLanguage('scss')).toEqual(['tailwind']);
        expect(additionKindsForLanguage('python')).toEqual([]);
    });

    it('serves the configuration of a Symfony project with the PHP server beside the YAML one', async () => {
        expect(kindForLanguage('yaml', 'config/services.yaml')).toBe('yaml');
        for (const path of ['config/services.yaml', 'config/packages/doctrine.yml', 'translations/messages.en.yaml', 'translations/admin/validators.nl.yml']) {
            expect(alongsideKindsForPath(path).map(([kind]) => kind)).toEqual(['php-native']);
            expect(componentServes(KIND_PROFILES['php-native'].components[0]!, 'yaml', path)).toBe(true);
        }
        for (const path of ['src/config/services.yaml', '.github/workflows/ci.yml', 'config/routes.php', 'docker-compose.yml']) {
            expect(alongsideKindsForPath(path)).toEqual([]);
        }
        const [[, needs]] = alongsideKindsForPath('config/services.yaml') as [[string, { activation: Activation }]];
        expect(await activates(needs, factsOf({ files: ['/work/composer.json'] }))).toBe(true);
        expect(await activates(needs, factsOf({}))).toBe(false);
    });

    it('activates an addition by a config file, a dependency or a package.json field', async () => {
        expect(await activates(KIND_PROFILES.eslint, factsOf({ files: ['/work/eslint.config.mjs'] }))).toBe(true);
        expect(await activates(KIND_PROFILES.eslint, factsOf({ packageJson: JSON.stringify({ eslintConfig: {} }) }))).toBe(true);
        expect(await activates(KIND_PROFILES.eslint, factsOf({ packageJson: JSON.stringify({ devDependencies: { eslint: '^9' } }) }))).toBe(false);
        expect(await activates(KIND_PROFILES.tailwind, factsOf({ packageJson: JSON.stringify({ devDependencies: { '@tailwindcss/vite': '^4' } }) }))).toBe(
            true
        );
        expect(await activates(KIND_PROFILES.tailwind, factsOf({ packageJson: 'not json' }))).toBe(false);
        expect(await activates(KIND_PROFILES.typescript, factsOf({ files: ['/work/eslint.config.js'] }))).toBe(false);
    });

    it('runs rust-analyzer beside nothing, in a project with a crate at its root or a few folders down, told every topmost crate', async () => {
        expect(additionKindsForLanguage('rust')).toEqual(['rust']);
        expect(await activates(KIND_PROFILES.rust, factsOf({ files: ['/work/Cargo.toml'], found: [] }))).toBe(true);
        expect(await activates(KIND_PROFILES.rust, factsOf({ found: ['/work/apps/bridge/Cargo.toml'] }))).toBe(true);
        expect(await activates(KIND_PROFILES.rust, factsOf({ found: [] }))).toBe(false);
        expect(await activates(KIND_PROFILES.rust, factsOf({}))).toBe(false);
        const [component] = KIND_PROFILES.rust.components;
        const launch = { ...context, native: { executable: '/home/.cargo/bin/rust-analyzer' } };
        expect(component!.initializationOptions(launch)).toEqual({});
        const manifests = ['/work/apps/bridge/Cargo.toml', '/work/apps/speech/Cargo.toml'];
        expect(component!.initializationOptions({ ...launch, cargoManifests: manifests })).toEqual({ linkedProjects: manifests });
    });

    it('marks the kinds that run project code, and which of them build it without a way to turn that off', () => {
        expect([KIND_PROFILES.go, KIND_PROFILES.zig, KIND_PROFILES.lua, KIND_PROFILES.swift].map((profile) => profile.runsProjectCode)).toEqual([
            true,
            true,
            true,
            true
        ]);
        expect(KIND_PROFILES.toml.runsProjectCode).toBeUndefined();
        expect([KIND_PROFILES.zig.runsBuildCode, KIND_PROFILES.swift.runsBuildCode, KIND_PROFILES.lua.runsBuildCode]).toEqual([{}, {}, undefined]);
    });

    it('keeps each server from downloading, generating or reporting anything on its own', () => {
        const go = KIND_PROFILES.go.components[0]!;
        const lua = KIND_PROFILES.lua.components[0]!;
        const storage = join(context.installDirectory, 'storage');

        expect(go.initializationOptions({ ...context, native: { executable: '/home/go/bin/gopls' } })).toEqual({
            codelenses: { generate: false, regenerate_cgo: false }
        });
        expect(go.env).toMatchObject({ GOTOOLCHAIN: 'local' });
        expect(lua.args(context)).toEqual([`--logpath=${join(storage, 'log')}`, `--metapath=${join(storage, 'meta')}`]);
        expect(lua.configuration).toEqual({ Lua: { telemetry: { enable: false }, workspace: { checkThirdParty: false } } });
        expect(KIND_PROFILES.toml.components[0]!.configuration).toEqual({ evenBetterToml: { schema: { enabled: false, links: false } } });
        expect(KIND_PROFILES.yaml.components[0]!.configuration).toMatchObject({ yaml: { schemaStore: { enable: false } } });
        expect(KIND_PROFILES.vue.components[0]!.initializationOptions(context)).toMatchObject({ disableAutomaticTypingAcquisition: true });
    });

    it('has wgsl-analyzer check only the syntax, since shaders of one program often span files', () => {
        expect(kindForLanguage('wgsl')).toBe('wgsl');
        expect(KIND_PROFILES.wgsl.components[0]!.initializationOptions(context)).toEqual({
            diagnostics: { semanticErrors: false, external: { naga: { parsing: false, validation: { errors: false } } } },
            inlayHints: { typeHints: false }
        });
    });

    it('turns the building of code off in the initialization options only for a project held back', () => {
        const rust = KIND_PROFILES.rust;
        const [component] = rust.components;
        const launch = { ...context, native: { executable: '/home/.cargo/bin/rust-analyzer' }, cargoManifests: ['/work/Cargo.toml'] };
        const off = { cargo: { buildScripts: { enable: false } }, procMacro: { enable: false }, checkOnSave: false };

        expect(initializationOptionsOf(rust, component!, launch)).toEqual({ linkedProjects: ['/work/Cargo.toml'] });
        expect(initializationOptionsOf(rust, component!, { ...launch, buildHeld: false })).toEqual({ linkedProjects: ['/work/Cargo.toml'] });
        expect(initializationOptionsOf(rust, component!, { ...launch, buildHeld: true })).toEqual({ linkedProjects: ['/work/Cargo.toml'], ...off });
    });

    it('marks every kind that builds code as one that runs project code, and lists what it turns off or that it cannot', () => {
        const building = Object.values(KIND_PROFILES).filter((profile) => profile.runsBuildCode !== undefined);

        expect(building.map((profile) => profile.kind)).toContain('rust');
        for (const profile of building) {
            expect(profile.runsProjectCode).toBe(true);
            expect(profile.runsBuildCode?.off === undefined || Object.keys(profile.runsBuildCode.off).length > 0).toBe(true);
        }
    });

    it('opens a JSON file that allows comments as JSONC and any other as JSON', () => {
        expect(documentLanguageId('json', 'tsconfig.json')).toBe('jsonc');
        expect(documentLanguageId('json', '.vscode/settings.json')).toBe('jsonc');
        expect(documentLanguageId('json', 'package.json')).toBe('json');
        expect(documentLanguageId('plaintext', 'service/go.mod')).toBe('go.mod');
    });

    it('pairs Vue with a TypeScript server on the SDK it is given that loads the plugin, started first', () => {
        const [typescript, vue] = KIND_PROFILES.vue.components;
        expect(typescript.name).toBe('typescript');
        expect(vue.name).toBe('vue');
        expect(typescript.initializationOptions(context)).toMatchObject({
            tsserver: { path: normalize('/work/app/node_modules/typescript/lib/tsserver.js') },
            plugins: [{ name: '@vue/typescript-plugin', location: normalize('/home/.ruimte/language-servers/vue/node_modules'), languages: ['vue'] }]
        });
        expect(vue.args(context)).toEqual(['--stdio', '--tsdk=/work/app/node_modules/typescript/lib']);
    });

    it('reads Vue off a package.json, in any kind of dependency, and nothing off one that does not name it', () => {
        expect(usesVue(JSON.stringify({ dependencies: { vue: '^3.5.0' } }))).toBe(true);
        expect(usesVue(JSON.stringify({ devDependencies: { '@vitejs/plugin-vue': '^5' } }))).toBe(true);
        expect(usesVue(JSON.stringify({ dependencies: { nuxt: '^3' } }))).toBe(true);
        expect(usesVue(JSON.stringify({ dependencies: { react: '^19', 'vuex-like': '1' } }))).toBe(false);
        expect(usesVue('not json')).toBe(false);
        expect(usesVue(null)).toBe(false);
    });

    it('runs the PHP server of Ruimte as the program it was installed as, and keeps it from downloading the stubs itself', () => {
        const [php] = KIND_PROFILES['php-native'].components;
        const native = { executable: '/repo/target/release/php-language-server', stubsCommit: 'abc' };
        expect(php.program?.({ ...context, native })).toBe(native.executable);
        expect(php.initializationOptions({ ...context, native })).toEqual({
            storagePath: normalize('/home/.ruimte/language-servers/vue/storage'),
            stubsPath: normalize('/home/.ruimte/language-servers/vue/storage/stubs/abc')
        });
    });

    it("serves SQL files with the SQL server, which reads the project's SQL and answers a file set to none on its own", () => {
        expect(kindForLanguage('mariadb')).toBe('sql-native');
        const [sql] = KIND_PROFILES['sql-native'].components;
        const project = { sql: { dialect: 'mysql', schema: '/snap.json' }, unbound: ['/work/loose.sql'] };
        expect(sql.initializationOptions({ ...context, sql: project })).toEqual({ sqlLanguageServer: project.sql });
        expect(sql.settings?.({ ...context, sql: project }, '/work/a.sql')).toEqual({ sqlLanguageServer: project.sql });
        expect(sql.settings?.({ ...context, sql: project }, '/work/loose.sql')).toEqual({ sqlLanguageServer: { dialect: 'generic' } });
        const [php] = KIND_PROFILES['php-native'].components;
        expect(php.settings?.({ ...context, sql: project })).toEqual({ phpLanguageServer: { sql: project.sql } });
        expect(php.settings?.(context)).toEqual({});
    });

    it('prefers the TypeScript of the project and falls back to the pinned one', async () => {
        const has = new Set([normalize('/work/app/node_modules/typescript/lib/tsserver.js')]);
        const exists = async (path: string) => has.has(path);
        expect(await resolveTypescriptLib('/work/app', '/install/typescript', exists)).toBe(normalize('/work/app/node_modules/typescript/lib'));
        expect(await resolveTypescriptLib('/work/other', '/install/typescript', exists)).toBe(normalize('/install/typescript/node_modules/typescript/lib'));
    });
});

describe('the native TypeScript server of a project', () => {
    /* A project folder whose files are the keys, with `typescript` linked to a real folder where pnpm keeps it. */
    function files(texts: Record<string, string>, links: Record<string, string> = {}) {
        return {
            exists: async (path: string) => Object.keys(texts).some((key) => normalize(key) === path),
            readText: async (path: string) => Object.entries(texts).find(([key]) => normalize(key) === path)?.[1] ?? null,
            realPath: async (path: string) => normalize(Object.entries(links).find(([key]) => normalize(key) === path)?.[1] ?? path)
        };
    }

    const pinned = normalize(`/install/typescript/node_modules/${nativeEntry}`);
    const manifest = (version: string) => JSON.stringify({ name: 'typescript', version });

    it('runs the program of the TypeScript 7 in the project, found beside the package', async () => {
        const program = normalize(`/work/app/node_modules/${nativeEntry}`);
        const lookup = files({ '/work/app/node_modules/typescript/package.json': manifest('7.1.0'), [program]: '' });
        expect(await resolveNativeTypescript('/work/app', '/install/typescript', lookup)).toBe(program);
    });

    it('finds the platform package beside the real folder of a linked typescript', async () => {
        const program = normalize(`/work/.pnpm/typescript@7.0.2/node_modules/${nativeEntry}`);
        const lookup = files(
            { '/work/app/node_modules/typescript/package.json': manifest('7.0.2'), [program]: '' },
            { '/work/app/node_modules/typescript': '/work/.pnpm/typescript@7.0.2/node_modules/typescript' }
        );
        expect(await resolveNativeTypescript('/work/app', '/install/typescript', lookup)).toBe(program);
    });

    it('looks upward from the folder, as a monorepo hoists its packages', async () => {
        const program = normalize(`/work/node_modules/${nativeEntry}`);
        const lookup = files({ '/work/node_modules/typescript/package.json': manifest('7.0.2'), [program]: '' });
        expect(await resolveNativeTypescript('/work/packages/app', '/install/typescript', lookup)).toBe(program);
    });

    it('takes the pinned one for an older TypeScript, for none at all and for a 7 without a program for this platform', async () => {
        expect(
            await resolveNativeTypescript('/work/app', '/install/typescript', files({ '/work/app/node_modules/typescript/package.json': manifest('6.0.3') }))
        ).toBe(pinned);
        expect(await resolveNativeTypescript('/work/app', '/install/typescript', files({}))).toBe(pinned);
        expect(
            await resolveNativeTypescript('/work/app', '/install/typescript', files({ '/work/app/node_modules/typescript/package.json': manifest('7.0.2') }))
        ).toBe(pinned);
        expect(await resolveNativeTypescript('/work/app', '/install/typescript', files({ '/work/app/node_modules/typescript/package.json': 'not json' }))).toBe(
            pinned
        );
    });
});

describe('pinned versions', () => {
    it('pins every package a kind installs, exactly', () => {
        for (const packages of Object.values(LANGUAGE_KIND_PACKAGES)) {
            for (const name of packages) {
                expect(LANGUAGE_PACKAGE_VERSIONS[name]).toMatch(/^\d+\.\d+\.\d+$/);
            }
        }
        const vue = pinnedVersionsOf('vue');
        const typescript = pinnedVersionsOf('typescript');
        expect(vue.typescript).toStartWith('6.');
        expect(typescript.typescript).toStartWith('7.');
        expect(typescript['typescript-6']).toStartWith('npm:typescript@6.');
        expect(versionOf('typescript')).toBe(typescript.typescript);
        expect(versionOf('vue')).toBe(vue['@vue/language-server']);
    });
});
