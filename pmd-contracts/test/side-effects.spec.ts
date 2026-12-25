import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import ts from 'typescript';

/**
 * `"sideEffects": false` lets a client's bundler leave out every module it
 * takes nothing from. A generated table is a call at the top of its module
 * (`Object.freeze([...])`), which a bundler must otherwise keep: without the
 * flag, one import of the package root brought the Cobblemon forms, the
 * discussion topics and the legality table into pmd-online's start-up code.
 *
 * The flag is a promise that loading a module does nothing but define its
 * exports. The second test holds the source to it.
 */
const SRC = resolve(__dirname, '../../src');
const PACKAGE = resolve(__dirname, '../../package.json');

const DEFINES: ReadonlySet<ts.SyntaxKind> = new Set([
    ts.SyntaxKind.ExportAssignment,
    ts.SyntaxKind.ExportDeclaration,
    ts.SyntaxKind.VariableStatement,
    ts.SyntaxKind.FunctionDeclaration,
    ts.SyntaxKind.ClassDeclaration,
    ts.SyntaxKind.EnumDeclaration,
    ts.SyntaxKind.InterfaceDeclaration,
    ts.SyntaxKind.TypeAliasDeclaration,
]);

/** The top-level statements of `text` that run for their effect: a bare import, a call, a loop. */
function effects(name: string, text: string): string[] {
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true);
    return file.statements
        .filter(statement =>
            ts.isImportDeclaration(statement) ? statement.importClause === undefined : !DEFINES.has(statement.kind),
        )
        .map(statement => {
            const { line } = file.getLineAndCharacterOfPosition(statement.getStart());
            return `${name}:${line + 1}: ${statement.getText().slice(0, 80)}`;
        });
}

void describe('the package is free of side effects', () => {
    void it('says so to bundlers', () => {
        const { sideEffects } = JSON.parse(readFileSync(PACKAGE, 'utf8')) as { sideEffects?: unknown };
        assert.equal(sideEffects, false);
    });

    void it('has no module that does anything on load but define its exports', () => {
        const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'));
        assert.ok(files.length > 50, `${files.length} modules`);
        const found = files.flatMap(file => effects(file, readFileSync(join(SRC, file), 'utf8')));
        assert.deepEqual(found, []);
    });

    void it('would notice one', () => {
        assert.deepEqual(effects('a.ts', "import './b';\nimport { c } from './c';\nexport const d = c();\nregister(d);\n"), [
            "a.ts:1: import './b';",
            'a.ts:4: register(d);',
        ]);
    });
});
