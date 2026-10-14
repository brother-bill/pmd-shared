import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { evaluateRegistry, generateRescueGiftItems, main, sameGeneratedCatalog, type GitReader } from './generate-rescue-gift-items';

const registryPath = 'src/app/shared/config/item-registry.ts';
const furniturePath = 'src/app/shared/config/furniture-registry.ts';
const inputs: Record<string, string> = {
    [registryPath]: `
        import { furniture } from './furniture-registry';
        export const POKE_MONEY_ITEM_ID = 'poke_money';
        export const ITEM_REGISTRY = Object.fromEntries([
            ...Array.from({length: 200}, (_, i) => ({id: 'item_' + i, category: 'material'})),
            {id: 'tool', category: 'tool'}, {id: 'poke_money', category: 'currency'}, ...furniture,
        ].map(item => [item.id, item]));`,
    [furniturePath]: `export const furniture = [{id: 'crafted_only', category: 'furniture'}];`,
};

void it('evaluates mapped entries and imported crafted furniture reproducibly, excluding only money', () => {
    const output = evaluateRegistry('canonical-commit', path => inputs[path]);
    assert.equal(
        evaluateRegistry('canonical-commit', path => inputs[path]),
        output,
    );
    assert.match(output, /'crafted_only'/);
    assert.match(output, /'item_199'/);
    assert.match(output, /'tool'/);
    assert.doesNotMatch(output, /'poke_money'/);
    assert.match(output, /canonical-commit/);
    assert.match(output, /furniture-registry.ts: [a-f0-9]{64}/);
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
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--check']), /Usage/);
    assert.throws(
        () => generateRescueGiftItems(resolve(__dirname, '../../../..')),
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
        assert.equal(sameGeneratedCatalog(recorded, recorded.replace("'tool'", "'fake_tool'")), false);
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
