import tseslint from 'typescript-eslint';
import baseConfig from '../eslint.config.mjs';

export default tseslint.config(
    ...baseConfig,
    { ignores: ['.test-dist/**'] },
    {
        files: ['**/*.ts'],
        languageOptions: {
            parserOptions: {
                projectService: false,
                project: ['./tsconfig.json', './tsconfig.spec.json'],
                tsconfigRootDir: import.meta.dirname,
            },
        },
        rules: {
            // zod 4 marks its zod 3 spellings deprecated (`z.string().uuid()`,
            // `.passthrough()`, ...): keep them out of the wire contracts. The
            // rule cannot be narrowed to one package, so it sees everything;
            // the allow-list is this library's own deprecated exports, kept
            // (and re-exported from index.ts) while api-time and pmd-online
            // still import them.
            '@typescript-eslint/no-deprecated': [
                'error',
                {
                    allow: [
                        { from: 'file', name: ['raidWeekKey', 'raidForWeek'], path: 'src/raid-gen.ts' },
                        { from: 'file', name: ['SEEDED_RUN_FLOORS', 'SEEDED_SEGMENT_COUNT'], path: 'src/seeded-gen.ts' },
                    ],
                },
            ],
        },
    },
);
