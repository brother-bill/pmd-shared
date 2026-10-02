import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

void test('compiled entry points resolve without loading Playwright or a test runner', () => {
    // Separate ordinary Node process: no TS loader and no Playwright fixtures.
    const result = execFileSync(
        process.execPath,
        [
            '-e',
            `
        const assert = require('node:assert/strict');
        const Module = require('node:module');
        const original = Module._load;
        Module._load = function (id, ...args) {
            if (/playwright/.test(id)) throw new Error('unexpected Playwright load: ' + id);
            return original.call(this, id, ...args);
        };
        const recipe = require('@singularity/pmd-capture');
        assert.equal(typeof recipe.parseCaptureRecipe, 'function');
        assert.equal(recipe.walkTo, undefined);
        assert.ok(!Object.keys(require.cache).some(path => /dist[/\\\\]automation/.test(path)));
        const automation = require('@singularity/pmd-capture/automation');
        for (const name of ['openApp', 'bootToHub', 'enterDungeon', 'walkTo', 'walkRoute', 'takeTurn', 'runShotActions']) {
            assert.equal(typeof automation[name], 'function', name);
        }
        assert.ok(require.resolve('@singularity/pmd-capture').endsWith('/dist/index.js'));
        assert.ok(require.resolve('@singularity/pmd-capture/automation').endsWith('/dist/automation/index.js'));
        process.stdout.write('resolved');
    `,
        ],
        { cwd: process.cwd(), encoding: 'utf8' },
    );
    assert.equal(result, 'resolved');
});
