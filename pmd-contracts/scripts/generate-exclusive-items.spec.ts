import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolve } from 'node:path';
import { evaluateExclusiveItems, generateExclusiveItems, main } from './generate-exclusive-items';

const registryPath = 'src/app/shared/config/item-registry.ts';
const exclusivePath = 'src/app/shared/config/exclusive-items/exclusive-item-defs.ts';
const inputs: Record<string, string> = {
    [registryPath]: `
        import { EXCLUSIVE_ITEM_DEFS } from './exclusive-items/exclusive-item-defs';
        export const ITEM_REGISTRY = Object.fromEntries([
            { id: 'protein', category: 'drink' }, { id: 'joy_ribbon', category: 'held' }, ...EXCLUSIVE_ITEM_DEFS,
        ].map(item => [item.id, item]));`,
    [exclusivePath]: `
        export const EXCLUSIVE_ITEM_DEFS = Array.from({ length: 500 }, (_, i) => ({ id: 'silk_' + (499 - i), category: 'exclusive' }));`,
};
const evaluate = (path: string, from: string, to: string) => {
    assert.ok(inputs[path].includes(from), from);
    return evaluateExclusiveItems('commit', read => (read === path ? inputs[read].replace(from, to) : inputs[read]));
};

void it('lists the items of the category, sorted, with the hash of every input', () => {
    const output = evaluateExclusiveItems('canonical-commit', path => inputs[path]);
    const ids = [...output.matchAll(/^ {4}'(\w+)',$/gm)].map(match => match[1]);
    assert.equal(ids.length, 500);
    assert.deepEqual(ids, [...ids].sort());
    assert.doesNotMatch(output, /'protein'|'joy_ribbon'/);
    assert.match(output, /canonical-commit/);
    assert.match(output, /item-registry.ts: [a-f0-9]{64}/);
    assert.match(output, /exclusive-item-defs.ts: [a-f0-9]{64}/);
});

void it('fails closed on a registry that is missing, truncated or malformed', () => {
    assert.throws(() => evaluate(registryPath, 'ITEM_REGISTRY', 'OTHER'), /Missing ITEM_REGISTRY/);
    assert.throws(() => evaluate(registryPath, ', ...EXCLUSIVE_ITEM_DEFS', ''), /Only 0 exclusive items/);
    assert.throws(() => evaluate(exclusivePath, 'length: 500', 'length: 499'), /Only 499 exclusive items/);
    assert.throws(() => evaluate(registryPath, "id: 'protein'", "id: 'Pro-tein'"), /Invalid registry entry/);
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => generateExclusiveItems(resolve(__dirname, '../../../../..')), /canonical PMD repository/);
});
