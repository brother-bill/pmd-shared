/**
 * Who posts a daily job in each dungeon, and what they lost there
 * (`daily-pool.ts`): a Swinub misses an Aspear Berry on Mt. Faraway, a Gulpin
 * a Pecha Berry in the Poison Maze.
 *
 * FROZEN CONTENT. The pools are drawn from these lists by position, and a past
 * day's pool is made again to check what it handed out (an Egg waits for as
 * long as it likes). Adding, removing or reordering a row here changes jobs
 * already served, so it is a change to the generator with a from-day of its
 * own, like a dungeon's length (`DEFAULT_BOARD_DUNGEONS`).
 */

/** pmd-online's `ThemeTag`: what a dungeon is like. */
export type DailyTheme =
    | 'forest' | 'meadow' | 'jungle' | 'grass' | 'ice' | 'electric' | 'fire' | 'water' | 'cave' | 'rock'
    | 'crystal' | 'mountain' | 'desert' | 'steel' | 'ruin' | 'sky' | 'spooky' | 'space' | 'poison';

interface ThemeCast {
    /** Who asks for help, and who needs rescuing: first-stage species, by their `@pkmn` name. */
    readonly clients: readonly string[];
    /**
     * Things a team can bring from home: on Kecleon's shelves and on dungeon
     * floors. A delivery asks for one of these, a lost item may be one.
     */
    readonly goods: readonly string[];
    /** Things only ever lost, never asked for as a delivery: they are hard to come by on demand. */
    readonly keepsakes: readonly string[];
}

/** What anybody could want or lose, wherever they are. */
export const DAILY_COMMON_GOODS: readonly string[] = ['oran_berry', 'apple_red'];

export const DAILY_THEMES: Readonly<Record<DailyTheme, ThemeCast>> = {
    forest: {
        clients: ['Caterpie', 'Hoothoot', 'Wurmple', 'Seedot', 'Shroomish', 'Sewaddle', 'Teddiursa', 'Pichu'],
        goods: ['big_apple', 'sleep_seed'],
        keepsakes: ['bug_gummi', 'stick'],
    },
    meadow: {
        clients: ['Sunkern', 'Hoppip', 'Sentret', 'Skitty', 'Buneary', 'Lillipup', 'Fletchling', 'Togepi'],
        goods: ['chesto_berry', 'leppa_berry'],
        keepsakes: ['normal_gummi', 'berry_snack'],
    },
    jungle: {
        clients: ['Oddish', 'Paras', 'Exeggcute', 'Slakoth', 'Aipom', 'Yanma', 'Bounsweet', 'Fomantis'],
        goods: ['sitrus_berry', 'totter_seed'],
        keepsakes: ['grass_gummi', 'stick'],
    },
    grass: {
        clients: ['Bellsprout', 'Budew', 'Cherubi', 'Petilil', 'Cottonee', 'Skiddo', 'Smoliv', 'Gossifleur'],
        goods: ['leppa_berry', 'stun_seed'],
        keepsakes: ['grass_gummi', 'berry_snack'],
    },
    ice: {
        clients: ['Smoochum', 'Swinub', 'Snorunt', 'Spheal', 'Snover', 'Cubchoo', 'Bergmite', 'Snom'],
        goods: ['aspear_berry', 'elixir'],
        keepsakes: ['ice_gummi', 'meal_box'],
    },
    electric: {
        clients: ['Mareep', 'Voltorb', 'Magnemite', 'Shinx', 'Electrike', 'Elekid', 'Joltik', 'Helioptile'],
        goods: ['cheri_berry', 'stun_seed'],
        keepsakes: ['electric_gummi', 'silver_spike'],
    },
    fire: {
        clients: ['Vulpix', 'Growlithe', 'Ponyta', 'Slugma', 'Numel', 'Magby', 'Litleo', 'Fletchling'],
        goods: ['rawst_berry', 'blast_seed'],
        keepsakes: ['fire_gummi', 'dragon_gummi'],
    },
    water: {
        clients: ['Wooper', 'Poliwag', 'Tentacool', 'Goldeen', 'Azurill', 'Corphish', 'Buizel', 'Tympole'],
        goods: ['chesto_berry', 'elixir'],
        keepsakes: ['water_gummi', 'corsola_twig'],
    },
    cave: {
        clients: ['Zubat', 'Whismur', 'Makuhita', 'Dunsparce', 'Woobat', 'Noibat', 'Drilbur', 'Cubone'],
        goods: ['escape_orb', 'eyedrop_seed'],
        keepsakes: ['ground_gummi', 'silver_spike'],
    },
    rock: {
        clients: ['Geodude', 'Rhyhorn', 'Nosepass', 'Roggenrola', 'Dwebble', 'Binacle', 'Rockruff', 'Nacli'],
        goods: ['geo_pebble', 'gravelerock'],
        keepsakes: ['rock_gummi', 'meal_box'],
    },
    crystal: {
        clients: ['Cleffa', 'Natu', 'Spoink', 'Ralts', 'Espurr', 'Mime Jr.', 'Solosis', 'Elgyem'],
        goods: ['elixir', 'blinker_seed'],
        keepsakes: ['fairy_gummi', 'silver_spike'],
    },
    mountain: {
        clients: ['Machop', 'Mankey', 'Spearow', 'Meditite', 'Rufflet', 'Mudbray', 'Starly', 'Aron'],
        goods: ['sitrus_berry', 'gravelerock'],
        keepsakes: ['fighting_gummi', 'meal_box'],
    },
    desert: {
        clients: ['Sandshrew', 'Trapinch', 'Cacnea', 'Hippopotas', 'Sandile', 'Silicobra', 'Baltoy', 'Numel'],
        goods: ['big_apple', 'eyedrop_seed'],
        keepsakes: ['ground_gummi', 'cacnea_spike'],
    },
    steel: {
        clients: ['Aron', 'Magnemite', 'Bronzor', 'Klink', 'Ferroseed', 'Honedge', 'Cufant', 'Varoom'],
        goods: ['iron_thorn', 'geo_pebble'],
        keepsakes: ['steel_gummi', 'silver_spike'],
    },
    ruin: {
        clients: ['Drowzee', 'Natu', 'Baltoy', 'Bronzor', 'Golett', 'Yamask', 'Honedge', 'Elgyem'],
        goods: ['escape_orb', 'blinker_seed'],
        keepsakes: ['psychic_gummi', 'silver_spike'],
    },
    sky: {
        clients: ['Pidgey', 'Hoppip', 'Taillow', 'Wingull', 'Swablu', 'Starly', 'Ducklett', 'Natu'],
        goods: ['warp_seed', 'sitrus_berry'],
        keepsakes: ['flying_gummi', 'berry_snack'],
    },
    spooky: {
        clients: ['Gastly', 'Misdreavus', 'Shuppet', 'Duskull', 'Drifloon', 'Litwick', 'Phantump', 'Greavard'],
        goods: ['chesto_berry', 'sleep_seed'],
        keepsakes: ['ghost_gummi', 'dark_gummi'],
    },
    space: {
        clients: ['Cleffa', 'Staryu', 'Natu', 'Spoink', 'Ralts', 'Solosis', 'Elgyem', 'Inkay'],
        goods: ['warp_seed', 'blinker_seed'],
        keepsakes: ['psychic_gummi', 'fairy_gummi'],
    },
    poison: {
        clients: ['Ekans', 'Grimer', 'Koffing', 'Gulpin', 'Stunky', 'Skorupi', 'Croagunk', 'Trubbish'],
        goods: ['pecha_berry', 'totter_seed'],
        keepsakes: ['poison_gummi', 'iron_thorn'],
    },
};

/** Each board dungeon's themes, pmd-online's `themeTags` when the pools began. Frozen with the lists above. */
export const DAILY_DUNGEON_THEMES: Readonly<Record<string, readonly DailyTheme[]>> = {
    'tiny-woods': ['forest'],
    'frosty-forest': ['ice', 'forest'],
    'mt-thunder': ['electric', 'mountain'],
    'mt-blaze': ['fire', 'mountain'],
    'western-cave': ['cave'],
    'buried-relic': ['ruin'],
    'lightning-field': ['electric', 'meadow'],
    'deep-dark-crater': ['fire', 'cave'],
    'northwind-field': ['water', 'meadow'],
    'surrounded-sea': ['water'],
    'mt-faraway': ['ice', 'mountain'],
    'purity-forest': ['forest'],
    'aegis-cave-rock': ['rock', 'cave'],
    'aegis-cave-ice': ['ice', 'cave'],
    'aegis-cave-steel': ['steel', 'cave'],
    'pitfall-valley': ['sky'],
    'northern-range': ['sky', 'mountain'],
    'stormy-sea': ['water'],
    'magma-cavern': ['fire', 'cave'],
    'sky-tower': ['sky'],
    'wish-cave': ['cave'],
    'meteor-cave': ['space', 'cave'],
    'foggy-forest': ['forest', 'spooky'],
    'quicksand-cave': ['desert', 'cave'],
    'crystal-crossing': ['crystal'],
    'temporal-tower': ['space', 'ruin'],
    'spacial-rift': ['space'],
    'magma-cavern-pit': ['fire', 'cave'],
    'concealed-ruins': ['ruin', 'spooky'],
    'world-abyss': ['spooky', 'cave'],
    'the-nightmare': ['spooky', 'space'],
    'miracle-sea': ['water'],
    'waterfall-pond': ['water'],
    'dark-crater': ['fire', 'spooky'],
    'sky-peak-summit': ['sky', 'mountain'],
    'hidden-land': ['ruin', 'sky'],
    'final-maze': ['cave', 'ruin'],
    'mt-steel-depths': ['steel', 'mountain'],
    'great-canyon': ['desert', 'mountain'],
    'lush-prairie': ['meadow', 'grass'],
    'sky-peak-pass': ['sky', 'mountain'],
    'amp-plains': ['electric', 'meadow'],
    'wyvern-hill': ['sky', 'mountain'],
    'far-amp-plains': ['electric', 'meadow'],
    'northern-desert': ['desert'],
    'vast-ice-mountain': ['ice', 'mountain'],
    'craggy-coast': ['water', 'rock'],
    'mystifying-forest': ['forest'],
    'darknight-relic': ['ruin', 'spooky'],
    'treeshroud-forest': ['forest'],
    'dark-wasteland': ['spooky', 'desert'],
    'southern-cavern': ['cave'],
    'crystal-cave': ['crystal', 'cave'],
    'deep-sealed-ruin': ['ruin', 'spooky'],
    'steam-cave': ['fire', 'cave'],
    'electric-maze': ['electric'],
    'joyous-tower': ['meadow', 'forest'],
    'grass-maze': ['grass'],
    'water-maze': ['water'],
    'sky-peak-7th-pass': ['sky', 'mountain'],
    'spacial-cliffs': ['space'],
    'solar-cave': ['cave', 'space'],
    'moonlit-courtyard': ['ruin', 'space'],
    'poison-maze': ['poison'],
    'southern-jungle': ['jungle'],
    'mystery-jungle': ['jungle'],
    'thunderwave-cave': ['electric', 'cave'],
    'hidden-highland': ['sky', 'meadow'],
    'treeshroud-thicket': ['forest'],
    'murky-cave': ['cave', 'poison'],
    'dark-hill': ['spooky'],
    'buried-relic-vault': ['ruin', 'steel'],
    'murky-forest': ['forest', 'spooky'],
    'chasm-cave': ['cave', 'poison'],
    'chasm-cave-depths': ['cave', 'poison'],
    'rock-maze': ['rock'],
    'dark-hill-summit': ['spooky'],
    'northern-range-peak': ['mountain', 'electric'],
    'mt-steel': ['steel', 'mountain'],
    'deep-boulder-quarry': ['rock', 'steel'],
    'howling-forest': ['forest'],
    'howling-forest-depths': ['forest', 'spooky'],
    'barren-valley': ['desert', 'poison'],
    'mt-travail': ['mountain'],
    'mt-horn': ['mountain'],
    'mystery-jungle-depths': ['jungle'],
    'sealed-ruin': ['ruin', 'electric'],
    'southern-cavern-pit': ['cave'],
    'snow-path': ['ice'],
    'dusk-forest': ['spooky', 'forest'],
    'apple-woods': ['forest', 'grass'],
    'tiny-meadow': ['meadow'],
    'deep-dusk-forest': ['spooky', 'forest'],
    'ice-maze': ['ice'],
    'desert-region': ['desert'],
    'golden-chamber': ['ruin', 'fire'],
    'deep-limestone-cavern': ['cave', 'crystal'],
    'future-temporal-tower': ['space', 'steel'],
    'rock-path': ['rock', 'poison'],
    'side-path': ['meadow', 'poison'],
    'forest-path': ['forest', 'poison'],
    'uproar-forest': ['forest', 'grass'],
    'crystal-cave-depths': ['crystal', 'cave'],
    'silent-chasm': ['spooky', 'poison'],
};
