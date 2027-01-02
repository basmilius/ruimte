export const TEST_FILE_GLOBS = ['**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/*_spec.*'];

export function isTestFile(path: string): boolean {
    return /[._](test|spec)\.[^/.]+$/.test(path);
}
