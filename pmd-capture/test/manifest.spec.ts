import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

// Compiled to .test-dist/test/, so the package root is two levels up.
const ROOT = join(__dirname, '..', '..');

interface Manifest {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    devDependencies?: Record<string, string>;
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest;

function filesUnder(dir: string, extension: string): string[] {
    return readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter(entry => entry.isFile() && entry.name.endsWith(extension))
        .map(entry => join(entry.parentPath, entry.name));
}

// Audit LIB-38: the library only names Playwright's types, so a consumer that
// drives a browser brings its own Playwright and one that does not (the recipe
// entry point) installs none on this library's account.
void test('playwright is an optional peer and a devDependency, never a dependency', () => {
    assert.equal(manifest.dependencies?.['playwright'], undefined, 'dependencies.playwright');
    assert.equal(manifest.optionalDependencies?.['playwright'], undefined, 'optionalDependencies.playwright');
    const peer = manifest.peerDependencies?.['playwright'];
    assert.ok(peer, 'peerDependencies.playwright');
    assert.equal(manifest.peerDependenciesMeta?.['playwright']?.optional, true, 'peerDependenciesMeta.playwright.optional');
    // The range the library typechecks against is the range it asks consumers for.
    assert.equal(manifest.devDependencies?.['playwright'], peer, 'devDependencies.playwright');
});

void test('every Playwright import in the source is type-only', () => {
    const offenders: string[] = [];
    let typeOnly = 0;
    for (const file of filesUnder(join(ROOT, 'src'), '.ts')) {
        const source = readFileSync(file, 'utf8');
        for (const [statement] of source.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+['"]playwright(?:\/[^'"]*)?['"]/gm)) {
            if (/^\s*(?:import|export)\s+type\b/.test(statement)) typeOnly++;
            else offenders.push(`${relative(ROOT, file)}: ${statement.trim()}`);
        }
        for (const [call] of source.matchAll(/\b(?:require|import)\s*\(\s*['"]playwright(?:\/[^'"]*)?['"]\s*\)/g)) {
            offenders.push(`${relative(ROOT, file)}: ${call}`);
        }
    }
    assert.deepEqual(offenders, [], 'a value import makes playwright a runtime dependency again');
    // The scan is looking at the right files: boot, walk, actions and dungeon-turn name Page.
    assert.ok(typeOnly >= 4, `found ${typeOnly} type-only Playwright imports`);
});

void test('the compiled output never loads playwright', () => {
    const loads = filesUnder(join(ROOT, 'dist'), '.js').filter(file =>
        /\brequire\(\s*['"]playwright(?:\/[^'"]*)?['"]\s*\)|\bimport\(\s*['"]playwright/.test(readFileSync(file, 'utf8')),
    );
    assert.deepEqual(loads.map(file => relative(ROOT, file)), []);
});
