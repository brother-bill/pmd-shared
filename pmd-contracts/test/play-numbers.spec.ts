import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    GIFT_CATALOG,
    PLAY_ITEMS,
    PLAY_NUMBERS_LIMITS,
    PLAY_RUN_MODES,
    PlayNumbersRequestSchema,
    PlayRunMessageSchema,
    parsePlayMessage,
    pmdPlayNumbers,
    type PlayMinigameMessage,
    type PlayRunMessage,
} from '../src';

const V4 = '0b8a4f53-7c1e-4d2a-9f3b-6a5e2c1d0e9f';

const run: PlayRunMessage = {
    id: V4, ago: 40, sec: 742, players: 1, nth: 3,
    mode: 'expedition', dungeon: 'mt-thunder', end: 'lost', floor: 6, boss: true, team: 2, level: 9, first: true,
    hit: ['Zapdos', 'Thunder Shock'], items: { oran_berry: [8, 6] },
};
const game: PlayMinigameMessage = { id: V4, ago: 5, sec: 60, players: 2, nth: 1, guest: true, game: 'gummi-drop', end: 'won', rounds: 5 };

async function runTests(): Promise<void> {
    await describe('a play message', async () => {
        await it('is a finished run or a minigame visit, read back whole', () => {
            assert.deepEqual(parsePlayMessage(run), run);
            assert.deepEqual(parsePlayMessage(game), game);
        });

        await it('needs neither the last hit nor the items', () => {
            const { hit: _hit, items: _items, ...bare } = run;
            assert.deepEqual(parsePlayMessage(bare), bare);
        });

        await it('keeps no field it does not know: an account, a name or a seed is dropped', () => {
            assert.deepEqual(parsePlayMessage({ ...run, userId: 7, teamName: 'Team', seed: 'x' }), run);
        });

        const refused: [string, unknown][] = [
            ['nothing', undefined],
            ['a string', 'run'],
            ['an id that is not a UUIDv4', { ...run, id: 'run-1' }],
            ['one older than 7 days', { ...run, ago: PLAY_NUMBERS_LIMITS.maxAgeSeconds + 1 }],
            ['one from the future', { ...run, ago: -1 }],
            ['a mode it does not know', { ...run, mode: 'speedrun' }],
            ['an end of the other kind', { ...game, end: 'cleared' }],
            ['a game it does not know', { ...game, game: 'poker' }],
            ['floor 0', { ...run, floor: 0 }],
            ['guest: false', { ...run, guest: false }],
            ['more used than an item count holds', { ...run, items: { oran_berry: [1, 1_000] } }],
        ];
        for (const [name, value] of refused) await it(`is not ${name}`, () => assert.equal(parsePlayMessage(value), null));

        await it('takes any name: the server decides which it knows', () => {
            assert.ok(PlayRunMessageSchema.safeParse({ ...run, dungeon: 'a-new-dungeon', hit: ['Somebody'] }).success);
        });
    });

    await describe('the request', async () => {
        await it('holds 1 to 10 messages, and does not judge them', () => {
            assert.ok(PlayNumbersRequestSchema.safeParse({ messages: [run, { broken: true }] }).success);
            assert.ok(PlayNumbersRequestSchema.safeParse({ messages: Array(10).fill(run) }).success);
            for (const body of [{}, { messages: [] }, { messages: Array(11).fill(run) }, { messages: [7] }]) {
                assert.equal(PlayNumbersRequestSchema.safeParse(body).success, false);
            }
        });

        await it('is one a guest may send', () => {
            assert.deepEqual(pmdPlayNumbers.pmdSendPlayNumbers.security[0], {});
        });
    });

    await describe('the lists', async () => {
        await it('hold 24 items, each one the game has', () => {
            const known = new Set(GIFT_CATALOG.plainItems.map(String));
            assert.equal(new Set(PLAY_ITEMS).size, 24);
            assert.deepEqual(PLAY_ITEMS.filter(id => !known.has(id)), []);
        });

        await it('name nine modes', () => assert.equal(PLAY_RUN_MODES.length, 9));
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
