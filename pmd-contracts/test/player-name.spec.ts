import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PLAYER_NAME_ERROR_CODES,
    PLAYER_NAME_LIMITS,
    PLAYER_NAME_PROBLEMS,
    PSEUDONYM_ADJECTIVES,
    PSEUDONYM_SPECIES,
    PlayerNameResponseSchema,
    SetPlayerNameRequestSchema,
    checkPlayerName,
    normalizePlayerName,
    pmdHome,
    pmdRoutes,
} from '../src';

/** A player-chosen display name (owner, 2026-12-06): the rule client and api-time share, and its route. */

async function runTests(): Promise<void> {
    await describe('normalizePlayerName', async () => {
        await it('trims and folds every whitespace run to one space', () => {
            assert.equal(normalizePlayerName('  Ash  '), 'Ash');
            assert.equal(normalizePlayerName('Team\t\n  Rocket'), 'Team Rocket');
            assert.equal(normalizePlayerName('　Ash  Ketchum '), 'Ash Ketchum');
        });
    });

    await describe('checkPlayerName', async () => {
        await it('accepts 1 to 12 UTF-16 units after folding, and returns the folded name', () => {
            assert.deepEqual(checkPlayerName('A'), { ok: true, name: 'A' });
            assert.deepEqual(checkPlayerName('  Pika   Pal '), { ok: true, name: 'Pika Pal' });
            const twelve = 'x'.repeat(PLAYER_NAME_LIMITS.maxUnits);
            assert.deepEqual(checkPlayerName(twelve), { ok: true, name: twelve });
            assert.deepEqual(checkPlayerName('Éclair ポケモン'), { ok: true, name: 'Éclair ポケモン' });
            // An emoji is two units: six of them fill the name.
            assert.deepEqual(checkPlayerName('⚡'.repeat(12)), { ok: true, name: '⚡'.repeat(12) });
            assert.deepEqual(checkPlayerName('😀'.repeat(6)), { ok: true, name: '😀'.repeat(6) });
        });

        await it('refuses an empty name, and one only of whitespace', () => {
            for (const raw of ['', ' ', '\t\n', '　']) {
                assert.deepEqual(checkPlayerName(raw), { ok: false, reason: 'empty' }, JSON.stringify(raw));
            }
        });

        await it('counts UTF-16 units after folding, not characters before', () => {
            assert.deepEqual(checkPlayerName(`${'x'.repeat(PLAYER_NAME_LIMITS.maxUnits)}y`), { ok: false, reason: 'too-long' });
            assert.deepEqual(checkPlayerName('😀'.repeat(7)), { ok: false, reason: 'too-long' });
            assert.deepEqual(checkPlayerName(`   ${'x'.repeat(6)}     ${'y'.repeat(5)}   `), { ok: true, name: 'xxxxxx yyyyy' });
        });

        await it('refuses control characters, bidirectional formatting and lone surrogates', () => {
            for (const raw of [
                'A\u0000B',
                'A\u0007B',
                'A\u007fB',
                'A\u009bB',
                'abc‮dcb',
                'A‪B',
                'A⁦B⁩',
                'A‎B',
                'A‏B',
                'A؜B',
                'A\uD800B',
                'A\uDC00',
            ]) {
                assert.deepEqual(checkPlayerName(raw), { ok: false, reason: 'control' }, JSON.stringify(raw));
            }
        });

        await it('refuses a name the chat filter would mask', () => {
            assert.deepEqual(checkPlayerName('fuck'), { ok: false, reason: 'filtered' });
            assert.deepEqual(checkPlayerName('big Fuck'), { ok: false, reason: 'filtered' });
            // Whole words only, as the chat filter itself matches.
            assert.deepEqual(checkPlayerName('Scunthorpe'), { ok: true, name: 'Scunthorpe' });
        });

        await it('gives the first problem in PLAYER_NAME_PROBLEMS order', () => {
            assert.deepEqual(PLAYER_NAME_PROBLEMS, ['empty', 'too-long', 'control', 'filtered']);
            assert.deepEqual(checkPlayerName(`fuck‮${'x'.repeat(12)}`), { ok: false, reason: 'too-long' });
            assert.deepEqual(checkPlayerName('fuck‮'), { ok: false, reason: 'control' });
        });

        await it('can never produce a pseudonym, whose shortest form is longer than the limit', () => {
            const shortest = (words: readonly string[]) => Math.min(...words.map(word => word.length));
            // "<Adjective> <Species> #0000"
            const shortestPseudonym = shortest(PSEUDONYM_ADJECTIVES) + 1 + shortest(PSEUDONYM_SPECIES) + 6;
            assert.ok(shortestPseudonym > PLAYER_NAME_LIMITS.maxUnits, String(shortestPseudonym));
        });
    });

    await describe('the request and response', async () => {
        await it('takes a string or null, bounded before normalising', () => {
            assert.deepEqual(SetPlayerNameRequestSchema.parse({ name: 'Ash' }), { name: 'Ash' });
            assert.deepEqual(SetPlayerNameRequestSchema.parse({ name: null }), { name: null });
            assert.equal(SetPlayerNameRequestSchema.safeParse({}).success, false);
            assert.equal(SetPlayerNameRequestSchema.safeParse({ name: 7 }).success, false);
            const raw = ' '.repeat(PLAYER_NAME_LIMITS.rawMaxChars - 3) + 'Ash';
            assert.equal(SetPlayerNameRequestSchema.safeParse({ name: raw }).success, true);
            assert.equal(SetPlayerNameRequestSchema.safeParse({ name: `${raw} ` }).success, false);
        });

        await it('answers the card, the stored name, the pseudonym and when the next change may be', () => {
            const card = { userId: 7, teamName: '', alias: 'Ash', aliasAvatar: 'Pikachu', leaderSpecies: null, rankTier: 1 };
            const body = { card, name: 'Ash', pseudonym: 'Brave Pikachu #0042', nextChangeAt: '2026-12-13T00:00:00.000Z' };
            assert.deepEqual(PlayerNameResponseSchema.parse(body), body);
            const reset = { ...body, card: { ...card, alias: body.pseudonym }, name: null, nextChangeAt: null };
            assert.deepEqual(PlayerNameResponseSchema.parse(reset), reset);
        });

        await it('names its refusals', () => {
            assert.deepEqual(Object.values(PLAYER_NAME_ERROR_CODES), ['name-invalid', 'name-cooldown']);
        });

        await it('allows two new names in any rolling 24 hours (owner, 2026-12-19)', () => {
            assert.equal(PLAYER_NAME_LIMITS.changesPerWindow, 2);
            assert.equal(PLAYER_NAME_LIMITS.changeWindowHours, 24);
            // Deprecated, kept until pmd-online stops reading it.
            assert.equal(PLAYER_NAME_LIMITS.changeCooldownDays, 7);
            const description = pmdHome.pmdSetMyPlayerName.description;
            assert.match(description, /2 times in any rolling\s+24 hours/);
            assert.doesNotMatch(description, /day window/);
        });
    });

    await describe('the route', async () => {
        await it('is a signed-in PUT listed among the PMD routes', () => {
            const route = pmdHome.pmdSetMyPlayerName;
            assert.equal(route.method, 'put');
            assert.equal(route.path, '/pmd/players/me/name');
            assert.equal(route.body, SetPlayerNameRequestSchema);
            assert.ok(pmdRoutes.includes(route));
            assert.deepEqual(Object.keys(route.responses).sort(), ['200', '400', '401', '429']);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
