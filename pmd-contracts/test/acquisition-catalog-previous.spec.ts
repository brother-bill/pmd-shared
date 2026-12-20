import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { it } from 'node:test';
import ts from 'typescript';

/**
 * The previous acquisition catalog (owner 2026-12-20, #7062) is ~250 KB that
 * only api-time reads. `package.json` lists `./src/*.ts` as side effects, so
 * a bundler keeps any module the root entry reaches whether or not anything
 * is used: one import from `index.ts`, `core.ts` or `acquisition.ts` (or
 * anything they import) would put it in pmd-online's boot JS. It is the
 * package's `./acquisition-catalog-previous` subpath instead.
 */
const SRC = resolve(__dirname, '../../src');
const PACKAGE = resolve(__dirname, '../../package.json');
const PREVIOUS = join(SRC, 'acquisition-catalog-previous.generated.ts');

/** Every src module `entry` reaches through an import, type-only imports included. */
function reachable(entry: string): Set<string> {
    const seen = new Set<string>();
    const visit = (file: string): void => {
        if (seen.has(file)) return;
        seen.add(file);
        const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
        for (const { fileName } of importedFiles) {
            if (!fileName.startsWith('.')) continue;
            const base = resolve(dirname(file), fileName);
            const target = [`${base}.ts`, join(base, 'index.ts')].find(existsSync);
            assert.ok(target, `${file} imports ${fileName}, which resolves to no module`);
            visit(target);
        }
    };
    visit(entry);
    return seen;
}

void it('is reached by no module of the package root', () => {
    const root = reachable(join(SRC, 'index.ts'));
    // The walk does reach the modules it should, so its silence means something.
    for (const name of ['core.ts', 'acquisition.ts', 'acquisition-catalog.generated.ts', 'http/index.ts']) {
        assert.ok(root.has(join(SRC, name)), name);
    }
    assert.equal(root.has(PREVIOUS), false, 'a root-entry module imports the previous acquisition catalog');
});

void it('imports nothing at run time, and is exported on its own subpath', () => {
    const imports = [...reachable(PREVIOUS)].filter(file => file !== PREVIOUS);
    assert.deepEqual(imports, [join(SRC, 'acquisition-catalog.generated.ts')]);
    assert.match(
        readFileSync(PREVIOUS, 'utf8'),
        /^import type \{ AcquisitionCatalog \} from '\.\/acquisition-catalog\.generated';$/m,
    );
    const { exports } = JSON.parse(readFileSync(PACKAGE, 'utf8')) as {
        exports: Record<string, { types: string; default: string }>;
    };
    assert.deepEqual(exports['./acquisition-catalog-previous'], {
        types: './dist/acquisition-catalog-previous.generated.d.ts',
        default: './dist/acquisition-catalog-previous.generated.js',
    });
});
