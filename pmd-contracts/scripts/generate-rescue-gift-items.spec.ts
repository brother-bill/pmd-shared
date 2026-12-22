import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { evaluateRegistry, generateRescueGiftItems, main, sameGeneratedCatalog, type GitReader } from './generate-rescue-gift-items';
import {
    committedAt,
    parseGeneratorArgs,
    renderSourceLine,
    sameCatalogContent,
    staleCatalogMessage,
    verifyCanonicalSource,
} from './pmd-source';

const registryPath = 'src/app/shared/config/item-registry.ts';
const furniturePath = 'src/app/shared/config/furniture-registry.ts';
const tradePath = 'src/app/shared/lib/items/item-trade.ts';
const inputs: Record<string, string> = {
    [registryPath]: `
        import { furniture } from './furniture-registry';
        export const POKE_MONEY_ITEM_ID = 'poke_money';
        export const EGG_ITEM_ID = 'egg';
        export const ITEM_REGISTRY = Object.fromEntries([
            ...Array.from({length: 200}, (_, i) => ({id: 'item_' + i, category: 'material'})),
            {id: 'tool', category: 'tool'}, {id: 'poke_money', category: 'currency'},
            {id: 'egg', category: 'egg'}, ...furniture,
        ].map(item => [item.id, item]));`,
    [furniturePath]: `export const furniture = [{id: 'crafted_only', category: 'furniture'}];`,
    [tradePath]: `
        import { ITEM_REGISTRY } from '../../config/item-registry';
        const RULES = { material: 'yes', furniture: 'yes', tool: 'never', currency: 'never', egg: 'never' };
        export function isTradeable(id) { return RULES[ITEM_REGISTRY[id]?.category] === 'yes'; }`,
};

void it('evaluates mapped entries and imported crafted furniture reproducibly, leaving out what a trade refuses', () => {
    const output = evaluateRegistry('canonical-commit', path => inputs[path]);
    assert.equal(
        evaluateRegistry('canonical-commit', path => inputs[path]),
        output,
    );
    assert.match(output, /'crafted_only'/);
    assert.match(output, /'item_199'/);
    assert.doesNotMatch(output, /'tool'/);
    assert.doesNotMatch(output, /'poke_money'/);
    // The Egg is tied to the save's eggs record, so a rescue may never carry one.
    assert.doesNotMatch(output, /'egg'/);
    assert.match(output, /canonical-commit/);
    assert.match(output, /furniture-registry.ts: [a-f0-9]{64}/);
    assert.match(output, /item-trade.ts: [a-f0-9]{64}/);
    assert.notEqual(
        evaluateRegistry('canonical-commit', path => inputs[path] + '\n'),
        output,
    );
});

void it('rejects empty, syntactically truncated, missing and incomplete input instead of a partial catalog', () => {
    for (const bad of [
        '',
        'export const ITEM_REGISTRY = [',
        "export const ITEM_REGISTRY = {}; export const POKE_MONEY_ITEM_ID = 'poke_money';",
    ]) {
        assert.throws(() =>
            evaluateRegistry('commit', path => (path === registryPath ? bad : inputs[path])),
        );
    }
    assert.throws(
        () =>
            evaluateRegistry('commit', path => {
                if (path === furniturePath) throw new Error('Missing furniture');
                return inputs[path];
            }),
        /Missing furniture/,
    );
    assert.throws(
        () =>
            evaluateRegistry('commit', path =>
                inputs[path].replace("category: 'tool'", "category: 'material'"),
            ),
        /missing tool/,
    );
    assert.throws(
        () =>
            evaluateRegistry('commit', path =>
                inputs[path].replace("'./furniture-registry'", "'external-package'"),
            ),
        /Unsupported import/,
    );
    // A registry without the Egg's id, or without its row, fails closed rather
    // than letting an Egg back into the list under another name.
    assert.throws(
        () =>
            evaluateRegistry('commit', path =>
                inputs[path].replace("export const EGG_ITEM_ID = 'egg';", ''),
            ),
        /Missing EGG_ITEM_ID/,
    );
    assert.throws(
        () =>
            evaluateRegistry('commit', path =>
                inputs[path].replace("{id: 'egg', category: 'egg'}, ", ''),
            ),
        /missing or truncated/,
    );
});

void it('follows the trade rule, and fails closed when it is missing, empty or lets money or an Egg through', () => {
    const withRule = (from: string, to: string) => {
        assert.ok(inputs[tradePath].includes(from), from);
        return evaluateRegistry('commit', path =>
            path === tradePath ? inputs[path].replace(from, to) : inputs[path],
        );
    };
    assert.match(withRule("tool: 'never'", "tool: 'yes'"), /'tool'/);
    assert.doesNotMatch(withRule("furniture: 'yes'", "furniture: 'never'"), /'crafted_only'/);
    assert.throws(() => withRule("currency: 'never'", "currency: 'yes'"), /allows poke_money/);
    assert.throws(() => withRule("egg: 'never'", "egg: 'yes'"), /allows egg/);
    assert.throws(() => withRule("material: 'yes'", "material: 'never'"), /too few items/);
    assert.throws(() => withRule('isTradeable', 'mayTrade'), /Missing isTradeable/);
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--check']), /Usage/);
    assert.throws(
        () => generateRescueGiftItems(resolve(__dirname, '../../../../..')),
        /canonical PMD repository/,
    );
});


function gitFixture() {
    const root = mkdtempSync(join(tmpdir(), 'rescue-gift-provenance-'));
    const source = join(root, 'source');
    const remote = join(root, 'remote.git');
    const command = (cwd: string, ...args: string[]): string =>
        execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    execFileSync('git', ['init', '--initial-branch=main', source], { stdio: 'pipe' });
    command(source, 'config', 'user.name', 'Fixture');
    command(source, 'config', 'user.email', 'fixture@example.invalid');
    command(source, 'remote', 'add', 'origin', remote);
    for (const [path, text] of Object.entries(inputs)) {
        mkdirSync(dirname(join(source, path)), { recursive: true });
        writeFileSync(join(source, path), text);
    }
    const commit = (name: string): string => {
        command(source, 'add', '.');
        command(source, 'commit', '-m', name);
        // This fixture remote is private local storage, never a public repository.
        assert.equal(command(source, 'remote', 'get-url', 'origin'), remote);
        command(source, 'push', 'origin', 'main');
        return command(source, 'rev-parse', 'HEAD');
    };
    const first = commit('initial catalog');
    const read: GitReader = (cwd, args, timeout) => {
        // Substitute only public origin identity; discovery and object reads use actual fixture Git.
        if (args.join(' ') === 'remote get-url origin') return 'https://github.com/brother-bill/pmd-online.git';
        if (args[0] === 'ls-remote') assert.equal(timeout, 15_000);
        return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    };
    return { source, remote, first, read, commit, command, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

void it('rejects a clean stale tracking ref against the actual remote and never implicitly fetches', () => {
    const f = gitFixture();
    try {
        writeFileSync(join(f.source, 'unrelated.txt'), 'another code change');
        const current = f.commit('unrelated advance');
        assert.notEqual(current, f.first);
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', f.first);
        assert.equal(f.command(f.source, 'status', '--porcelain'), '');
        assert.throws(() => generateRescueGiftItems(f.source, f.read), /Local origin\/main is stale/);
        assert.equal(f.command(f.source, 'rev-parse', 'refs/remotes/origin/main'), f.first);
    } finally { f.dispose(); }
});

void it('fails closed on unavailable or missing remote refs and malformed discovery', () => {
    const f = gitFixture();
    try {
        const malformed: GitReader = (cwd, args, timeout) => args[0] === 'ls-remote'
            ? 'not-a-commit\trefs/heads/main' : f.read(cwd, args, timeout);
        assert.throws(() => generateRescueGiftItems(f.source, malformed), /Missing or malformed/);
        f.command(f.remote, 'update-ref', '-d', 'refs/heads/main');
        assert.throws(() => generateRescueGiftItems(f.source, f.read), /Cannot verify current canonical/);
        rmSync(f.remote, { recursive: true, force: true });
        assert.throws(() => generateRescueGiftItems(f.source, f.read), /Cannot verify current canonical/);
    } finally { f.dispose(); }
});

void it('retains recorded provenance on unrelated advances but detects every evaluated input change', () => {
    const f = gitFixture();
    try {
        const recorded = generateRescueGiftItems(f.source, f.read);
        writeFileSync(join(f.source, 'unrelated.txt'), 'no catalog input changed');
        const current = f.commit('unrelated advance');
        const generated = generateRescueGiftItems(f.source, f.read);
        assert.notEqual(recorded, generated);
        assert.equal(sameGeneratedCatalog(recorded, generated), true);
        assert.match(recorded, new RegExp(f.first));
        assert.match(generated, new RegExp(current));
        writeFileSync(join(f.source, registryPath), inputs[registryPath] + '\n// Changed evaluated bytes\n');
        f.commit('evaluated input advance');
        assert.equal(sameGeneratedCatalog(recorded, generateRescueGiftItems(f.source, f.read)), false);
        assert.equal(sameGeneratedCatalog(recorded, recorded.replace("'item_1'", "'fake_item'")), false);
        assert.equal(sameGeneratedCatalog(recorded, recorded + '\n'), false);
    } finally { f.dispose(); }
});

void it('requires exactly one valid generation line and compares all other metadata unchanged', () => {
    const sha = 'a'.repeat(40);
    const generated = evaluateRegistry(sha, path => inputs[path]);
    const line = '// Canonical PMD origin/main commit: ' + sha;
    for (const invalid of [generated.replace(line, ''), generated.replace(sha, 'bad'), generated + line + '\n']) {
        assert.throws(() => sameGeneratedCatalog(invalid, generated), /recorded generation commit/);
    }
    assert.equal(sameGeneratedCatalog(generated, generated.replace('SHA-256', 'sha256')), false);
});

void it('takes --source once, and --at, --check and --content-only at most once each', () => {
    assert.deepEqual(parseGeneratorArgs(['--source', 'pmd']), { source: 'pmd', at: undefined, candidate: undefined, check: false, contentOnly: false });
    assert.deepEqual(
        parseGeneratorArgs(['--check', '--at', 'b'.repeat(40), '--content-only', '--source', 'pmd']),
        { source: 'pmd', at: 'b'.repeat(40), candidate: undefined, check: true, contentOnly: true },
    );
    assert.equal(parseGeneratorArgs(['--source', 'pmd', '--candidate', 'c'.repeat(40)]).candidate, 'c'.repeat(40));
    for (const refused of [
        [],
        ['--check'],
        ['--source'],
        ['--source', '--check'],
        ['--source', 'a', '--source', 'b'],
        ['--source', 'a', '--check', '--check'],
        ['--source', 'a', '--at'],
        ['--source', 'a', '--at', 'b'.repeat(40), '--candidate', 'b'.repeat(40)],
        ['--source', 'a', '--write'],
        ['--source', 'a', '--'],
    ]) {
        assert.throws(() => parseGeneratorArgs(refused), /Usage/, refused.join(' '));
    }
});

void it('accepts the canonical origin with a rewritten credential, never another repository', () => {
    const f = gitFixture();
    try {
        const as = (url: string): GitReader => (cwd, args, timeout) =>
            args.join(' ') === 'remote get-url origin' ? url : f.read(cwd, args, timeout);
        for (const url of [
            'git@github.com:brother-bill/pmd-online.git',
            'https://github.com/brother-bill/pmd-online',
            // What the pointer-bump workflow's url.<base>.insteadOf makes of the ssh URL.
            'https://x-access-token:ghs_fixture@github.com/brother-bill/pmd-online.git',
        ]) {
            assert.equal(verifyCanonicalSource(f.source, as(url)).commit, f.first, url);
        }
        for (const url of [
            'https://github.com/someone-else/pmd-online.git',
            'https://github.com.example/brother-bill/pmd-online.git',
            'https://user@example.com/github.com/brother-bill/pmd-online.git',
            'https://x@y@github.com/brother-bill/pmd-online.git',
            'https://github.com/brother-bill/pmd-online-fork.git',
        ]) {
            assert.throws(() => verifyCanonicalSource(f.source, as(url)), /canonical PMD repository/, url);
        }
    } finally { f.dispose(); }
});

void it('reads an earlier commit of origin/main with --at, and refuses one that is not on it', () => {
    const f = gitFixture();
    try {
        writeFileSync(join(f.source, furniturePath), inputs[furniturePath].replace("'crafted_only'", "'added_later'"));
        const tip = f.commit('a registry row lands');
        assert.match(generateRescueGiftItems(f.source, f.read), /'added_later'/);

        // The candidate a bump records may be behind main's tip: read it, not the tip.
        const earlier = generateRescueGiftItems(f.source, f.read, { at: f.first });
        assert.match(earlier, new RegExp(`origin/main commit: ${f.first}\n`));
        assert.match(earlier, /'crafted_only'/);
        assert.doesNotMatch(earlier, /'added_later'/);
        assert.equal(generateRescueGiftItems(f.source, f.read, { at: tip }), generateRescueGiftItems(f.source, f.read));

        // A commit that never reached origin/main is not canonical content.
        f.command(f.source, 'checkout', '-q', '-b', 'side', f.first);
        writeFileSync(join(f.source, 'side.txt'), 'never pushed to main');
        f.command(f.source, 'add', '.');
        f.command(f.source, 'commit', '-q', '-m', 'side');
        const side = f.command(f.source, 'rev-parse', 'HEAD');
        assert.throws(() => generateRescueGiftItems(f.source, f.read, { at: side }), /is not on canonical origin\/main/);
        assert.throws(() => generateRescueGiftItems(f.source, f.read, { at: side.slice(0, 12) }), /full 40-character/);
        assert.throws(() => generateRescueGiftItems(f.source, f.read, { at: 'main' }), /full 40-character/);
        assert.match(committedAt(f.source, f.first, f.read), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);
    } finally { f.dispose(); }
});

void it('compares content alone when asked: input hashes, commit, version and source line do not count', () => {
    const header = (commit: string, hash: string) =>
        `// GENERATED FILE — DO NOT EDIT BY HAND.\n// Canonical PMD origin/main commit: ${commit}\n// src/app/shared/config/balance.config.ts: ${hash}\n`;
    const body = (version: string, ids: string[]) =>
        `\nexport const FIXTURE_VERSION = '${version}';\n\n${renderSourceLine('FIXTURE_SOURCE', 'c'.repeat(40), '2026-11-22T10:17:12.000Z')}\n` +
        `export const IDS = [${ids.map(id => `'${id}'`).join(', ')}];\n`;
    const recorded = header('a'.repeat(40), '1'.repeat(64)) + body('d'.repeat(64), ['stone']);
    const inputsMoved = header('b'.repeat(40), '2'.repeat(64)) + body('e'.repeat(64), ['stone']);
    assert.equal(sameCatalogContent(recorded, inputsMoved), true);
    assert.equal(sameGeneratedCatalog(recorded, inputsMoved), false);
    assert.equal(sameCatalogContent(recorded, header('b'.repeat(40), '2'.repeat(64)) + body('e'.repeat(64), ['stone', 'clay'])), false);
    // A file from before the source line existed matches by content; only the strict check sees it.
    assert.equal(sameCatalogContent(recorded.replace(/^export const FIXTURE_SOURCE.*\n/m, ''), recorded), true);
    assert.equal(sameGeneratedCatalog(recorded.replace(/^export const FIXTURE_SOURCE.*\n/m, ''), recorded), false);
    assert.throws(() => sameCatalogContent(body('d'.repeat(64), []), recorded), /header/);

    const sha = 'f'.repeat(40);
    const message = staleCatalogMessage('Rescue gift catalog', 'generate:rescue-gift-items', evaluateRegistry(sha, path => inputs[path]));
    assert.match(message, new RegExp(`stale against PMD ${sha}`));
    assert.match(message, new RegExp(`pnpm --filter @singularity/pmd-contracts run generate:rescue-gift-items --source <pmd-online checkout> --at ${sha}$`));
});

void it('reads a --candidate the caller resolved without asking any remote, but still checks the checkout', () => {
    const f = gitFixture();
    try {
        writeFileSync(join(f.source, furniturePath), inputs[furniturePath].replace("'crafted_only'", "'added_later'"));
        f.commit('a registry row lands');
        // No credential, no network: the remote is gone, and nothing asks it.
        rmSync(f.remote, { recursive: true, force: true });
        const offline: GitReader = (cwd, args, timeout) => {
            assert.notEqual(args[0], 'ls-remote');
            assert.notEqual(args[0], 'fetch');
            return f.read(cwd, args, timeout);
        };
        const output = generateRescueGiftItems(f.source, offline, { candidate: f.first });
        assert.match(output, new RegExp(`origin/main commit: ${f.first}\n`));
        assert.doesNotMatch(output, /'added_later'/);
        assert.throws(() => generateRescueGiftItems(f.source, f.read), /Cannot verify current canonical/);
        assert.throws(() => generateRescueGiftItems(f.source, offline, { candidate: 'e'.repeat(40) }), /not in the source checkout/);
        assert.throws(() => generateRescueGiftItems(f.source, offline, { candidate: 'HEAD' }), /full 40-character/);
        assert.throws(() => generateRescueGiftItems(f.source, offline, { candidate: f.first, at: f.first }), /exclusive/);
        const fork: GitReader = (cwd, args, timeout) =>
            args.join(' ') === 'remote get-url origin' ? 'https://github.com/someone-else/pmd-online.git' : offline(cwd, args, timeout);
        assert.throws(() => generateRescueGiftItems(f.source, fork, { candidate: f.first }), /canonical PMD repository/);
        writeFileSync(join(f.source, 'untracked.txt'), 'stray');
        assert.throws(() => generateRescueGiftItems(f.source, offline, { candidate: f.first }), /must be clean/);
    } finally { f.dispose(); }
});
