import tseslint from 'typescript-eslint';
import baseConfig from '../../eslint.config.mjs';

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
    },
);
