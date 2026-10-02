import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import * as source from './recipe';

// Exercise both source and the package entry mediabot actually consumes.
const runtime = createRequire(`${process.cwd()}/package.json`)('./dist') as typeof source;
for (const [name, api] of Object.entries({ source, runtime })) {
    const recipe = (shot: Record<string, unknown> = {}) => ({
        name: 'clean take', baseUrl: 'http://localhost:4201',
        viewport: { width: 1280, height: 720 },
        shots: [{ id: 'landing', setup: { hub: true, seed: 42 },
            capture: { kind: 'video', seconds: 1 }, ...shot }],
    });
    void test(`${name}: preparation is optional and separate from the take budget`, () => {
        assert.equal(api.parseCaptureRecipe(recipe()).shots[0].prepare, undefined);
        const shot = api.parseCaptureRecipe(recipe({
            prepare: [{ wait: { seconds: 5 } }, { press: { key: 'Enter' } }],
            actions: [{ wait: { seconds: 1 } }],
        })).shots[0];
        assert.deepEqual(shot.prepare?.[1], { press: { key: 'Enter', times: 1 } });
        assert.ok(Object.isFrozen(shot.prepare));
        assert.ok(Object.isFrozen(shot.prepare[1]));
        assert.throws(() => api.parseCaptureRecipe(recipe({
            prepare: [], actions: [{ wait: { seconds: 2 } }],
        })), /intentional holds/);
    });
    void test(`${name}: preparation uses bounded, data-only actions with useful error paths`, () => {
        for (const action of [
            { walk: [[1, 1]] }, { wait: { seconds: -1 } },
            { press: { key: 'Control+R' } }, { evaluate: 'window.foo()' },
        ]) {
            assert.throws(() => api.parseCaptureRecipe(recipe({ prepare: [action] })),
                /shots\[0\]\.prepare\[0\]/);
        }
        assert.throws(() => api.parseCaptureRecipe(recipe({
            prepare: Array.from({ length: api.CAPTURE_LIMITS.actions + 1 }, () => ({ wait: { seconds: 0 } })),
        })), /shots\[0\]\.prepare/);
    });
}
