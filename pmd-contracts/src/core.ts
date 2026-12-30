export {
    SAVE_SCHEMA_VERSION,
    SUPPORTED_SAVE_SCHEMA_VERSIONS,
    PmdProfileSchema,
    PmdStoryRecordSchema,
    IQ_SKILLS_OFF_LIMIT,
    PmdRosterEntrySchema,
    PmdBagEntrySchema,
    PmdStorageEntrySchema,
    PmdProgressSchema,
    PmdMissionDocSchema,
    PmdMissionClaimSchema,
    MISSION_CLAIM_ITEMS_MAX,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    ResetSaveSlotRequestSchema,
    ExportSaveRequestSchema,
    SAVE_ERRORS,
    SAVE_LIMITS,
    SAVE_SYNC_ERRORS,
    SaveResponseSchema,
    isSaveSizeRefusal,
    serializedSaveBytes,
    SaveRevisionSchema,
    SaveAccountIdSchema,
    SaveFreshOverProgressResponseSchema,
    SaveClampSchema,
    SaveAdjustedSchema,
    SAVE_ROSTER_ROWS_MARKERS,
    SaveRosterRowsMarkerSchema,
    SaveRosterRowsSchema,
} from './save-schema';
export type {
    ExportSaveRequest,
    PmdMissionClaim,
    PmdMissionDoc,
    PmdSaveBlob,
    PmdStoryRecord,
    PutSaveRequest,
    ResetSaveSlotRequest,
    SaveAdjusted,
    SaveClamp,
    SaveFreshOverProgressResponse,
    SaveResponse,
    SaveRosterRows,
    SaveRosterRowsMarker,
} from './save-schema';

// The roster as server rows (pmd-online doc 96, written as doc 94; #7237):
// the rows, the change batch and its answers, the pull page and their limits.
export {
    ROSTER_ROWS,
    ROSTER_ROW_ERRORS,
    ROSTER_ROW_REFUSALS,
    ROSTER_TOMBSTONE_REASONS,
    RosterChangeAdjustedSchema,
    RosterChangeAppliedSchema,
    RosterChangeConflictSchema,
    RosterChangeRefusedSchema,
    RosterChangeResultSchema,
    RosterChangeUnchangedSchema,
    RosterChangesRequestSchema,
    RosterChangesResponseSchema,
    RosterEntryHashSchema,
    RosterPageSchema,
    RosterRowChangeSchema,
    RosterRowDeleteSchema,
    RosterRowIdSchema,
    RosterRowRefusalSchema,
    RosterRowSchema,
    RosterRowUpsertSchema,
    RosterSeqSchema,
    RosterTombstoneReasonSchema,
    rosterEntryHash,
} from './roster-rows';
export type {
    RosterChangeResult,
    RosterChangesRequest,
    RosterChangesResponse,
    RosterPage,
    RosterRow,
    RosterRowChange,
    RosterRowDelete,
    RosterRowRefusal,
    RosterRowUpsert,
    RosterTombstoneReason,
} from './roster-rows';

// Save slots (owner 2026-11-03): a second save inside the same jsonb row.
export {
    DEFAULT_SAVE_SLOT,
    SAVE_SLOT_IDS,
    SaveSlotIdSchema,
    parkedRosterIds,
    parkedSaveSlots,
    parseSaveSlot,
    saveSlotOf,
    saveSlotView,
    slotOriginKey,
    withoutParkedSlots,
    withoutSaveSlot,
} from './save-slots';
export type { SaveSlotId } from './save-slots';

// What a dungeon run carries (#6247): the loadout on the run grant, and the
// Rest and leave record kept per save slot.
export {
    RUN_LOADOUT_LIMITS,
    RunItemRowSchema,
    RunLoadoutSchema,
    SuspendedRunStateSchema,
    SuspendedRunRecordSchema,
    ClearSuspendedRunResponseSchema,
} from './run-loadout';
export type {
    RunItemRow,
    RunLoadout,
    SuspendedRunState,
    SuspendedRunRecord,
    ClearSuspendedRunResponse,
} from './run-loadout';

// The pmd-online-save file (#5526): pmd-online writes it, client-time's admin import reads it.
export {
    PMD_SAVE_FILE_FORMAT,
    PMD_SAVE_FILE_FORMAT_VERSION,
    PmdSaveFileSchema,
    PmdSignedSaveFileSchema,
    readSaveImport,
} from './save-file';
export type { PmdSaveFile, PmdSignedSaveFile, SaveImportEnvelope, SaveImportRead } from './save-file';

// Signed save files (parent #5690): the export's signature and the lineage stamp a save carries.
export {
    SAVE_SIGNATURE_LIMITS,
    SaveBaseFiguresSchema,
    SaveFileSignedSchema,
    SaveStampSchema,
    saveBaseFigures,
    saveBlobHash,
    saveFileSigningBytes,
    saveStampSigningBytes,
    verifySaveFile,
    verifySaveStamp,
} from './save-signature';
export type {
    SaveBaseFigures,
    SaveFileSigned,
    SaveSignatureCheck,
    SaveSigningKeyring,
    SaveStamp,
    SaveStampExpectation,
    SignableSaveFile,
} from './save-signature';

// Real progress in a save slot (follow-up to #5525): what a fresh game may not replace.
export {
    SAVE_STARTING_GRANT,
    SAVE_TUTORIAL_STORY_BEATS,
    SaveProgressSummarySchema,
    hasRealSaveProgress,
    saveProgressSummary,
    summaryHasRealProgress,
} from './save-progress';
export type { SaveProgressSummary } from './save-progress';

// Save plausibility (parent #5690): what looks off about an unsigned save against its verified base. Flags only.
export {
    SAVE_PLAUSIBILITY_CODES,
    SAVE_PLAUSIBILITY_RATES,
    SavePlausibilityCodeSchema,
    SavePlausibilityFlagSchema,
    checkSavePlausibility,
} from './save-plausibility';
export type {
    SavePlausibilityBase,
    SavePlausibilityCode,
    SavePlausibilityFlag,
    SavePlausibilityInput,
} from './save-plausibility';
// The limits of a roster entry's permanent values, the level its EXP gives, and the rule that keeps a held value over an out-of-range one.
export {
    ROSTER_IQ_MAX,
    STAT_BOOST_KEYS,
    STAT_TOTAL_MAX,
    holdBackValues,
    isStatBoostInRange,
    levelForXp,
    statBoostMax,
} from './save-values';
export type { HoldBackResult, StatBoostKey } from './save-values';
// The legality table it reads (generated from pmd-online): every species' learnsets, the guardians, the legendaries, and when the Pit, the raid and the pond open.
export {
    LEGALITY_TABLE,
    LEGALITY_TABLE_SOURCE,
    LEGALITY_TABLE_VERSION,
    legalLearnset,
} from './legality-table.generated';
export type { LegalGate, LegalGuardian, LegalLearnset, LegalityTable } from './legality-table.generated';
export {
    describeLegalGate,
    guardianSourcesOf,
    isLegalLegendary,
    isLegalMove,
    legalGateOpen,
    legalitySnapshot,
    pitMiniBossesDrawn,
    pitMiniBossesOn,
} from './legality';
export type { GuardianSource, LegalitySnapshot } from './legality';

// Save scan rules: impossible values clamped before the schema parses, and the reasons a save deserves a look. Describes only.
export {
    SAVE_SCAN_LIMITS,
    SAVE_SCAN_REASON_CODES,
    SaveScanReasonCodeSchema,
    SaveScanReasonSchema,
    SaveScanResultSchema,
    SaveScanSeveritySchema,
    clampImpossibleSave,
    clampRosterEntry,
    saveItemQuantities,
    scanSave,
    scanSaveValues,
} from './save-scan';
export type {
    RosterEntryClampResult,
    SaveClampResult,
    SaveScanContext,
    SaveScanPopulation,
    SaveScanPrevious,
    SaveScanReason,
    SaveScanReasonCode,
    SaveScanResult,
    SaveScanSeverity,
} from './save-scan';

// Player gifts (parent #2662): the mailbox an admin's gift waits in.
export {
    AcceptGiftRequestSchema,
    AcceptGiftResponseSchema,
    DeclineGiftResponseSchema,
    GIFT_ERRORS,
    GIFT_ERROR_CODES,
    GIFT_LIMITS,
    GIFT_REPLY_MODES,
    GIFT_STATUSES,
    GiftAnswersSchema,
    GiftItemSchema,
    GiftPokemonSpecSchema,
    GiftReplyBodySchema,
    GiftReplyModeSchema,
    GiftReplySchema,
    GiftStatusSchema,
    GiftsResponseSchema,
    PlayerGiftSchema,
    ReplyToGiftRequestSchema,
    ReplyToGiftResponseSchema,
} from './gifts';
export type {
    AcceptGiftRequest,
    AcceptGiftResponse,
    DeclineGiftResponse,
    GiftAnswers,
    GiftErrorCode,
    GiftItem,
    GiftPokemonSpec,
    GiftReply,
    GiftsResponse,
    PlayerGift,
    ReplyToGiftResponse,
} from './gifts';
// The catalogue an admin-composed gift is checked against.
export {
    GIFT_CATALOG,
    GIFT_CATALOG_SOURCE,
    GIFT_CATALOG_VERSION,
    giftSpecies,
    isGiftItem,
    isGiftMove,
    isGiftPlainItem,
} from './gift-catalog.generated';
export type { GiftCatalog, GiftGender, GiftSpecies } from './gift-catalog.generated';
export { giftLearnset } from './gift-learnsets.generated';
export type { GiftLearnset } from './gift-learnsets.generated';
export {
    GIFT_ITEMS_PROBLEMS,
    GIFT_ITEMS_PROBLEM_CODES,
    GIFT_SPEC_PROBLEMS,
    GIFT_SPEC_PROBLEM_CODES,
    GIFT_SPEC_WARNINGS,
    GIFT_SPEC_WARNING_CODES,
    giftItemsProblems,
    giftSpecProblems,
    giftSpecWarnings,
} from './gift-catalog';
export type {
    GiftItemsProblem,
    GiftItemsProblemCode,
    GiftSpecCheck,
    GiftSpecProblem,
    GiftSpecProblemCode,
    GiftSpecWarning,
    GiftSpecWarningCode,
} from './gift-catalog';

export {
    BoardResponseSchema,
    CompleteBoardMissionRequestSchema,
    CompleteBoardMissionResponseSchema,
    MissionSchema,
    MissionTypeSchema,
    MissionVariantSchema,
    PostCreditSchema,
    BOARD_DEEP_FLOORS_FROM_DAY,
    BOARD_FLOOR_RULE_FROM_DAY,
    BOARD_VARIANTS_FROM_DAY,
    DAILY_POOLS_FROM_DAY,
    DEFAULT_BOARD_DUNGEONS,
    MIN_BOARD_TARGET_FLOOR,
    MIN_ESCORT_FLOOR,
    MISSION_MAX_TARGET_FLOOR,
    POST_CREDIT_REASONS,
    TREASURE_HUNT_BOX_ID,
    isPostCreditReason,
    isUnfinishableEscort,
    missionVariantOf,
} from './mission';
export type {
    Mission,
    MissionType,
    MissionVariant,
    BoardDungeon,
    PostCredit,
    PostCreditReason,
} from './mission';

// Player rescues: the SOS board's HTTP shapes.
export {
    RESCUE_ERROR_CODES,
    RESCUE_LIMITS,
    RESCUE_THANKS_KEEP_DAYS,
    RESCUE_THANKS_POKE_CAP,
    settledThanksPastKeep,
    RescueThanksReceiptSchema,
    RescueThanksReceiptResponseSchema,
    RescueThanksJournalEntrySchema,
    RescueThanksJournalSchema,
    PendingRescueThanksResponseSchema,
    PostRescueRequestSchema,
    RescueJobSchema,
    RescueJobStatusSchema,
    RescueJobsListResponseSchema,
    RescueThanksGiftSchema,
    RescueThanksSchema,
    SendRescueThanksRequestSchema,
} from './rescue';
export type {
    PendingRescueThanksResponse,
    PostRescueRequest,
    RescueJob,
    RescueThanksGift,
    RescueThanksReceipt,
    RescueThanksReceiptResponse,
    RescueThanksJournalEntry,
    RescueThanksJournal,
    RescueThanks,
    SendRescueThanksRequest,
} from './rescue';

export {
    BOARD_DEEP_HALF_SHARE,
    BOARD_MAX_TARGET_FLOOR,
    DAILY_BOARD_MAX_MISSIONS,
    boardDifficultyFor,
    boardMaxTargetFloor,
    generateDailyBoard,
    minTargetFloorFor,
    rollDeepTargetFloor,
    rollTargetFloor,
} from './board-gen';

// The day's jobs from a pool per dungeon, from `DAILY_POOLS_FROM_DAY` on.
export {
    DAILY_JOBS_MAX,
    DAILY_JOBS_PER_DUNGEON,
    checkDailyJob,
    dailyJobPayLimit,
    dailyJobsFor,
    dungeonDailyJobs,
    findDailyJob,
    parseDailyJobId,
} from './daily-pool';
export type { DailyJobCheck, DailyJobId, DailyJobRefusal } from './daily-pool';

// What a notice pays. Exported so the client can explain the curve (and a
// spec can assert it) without re-deriving the numbers api-time validates against.
export {
    BOARD_REWARD_DRAWS,
    BOARD_REWARD_POOLS,
    BOARD_REWARD_TUNING,
    rollBoardReward,
} from './board-rewards';
export type { BoardDifficulty, BoardReward } from './board-rewards';

// The deterministic draw shared by every generator here. Exported so the
// server can seed its own one-off rolls (a Post credit's item) with the same
// algorithm the client reproduces offline.
export { hashString, mixSeed, mulberry32, pick } from './rng';

export {
    COIN_FLIP_PRIZES,
    COIN_FLIP_WIN_CHANCE,
    ClaimDailyRequestSchema,
    ClaimDailyResponseSchema,
    CoinFlipPrizeSchema,
    DAILY_CLAIM_KINDS,
    DailyClaimKindSchema,
    DailyResponseSchema,
    HUB_VISITOR_POOL,
    HubVisitorSchema,
    coinPrizeForDayKey,
    hubVisitorForDayKey,
    parseDayKey,
} from './daily-gen';
export type {
    ClaimDailyResponse,
    CoinFlipPrize,
    DailyClaimKind,
    DailyResponse,
    HubVisitor,
} from './daily-gen';

// The game day (owner 2026-10-04): ONE boundary for shared content and pacing
// caps alike, 02:00 America/New_York. game-day.ts states the rule.
export {
    GAME_DAY_RULE,
    gameCivilMinutes,
    gameDayKey,
    gameDayStart,
    gameWeekKey,
    healGameDayStamp,
    nextGameDayRollover,
} from './game-day';

// Eggs (pmd-online doc 91 §2.1, §3.1): which daily notice's "???" is an Egg,
// and the daily roll an Egg hatches at. api-time's `egg` mint re-runs both.
export { EGG_BOARD_CHANCE, EGG_HATCH_SLACK_MINUTES, boardEgg, eggHatchDueAt } from './eggs';

export {
    TRADE_RULES,
    VAULT_ELIGIBLE_ITEM_IDS,
    WARES_CATALOG,
    isVaultEligible,
    tradeRuleFor,
} from './market-items.generated';
export type { TradeBand, TradeRule, WaresCatalogRow } from './market-items.generated';

export {
    AuditSchema,
    CreateListingSchema,
    CreateParcelSchema,
    ImportStockRowSchema,
    ImportStockSchema,
    ImportTradeSchema,
    LEDGER_KINDS,
    LISTING_STATUSES,
    LedgerPageSchema,
    LedgerRowSchema,
    ListingSchema,
    MARKET_CONFIG,
    MARKET_ERROR_CODES,
    MINT_SOURCES,
    MarketPageSchema,
    MarketQuerySchema,
    MintSchema,
    PARCEL_STATUSES,
    POKEMON_PRICE_BOUNDS,
    POST_CREDIT_ITEMS,
    ParcelSchema,
    ParcelSideSchema,
    ParcelsSchema,
    ProvenanceLinkSchema,
    ProvenanceSchema,
    SetStandingSchema,
    StandingSchema,
    VaultItemSchema,
    VaultPokemonSchema,
    VaultSchema,
    WithdrawSchema,
    WithdrawalPayloadSchema,
    WithdrawalSchema,
    WithdrawalsSchema,
    dailyImportBuysForTier,
    goodsConservationHolds,
    importAskFor,
    importBidFor,
    importStockForDayKey,
    listingFeeFor,
    parcelPokeFeeFor,
    pokeConservationHolds,
    priceBoundsFor,
    saleTaxFor,
    stallSlotsForTier,
} from './market';
export type {
    AuditResponse,
    CreateListingRequest,
    ImportStockRow,
    MarketPage,
    VaultItem,
    VaultPokemon,
    CreateParcelRequest,
    GoodsConservation,
    ImportStockResponse,
    LedgerKind,
    Listing,
    MarketErrorCode,
    MarketQuery,
    MintSource,
    Parcel,
    ParcelSide,
    PokeConservation,
    Provenance,
    ProvenanceLink,
    VaultResponse,
    Withdrawal,
} from './market';

// Sudowoodo Wares (#4598): the day's stock api-time rolls from WARES_CATALOG,
// its seasonal windows, and the check a purchase is held to.
export {
    WARES_CONFIG,
    WARES_ERRORS,
    WARES_ERROR_CODES,
    WARES_SEASONS,
    WARES_SEASON_IDS,
    WARES_WEEKDAYS,
    WaresActiveSeasonSchema,
    WaresPurchaseCheckRequestSchema,
    WaresPurchaseCheckResponseSchema,
    WaresStockResponseSchema,
    WaresStockRowSchema,
    seasonForDayKey,
    waresPurchaseVerdict,
    waresStockForDayKey,
    waresStockResponseFor,
    waresWeekdayForDayKey,
} from './wares';
export type {
    WaresErrorCode,
    WaresPurchaseCheckRequest,
    WaresPurchaseCheckResponse,
    WaresPurchaseVerdict,
    WaresSeason,
    WaresSeasonId,
    WaresStockResponse,
    WaresStockRow,
    WaresWeekday,
} from './wares';

// Sudowoodo's walk-in shop: the day's furnished rooms and the check of a
// purchase there. The table it takes is '@singularity/pmd-contracts/ware-rooms'.
export {
    WARE_BANDS,
    WARE_PRICES,
    WARE_SHOWROOMS,
    daysUntilWareRoom,
    warePriceOf,
    wareRoomVerdict,
    wareRoomsForDayKey,
} from './ware-rooms';
export type { WareBand, WareRoom, WareRoomRow, WareRoomTable, WareRoomVerdict } from './ware-rooms';

export {
    RAID_FLOORS,
    RAID_SCHEDULE,
    RaidWeekSchema,
    RaidResponseSchema,
    raidWeekKey,
    raidForWeek,
    raidForWeekKey,
    parseRaidWeekKey,
    RAID_SOURCE_DUNGEON_IDS,
    RaidOverrideWeekSchema,
    addRaidWeeks,
    resolveRaidWeek,
    raidWeekMonday,
} from './raid-gen';
export type { RaidWeek, RaidResponse, RaidOverrideWeek } from './raid-gen';

// Seeded runs, phase 1 (pmd-online doc 87 §4.1 and §4.2): the Daily
// Descent's and the Weekly Trial's seed, segments, generator pin, the
// weekly preset table and the week's omen (doc 95 §1.3). Pure, keyed by the
// game day and week.
export {
    SEEDED_GENERATOR_PINS,
    SEEDED_RUN_FLOORS_BY_MODE,
    SEEDED_RUN_MAX_FLOORS,
    SEEDED_SEGMENT_FLOORS,
    SEEDED_WEEKLY_MODIFIERS,
    SEEDED_WEEKLY_SCHEDULE,
    seededGeneratorVersionFor,
    seededModifierForWeekKey,
    seededPresetForWeekKey,
    seededRunFor,
    seededSegmentAt,
    seededSegmentCount,
    seededWeekFor,
} from './seeded-gen';
export type {
    SeededContents,
    SeededGeneratorPin,
    SeededKitItem,
    SeededModifierId,
    SeededModifierRotation,
    SeededPresetMember,
    SeededRun,
    SeededRunMode,
    SeededSegment,
    SeededWeek,
    SeededWeeklyPreset,
} from './seeded-gen';

// Layout seeds (pmd-online doc 87 §9.2.2): the messages api-time HMACs under
// each generator version's salt, the digest → seed mapping, the oldest live
// version, `GET /pmd/seeds/layout`'s schemas and the golden vectors. No crypto
// here; api-time holds the key, as with the pseudonym.
export {
    LAYOUT_SALT_MESSAGE_PREFIX,
    LAYOUT_SEED_DOMAINS,
    LAYOUT_SEED_ERRORS,
    LAYOUT_SEED_ERROR_STATUS,
    LAYOUT_SEED_MAX,
    LAYOUT_SEED_MAX_GENERATOR,
    LAYOUT_SEED_MESSAGE_PREFIX,
    LAYOUT_SEED_MIN_GENERATOR,
    LayoutSaltUnconfiguredResponseSchema,
    LayoutSeedGeneratorRetiredResponseSchema,
    LayoutSeedQuerySchema,
    LayoutSeedResponseSchema,
    layoutSaltMessage,
    layoutSeedFromDigest,
    layoutSeedMessage,
    oldestLiveGeneratorVersion,
} from './layout-seed';
export type {
    LayoutSaltUnconfiguredResponse,
    LayoutSeedDomain,
    LayoutSeedErrorCode,
    LayoutSeedGeneratorRetiredResponse,
    LayoutSeedQuery,
    LayoutSeedResponse,
} from './layout-seed';
export { LAYOUT_SEED_VECTORS } from './layout-seed-vectors';
export type { LayoutSeedVector, LayoutSeedVectors } from './layout-seed-vectors';

// Seeded runs, phase 2 (pmd-online doc 87 §5.2, SR-4): recorded attempts,
// checkpoints under the pace rule, the end, and the server-held seed's
// release. The rules and the wire shapes; api-time holds the key and the rows.
export {
    EndSeededAttemptRequestSchema,
    OpenSeededAttemptRequestSchema,
    SEEDED_ATTEMPT_CONFIG,
    SEEDED_ATTEMPT_ERRORS,
    SEEDED_ATTEMPT_ERROR_CODES,
    SEEDED_ATTEMPT_ERROR_STATUS,
    SEEDED_ATTEMPT_MODES,
    SEEDED_ATTEMPT_OUTCOMES,
    SEEDED_BOARD_LIMITS,
    SEEDED_LIVE_GENERATOR_PATH,
    SEEDED_TEAM_VERDICTS,
    SeededAttemptKeySchema,
    SeededAttemptResultSchema,
    SeededAttemptTicketSchema,
    SeededBoardQuerySchema,
    SeededBoardResponseSchema,
    SeededBoardRowSchema,
    SeededBroughtSaveSchema,
    SeededCheckpointReceiptSchema,
    SeededCheckpointRequestSchema,
    SeededLiveGeneratorSchema,
    SeededReleaseSchema,
    SeededTeamVerdictSchema,
    SeededTodayResponseSchema,
} from './seeded-attempt';
export type {
    EndSeededAttemptRequest,
    OpenSeededAttemptRequest,
    SeededAttemptErrorCode,
    SeededAttemptMode,
    SeededAttemptOutcome,
    SeededAttemptResult,
    SeededAttemptTicket,
    SeededBoardQuery,
    SeededBoardResponse,
    SeededBoardRow,
    SeededBroughtSave,
    SeededCheckpointReceipt,
    SeededCheckpointRequest,
    SeededLiveGenerator,
    SeededRelease,
    SeededTeamVerdict,
    SeededTodayResponse,
} from './seeded-attempt';

// The one rewarded Weekly Trial attempt (pmd-online doc 87 §10, #7234): the
// reward table both sides read, the seal and reward helpers, the grant's wire
// and `GET /pmd/seeded/weekly-reward`'s. api-time grants and rolls the chest.
export {
    SEEDED_SEALS,
    SEEDED_TRIAL_DEPTH_BADGES,
    SEEDED_WEEKLY_REWARD,
    SEEDED_WEEKLY_REWARD_STATES,
    SeededRewardItemSchema,
    SeededSealSchema,
    SeededWeeklyRewardResponseSchema,
    SeededWeeklyRewardSchema,
    seededRewardFor,
    seededSealFor,
} from './seeded-reward';
export type {
    SeededRewardItem,
    SeededSeal,
    SeededSealReward,
    SeededSealRow,
    SeededTrialChestRow,
    SeededWeeklyReward,
    SeededWeeklyRewardResponse,
    SeededWeeklyRewardState,
    SeededWeeklyRewardTable,
} from './seeded-reward';

// Seeded runs, phase 3 (pmd-online doc 87 §5.3, SR-6): the input log a
// recorded attempt uploads with its end. Pure; the writer and the reader are
// the client's and api-time's one codec.
export {
    SEEDED_INPUT_LOG_LIMITS,
    SEEDED_INPUT_LOG_VERSION,
    SEEDED_LOG_ACTION_OPS,
    SEEDED_LOG_BAZAAR_STALLS,
    SEEDED_LOG_CHECKOUT_ANSWERS,
    SEEDED_LOG_DIRECTIONS,
    SEEDED_LOG_YES_NO_OPS,
    SeededInputLogSchema,
    SeededInputLogWriter,
    readSeededInputLog,
} from './seeded-input-log';
export type {
    SeededInputLog,
    SeededInputLogRead,
    SeededLogAction,
    SeededLogActionType,
    SeededLogBazaarStall,
    SeededLogCheckoutAnswer,
    SeededLogChoice,
    SeededLogDirection,
    SeededLogEntry,
    SeededLogYesNoPrompt,
} from './seeded-input-log';

// Seeded runs, phase 3 (pmd-online doc 87 §5.3, SR-7): the public weekly
// board, its review hold and Report, and the input log summarized for the
// admin review view.
export {
    SEEDED_PUBLIC_BOARD_LIMITS,
    SEEDED_PUBLIC_BOARD_MODES,
    SEEDED_REPORT_ERRORS,
    SEEDED_REPORT_LIMITS,
    SEEDED_REVIEW_STATES,
    SeededBoardReportRequestSchema,
    SeededPublicBoardQuerySchema,
    SeededPublicBoardResponseSchema,
    SeededPublicBoardRowSchema,
    summarizeSeededInputLog,
} from './seeded-public-board';
export type {
    SeededBoardReportRequest,
    SeededLogFloorSummary,
    SeededLogSummary,
    SeededPublicBoardMode,
    SeededPublicBoardQuery,
    SeededPublicBoardResponse,
    SeededPublicBoardRow,
    SeededReportErrorCode,
    SeededReviewState,
} from './seeded-public-board';

// The friend boards (pmd-online doc 64 §16.6): the board list, and the
// Colosseum's Daily Card result with the bound that refuses an impossible one.
export {
    COLOSSEUM_DAILY_ENDS,
    COLOSSEUM_DAILY_OUTCOMES,
    COLOSSEUM_DAILY_RULES,
    ColosseumDailyResultSchema,
    FRIEND_BOARDS,
    FRIEND_BOARD_ERRORS,
    FRIEND_BOARD_ERROR_CODES,
    FRIEND_BOARD_ERROR_STATUS,
    FRIEND_BOARD_IDS,
    FRIEND_BOARD_LIMITS,
    FriendBoardQuerySchema,
    FriendBoardResponseSchema,
    FriendBoardResultResponseSchema,
    FriendBoardRowSchema,
    colosseumDailyResultFits,
    colosseumDailyScore,
    friendBoardKeysOpen,
} from './friend-board';
export type {
    ColosseumDailyEnd,
    ColosseumDailyOutcome,
    ColosseumDailyResult,
    FriendBoardErrorCode,
    FriendBoardId,
    FriendBoardQuery,
    FriendBoardResponse,
    FriendBoardResultResponse,
    FriendBoardRow,
    FriendBoardRule,
    FriendBoardScore,
} from './friend-board';

// The café's Weekly Shift (pmd-online doc 45 §20, #6476): a finished shift's
// result, the week's best the server keeps and the friends board. The wire
// shapes and bounds; api-time holds the rows.
export {
    CAFE_WEEKLY_ERRORS,
    CAFE_WEEKLY_ERROR_CODES,
    CAFE_WEEKLY_ERROR_STATUS,
    CAFE_WEEKLY_LIMITS,
    CafeWeeklyBestSchema,
    CafeWeeklyBoardQuerySchema,
    CafeWeeklyBoardResponseSchema,
    CafeWeeklyBoardRowSchema,
    CafeWeeklyResultRequestSchema,
} from './cafe-weekly';
export type {
    CafeWeeklyBest,
    CafeWeeklyBoardQuery,
    CafeWeeklyBoardResponse,
    CafeWeeklyBoardRow,
    CafeWeeklyErrorCode,
    CafeWeeklyResultRequest,
} from './cafe-weekly';

// The lantern wall (pmd-online doc 92): the closed vocabulary, the wall's
// numbers and refusals, `GET /pmd/lanterns` and `PUT /pmd/lanterns/mine`'s
// shapes, and the save's own lantern. api-time holds the rows.
export {
    LANTERN_ERRORS,
    LANTERN_ERROR_CODES,
    LANTERN_WALL,
    LANTERN_WORDS,
    LANTERN_WORD_GROUPS,
    LANTERN_WORD_IDS,
    LANTERN_WORD_ID_MAX,
    LanternWallEntrySchema,
    LanternWallResponseSchema,
    LanternWordIdSchema,
    LanternWordSchema,
    MyLanternResponseSchema,
    MyLanternSchema,
    PutMyLanternRequestSchema,
    StoryLanternSchema,
    isLanternPending,
    isLanternWord,
    isWritableLanternWord,
    knownLanternWord,
    lanternWordDef,
    lanternWriteRefusal,
    parseLanternWall,
    writableLanternWords,
} from './lanterns';
export type {
    LanternErrorCode,
    LanternWall,
    LanternWallEntry,
    LanternWallResponse,
    LanternWord,
    LanternWordDef,
    LanternWordGroup,
    MyLantern,
    MyLanternResponse,
    PutMyLanternRequest,
    StoryLantern,
} from './lanterns';

export {
    ArrivedAsSchema,
    ChangeGenderRequestSchema,
    ChangeGenderResponseSchema,
    ClaimRaidRequestSchema,
    MintEggRequestSchema,
    MintPartnerRequestSchema,
    MintResponseSchema,
    MintStarterRequestSchema,
    NATURE_NEWCOMERS,
    NATURE_STARTERS,
    PARTNER_CANDIDATES,
    QUIZ_NATURES,
    RANK_TIER_RP,
    RAID_ERRORS,
    REGISTER_CONFIG,
    REGISTER_FORM_SWAPS,
    REGISTER_GENDER_ERRORS,
    REGISTER_SPECIES_DEX,
    REGISTER_SYNC_ERRORS,
    RegisterHolderSchema,
    RegisterMirrorSchema,
    RegisterOriginSchema,
    RegisterStatusSchema,
    RegisteredPokemonSchema,
    RegistryListFilterSchema,
    ReleaseResponseSchema,
    isPartnerCandidate,
    isStarterForNature,
    mirrorOf,
    rankTierForRp,
    registerDexNo,
    registerEvolution,
    registerFormChange,
    registerSpeciesChange,
} from './register';
export type {
    ArrivedAs,
    ChangeGenderRequest,
    ChangeGenderResponse,
    MintResponse,
    RaidErrorCode,
    RegisterGenderErrorCode,
    RegisterHolder,
    RegisterMirror,
    RegisterMirrorSource,
    RegisterOrigin,
    RegisterStatus,
    RegisteredPokemon,
    ReleaseResponse,
} from './register';
export { EVOLUTION_EDGES } from './evolution-edges.generated';
export type { EvolutionEdge } from './evolution-edges.generated';

// The unlock audit ledger (owner 2026-09-21). Detection and discoverability
// only — nothing here refuses a request or gates play; `checkUnlockLedger` is
// the pure replay the server re-runs over a user's ledger on every ingest.
export {
    PIT_BOSS_INTERVAL,
    PIT_MINI_BOSS_INTERVAL,
    PIT_REGISTERED_PRIZE_INTERVAL,
    UNLOCK_FLAG_REASONS,
    UNLOCK_KINDS,
    UNLOCK_LEDGER_CONFIG,
    FlaggedUnlockSchema,
    FlaggedUnlocksResponseSchema,
    RecordUnlocksRequestSchema,
    RecordUnlocksResponseSchema,
    PrizeSourceSchema,
    UnlockEventSchema,
    UnlockFlagReasonSchema,
    UnlockKindSchema,
    UnlockPrereqSnapshotSchema,
    UnlockRunRefSchema,
    checkUnlockLedger,
    isPitBossFloor,
    isPitMiniBossFloor,
    isPitRegisteredPrizeFloor,
} from './unlock-ledger';
export type {
    FlaggedUnlocksResponse,
    PrizeSource,
    RecordUnlocksRequest,
    RecordUnlocksResponse,
    UnlockEvent,
    UnlockFlagReason,
    UnlockKind,
    UnlockLedgerRow,
    UnlockPrereqSnapshot,
    UnlockRunRef,
    UnlockServerFacts,
    UnlockVerdict,
} from './unlock-ledger';

// Which dungeon each floor of the Pit wears (pmd-online doc 106 §5), by the
// rule and the game day a run keeps, and the vectors both halves are held to.
export {
    PIT_ORDER_DAILY,
    PIT_ORDER_FIXED,
    PIT_PACK_DUNGEONS,
    PIT_RESHUFFLED_DAYS,
    PIT_SEGMENT_FLOORS,
    PIT_WAITING_DUNGEONS,
    PIT_WAITING_FROM_FLOOR,
    pitDungeonOn,
    pitLapOrder,
} from './pit-order';
export type { PitRunOrder } from './pit-order';
export { PIT_ORDER_VECTORS } from './pit-order-vectors';
export type { PitFloorVector, PitLapVector, PitOrderVectors } from './pit-order-vectors';

export { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX, PageQuerySchema, pageOf } from './paging';
export type { Page, PageQuery } from './paging';

export {
    FLOWER_BOOST_MAX_MS,
    FLOWER_PLANTED_AT_MAX_MS,
    HOME_COORD_MAX,
    HOME_ELEVATION_MAX,
    HOME_LAYOUT_RULES_MAX,
    HOME_LIMITS,
    HomeDirectoryEntrySchema,
    HomeDirectoryPageSchema,
    HomePackSchema,
    HomePlacementSchema,
    HomeRoomSchema,
    HomeSurfaceSchema,
    HomeVisibilitySchema,
    HomeSpotsSchema,
    HomeYardSchema,
    MyHomeResponseSchema,
    MyPlayerCardSchema,
    DEFAULT_TEAM_NAME,
    UNFIT_NAME_KINDS,
    UnfitNameKindSchema,
    UnfitNameSchema,
    PLAYER_BADGES,
    PLAYER_BADGES_MAX,
    PlayerBadgeIdSchema,
    PlayerCardSchema,
    PmdHomeSchema,
    isPlayerBadge,
    PutHomeRequestSchema,
    VisitHomeResponseSchema,
} from './home';
export type {
    HomeDirectoryEntry,
    HomePack,
    HomeVisibility,
    HomeSpots,
    HomeYard,
    MyHomeResponse,
    MyPlayerCard,
    UnfitName,
    UnfitNameKind,
    PlayerBadge,
    PlayerCard,
    PmdHome,
    VisitHomeResponse,
} from './home';

export {
    EditWikiCommentSchema,
    PostWikiCommentSchema,
    WIKI_COMMENT_ERRORS,
    WIKI_COMMENT_ERROR_CODES,
    WIKI_COMMENT_LIMITS,
    WikiCommentBodySchema,
    WikiCommentListQuerySchema,
    WikiCommentPageQuerySchema,
    WikiCommentPageSchema,
    WikiCommentSchema,
    WikiTopicIdSchema,
} from './wiki';
export type {
    EditWikiCommentRequest,
    PostWikiCommentRequest,
    WikiComment,
    WikiCommentErrorCode,
    WikiCommentPage,
    WikiCommentPageQuery,
} from './wiki';

// Wiki votes (owner playtest 2026-11-15): thumbs up/down on wiki comments and
// patch notes. Routes and semantics are in the file header.
export {
    CastWikiVoteSchema,
    WIKI_VOTE_ERRORS,
    WIKI_VOTE_ERROR_CODES,
    WikiVoteTallySchema,
    WikiVoteValueSchema,
} from './wiki-votes';
export type {
    CastWikiVoteRequest,
    WikiVoteErrorCode,
    WikiVoteTally,
    WikiVoteValue,
} from './wiki-votes';

// Patch notes (owner 2026-09-23): a public mirror of the pmd-online repo's
// GitHub Releases, plus the game-version string a wiki comment remembers.
export {
    GameVersionSchema,
    PATCH_NONE,
    PATCH_NOTE_ERRORS,
    PATCH_NOTE_LIMITS,
    PatchNotePageQuerySchema,
    PatchNotePageSchema,
    PatchNoteSchema,
    PatchNoteSyncResultSchema,
    PatchNoteTagSchema,
} from './patch-notes';
export type {
    PatchNote,
    PatchNotePage,
    PatchNotePageQuery,
    PatchNoteSyncResult,
} from './patch-notes';

// Pseudonymous player names (owner 2026-09-22). The digest→name half of the
// derivation; api-time owns the HMAC that feeds it. No Google name reaches
// another player on any surface — see the file header.
export {
    PSEUDONYM_ADJECTIVES,
    PSEUDONYM_MESSAGE_PREFIX,
    PSEUDONYM_SPECIES,
    pseudonymFromDigest,
    pseudonymMessage,
} from './pseudonym';
export type { Pseudonym } from './pseudonym';

export { canonicalHash, canonicalJson, fromBase64, toBase64, toHex, utf8 } from './canonical-json';
export type { CanonicalValue } from './canonical-json';

export {
    ATTESTATION_TTL_MS,
    AttestationHolderSchema,
    AttestationPayloadSchema,
    AttestationRequestSchema,
    AttestationResponseSchema,
    AttestedPokemonSchema,
    PMD_REGISTRY_PUBLIC_KEY,
    attestationBytes,
    verifyAttestation,
} from './attestation';
export type {
    AttestationCheck,
    AttestationHolder,
    AttestationPayload,
    AttestationResponse,
    AttestedPokemon,
} from './attestation';

// Travelling Pokémon (brobot migration plan §3–§4): the player-facing
// transfer routes and the brobot internal contract they are built on.
export {
    BrobotActiveGameSchema,
    BrobotDepartRequestSchema,
    BrobotPokemonListResponseSchema,
    BrobotPokemonResponseSchema,
    BrobotPokemonSchema,
    BrobotReturnRequestSchema,
    TRANSFER_CONFIG,
    TRANSFER_ERRORS,
    TransferBlockedReasonSchema,
    TransferDirectionSchema,
    TransferResponseSchema,
    TravellingListResponseSchema,
    TravellingPokemonSchema,
    TravellingStateSchema,
    pmdLevelFor,
    pmdXpForLevel,
} from './transfer';
export type {
    BrobotDepartRequest,
    BrobotPokemon,
    BrobotReturnRequest,
    TransferBlockedReason,
    TransferDirection,
    TransferResponse,
    TravellingListResponse,
    TravellingPokemon,
    TravellingState,
} from './transfer';

// The species catalogue every travel adapter resolves through: dex 1..1025,
// generated from the pinned @pkmn/dex. Lookups index lazily; keep them out of
// hot paths.
export { SPECIES_CATALOG, SPECIES_CATALOG_VERSION } from './species-catalog.generated';
export type { SpeciesCatalogEntry } from './species-catalog.generated';
export {
    findSpecies,
    isForwardEvolution,
    speciesById,
    speciesByName,
    toShowdownId,
} from './species-catalog';
// The wiki's discussion topics (#7235): every move and ability a player can
// meet, generated from the pinned @pkmn/dex, each one Discord forum post made
// on demand by POST /pmd/wiki/discuss/{kind}/{id}.
export { DISCUSSION_TOPICS, DISCUSSION_TOPICS_VERSION } from './discussion-topics.generated';
export type { DiscussionTopicEntry, DiscussionTopicKind } from './discussion-topics.generated';
export {
    DISCUSSION_POSTS_PER_HOUR,
    DISCUSSION_TOPIC_COUNT,
    DISCUSSION_TOPIC_ERRORS,
    DISCUSSION_TOPIC_KEY_MAX,
    DISCUSSION_TOPIC_KINDS,
    discussionTopicKey,
    findDiscussionTopic,
} from './discussion-topics';
export type { DiscussionTopic } from './discussion-topics';
// Cobblemon form ↔ species catalogue (parent #2973): the id the Minecraft mod
// sends, the entry it travels as, and the form a catalogue entry comes back as.
export {
    CATALOGUE_COBBLEMON_FORMS,
    COBBLEMON_FORMS,
    COBBLEMON_FORMS_VERSION,
} from './cobblemon-forms.generated';
export type {
    CatalogueFormMatch,
    CatalogueFormTarget,
    CobblemonAspectForme,
    CobblemonForm,
    CobblemonFormBucket,
} from './cobblemon-forms.generated';
export { catalogueToCobblemon, cobblemonForm, cobblemonToCatalogue } from './cobblemon-forms';
export type {
    CobblemonFormOptions,
    CobblemonGender,
    CobblemonToCatalogue,
} from './cobblemon-forms';

// The travel model (owner requirement 2): one core per Pokémon, a leg per
// game, `depart` and `arrive` the only ways the core moves. travel.ts states
// the per-field rules.
export { EvSpreadSchema, IvSpreadSchema, STAT_KEYS, STAT_LIMITS, zeroStats } from './travel-stats';
export type { StatKey, StatSpread } from './travel-stats';
export {
    MinecraftTravelStateSchema,
    PmdTravelStateSchema,
    TRAVEL_CONFIG,
    TRAVEL_GAMES,
    TRAVEL_REFUSALS,
    TravelCoreSchema,
    TravelGameSchema,
    TravelOriginalFormSchema,
    TravelRecordSchema,
    arrive,
    brobotReturnRequest,
    depart,
    departFromPmd,
    minecraftDisplayedAs,
    newTravelRecord,
    seededMinecraftIvs,
    travelArrivedAs,
    upgradeTravelRecord,
} from './travel';
export type {
    ArriveOptions,
    BrobotArrival,
    MinecraftArrival,
    MinecraftTravelState,
    PmdTravelState,
    TravelArrivals,
    TravelCore,
    TravelGame,
    TravelNatives,
    TravelOriginalForm,
    TravelRecord,
    TravelRefusal,
    TravelRefusalCode,
    TravelResult,
} from './travel';

// What a Pokémon passes when it leaves PMD (pmd-online doc 100 §4.5): the
// moves and the level that travel, and the day's sends.
export {
    TRAVEL_RULES,
    isTravelLegendary,
    minecraftTravelLevel,
    travelLearnableMoves,
    travelMoves,
} from './travel-rules';

// Minecraft (Cobblemon) travel: the player-facing routes and the signed
// server-to-api-time wire (`minecraft-travel-v1`).
export {
    MINECRAFT_TRAVEL_DEFAULT_BALL,
    MINECRAFT_TRAVEL_ERRORS,
    MINECRAFT_TRAVEL_HEADERS,
    MINECRAFT_TRAVEL_LIMITS,
    MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS,
    MINECRAFT_TRAVEL_PATHS,
    MINECRAFT_TRAVEL_SIGNATURE_VERSION,
    MINECRAFT_TRAVEL_SIGNED_METHOD,
    MINECRAFT_TRAVEL_SIGNING_PATTERNS,
    MinecraftClaimDeliveriesRequestSchema,
    MinecraftClaimDeliveriesResponseSchema,
    MinecraftConfirmDeliveryRequestSchema,
    MinecraftConfirmDeliveryResponseSchema,
    MinecraftDeliveryApplySchema,
    MinecraftDeliveryRefusalSchema,
    MinecraftDeliverySchema,
    MinecraftDepositRefusalSchema,
    MinecraftDepositRequestSchema,
    MinecraftDepositResponseSchema,
    MinecraftFreshApplySchema,
    MinecraftNativeSchema,
    MinecraftPokemonSummarySchema,
    MinecraftReleaseRequestSchema,
    MinecraftReleaseResponseSchema,
    MinecraftTravelActionSchema,
    MinecraftTravelListResponseSchema,
    MinecraftTravelResponseSchema,
    MinecraftTravellerSchema,
    MinecraftTravellerStateSchema,
    minecraftTravelSigningString,
} from './minecraft-travel';
export type {
    MinecraftClaimDeliveriesRequest,
    MinecraftClaimDeliveriesResponse,
    MinecraftConfirmDeliveryRequest,
    MinecraftConfirmDeliveryResponse,
    MinecraftDelivery,
    MinecraftDeliveryApply,
    MinecraftDepositRefusal,
    MinecraftDepositRequest,
    MinecraftDepositResponse,
    MinecraftFreshApply,
    MinecraftNative,
    MinecraftPokemonSummary,
    MinecraftReleaseRequest,
    MinecraftReleaseResponse,
    MinecraftTravelAction,
    MinecraftTravelListResponse,
    MinecraftTravelPath,
    MinecraftTravelResponse,
    MinecraftTraveller,
    MinecraftTravellerState,
    MinecraftTravelSigningFields,
} from './minecraft-travel';
// Its test vectors, published in api-time's OpenAPI document by libs/contracts.
export { minecraftTravelVectors } from './minecraft-travel-vectors';
export type { MinecraftTravelVector } from './minecraft-travel-vectors';

// The weekly raid shared with Minecraft (#4967): the signed clear report
// (`minecraft-raid-v1`) and the public hub's shape. The clear's route is
// `src/http/pmd-minecraft-raid/routes.ts`.
export {
    MINECRAFT_RAID_ERRORS,
    MINECRAFT_RAID_HEADERS,
    MINECRAFT_RAID_LIMITS,
    MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_RAID_NONCE_RETENTION_SECONDS,
    MINECRAFT_RAID_PATHS,
    MINECRAFT_RAID_SIGNATURE_VERSION,
    MINECRAFT_RAID_SIGNED_METHOD,
    MINECRAFT_RAID_SIGNING_PATTERNS,
    MinecraftRaidClearPlayerSchema,
    MinecraftRaidClearRequestSchema,
    MinecraftRaidClearResponseSchema,
    MinecraftRaidClearResultSchema,
    MinecraftRaidPrizeSchema,
    MinecraftRaidResponseSchema,
    MinecraftRaidWeekViewSchema,
    minecraftRaidSigningString,
} from './minecraft-raid';
export type {
    MinecraftRaidClearPlayer,
    MinecraftRaidClearRequest,
    MinecraftRaidClearResponse,
    MinecraftRaidClearResult,
    MinecraftRaidErrorCode,
    MinecraftRaidPath,
    MinecraftRaidPrize,
    MinecraftRaidResponse,
    MinecraftRaidSigningFields,
    MinecraftRaidWeekView,
} from './minecraft-raid';
// Its test vectors, which the Minecraft mod's own test signs.
export { minecraftRaidVectors } from './minecraft-raid-vectors';
export type { MinecraftRaidVector } from './minecraft-raid-vectors';

// A player's cosmetic nudge (pmd-online parent #7316): the rules and the
// tokens that ride the look string, in the save and in presence alike.
export {
    ACCESSORY_FIT_FACINGS,
    ACCESSORY_FIT_MAX_TOKENS,
    ACCESSORY_FIT_REACH,
    ACCESSORY_FIT_RULES,
    ACCESSORY_FIT_SLOTS,
    DEFAULT_ACCESSORY_SLOT_FIT,
    accessoryFitForFacing,
    formatAccessoryFitTokens,
    isDefaultAccessorySlotFit,
    normalizeAccessorySlotFit,
    parseAccessoryFitTokens,
} from './accessory-fit';
export type {
    AccessoryFit,
    AccessoryFitFacing,
    AccessoryFitLayer,
    AccessoryFitRange,
    AccessoryFitReach,
    AccessoryFitSlot,
    AccessoryNudge,
    AccessorySlotFit,
} from './accessory-fit';

// The Zosma world wire (pmd-online doc 50 §13): the one contract between
// `apps/pmd-world` and the client's `WorldRoom`. Envelopes and bounds, plus a
// per-key shape bound on presence values (audit WORLD-04); payload content
// stays with the client's `parse*`.
export {
    CAFE_DEFAULT_SETTINGS,
    CAFE_DISH_RE,
    CAFE_LIMITS,
    CAFE_ORDER_STATES,
    CAFE_ROOM,
    CAFE_STATUSES,
    CAFE_THEME_RE,
    CAFE_TIMING_MS,
    CafeDishIdSchema,
    CafeHeadChefSchema,
    CafeNameSchema,
    CafeOrderIdSchema,
    CafeOrderSchema,
    CafeOrderStateSchema,
    CafeSettingsSchema,
    CafeStatusSchema,
    CafeThemeIdSchema,
    WORLD_ACCESSORIES_RE,
    WORLD_ACTIONS,
    WORLD_ACTION_NAME_MAX_BYTES,
    WORLD_AWAY_RE,
    WORLD_BADGE_RE,
    WORLD_CAPACITY_DEFAULT,
    WORLD_CAPACITY_MAX,
    WORLD_CARD_TOKEN_AUDIENCE,
    WORLD_CARD_TOKEN_MAX_CHARS,
    WORLD_CARD_TOKEN_TTL_S,
    WORLD_CHAT_KINDS_DEFAULT,
    WORLD_CHAT_TEXT_MAX_CHARS,
    WORLD_CLOSE_CODES,
    WORLD_DM_KINDS,
    WORLD_DM_REFUSALS,
    WORLD_FRIENDS_FRAME_MAX_BYTES,
    WORLD_FRIENDS_TOKEN_AUDIENCE,
    WORLD_FRIENDS_TOKEN_MAX_CHARS,
    WORLD_FRIENDS_TOKEN_TTL_S,
    WORLD_GUILD_AROUND_MAX,
    WORLD_GUILD_MARK_KEY,
    WORLD_GUILD_MARK_TOKEN_AUDIENCE,
    WORLD_GUILD_MARK_TOKEN_TTL_S,
    WORLD_GUILD_PLACES,
    WORLD_GUILD_REFUSALS,
    WORLD_HELLO_TIMEOUT_MS,
    WORLD_MAX_FRAME_BYTES,
    WORLD_NAMES_DEFAULT,
    WORLD_NOTICE_KINDS,
    WORLD_PARTY_TAG_RE,
    WORLD_PAYLOAD_LIMITS,
    WORLD_PRESENCE_DIRS,
    WORLD_PRESENCE_KEYS,
    WORLD_PRESENCE_LIMITS,
    WORLD_PRESENCE_LOCATIONS,
    WORLD_PRESENCE_VALUE_SCHEMAS,
    WORLD_PROTOCOL_VERSION,
    WORLD_PUBLIC_ROOMS,
    WORLD_RECENT_CHAT_MAX,
    WORLD_REGION_IDS,
    WORLD_REGION_ROOMS,
    WORLD_RECENT_CHAT_MAX_AGE_MS,
    WORLD_REPORT_WINDOW_MS,
    WORLD_RESTART_NOTICE_MAX_MS,
    WORLD_SOCKET_MAX_PAYLOAD_BYTES,
    WORLD_SPECIES_RE,
    WORLD_TICKET_CLOCK_LEEWAY_S,
    WORLD_TOWN_FORME_RE,
    WORLD_TOWN_MEGA_RE,
    WORLD_TOWN_ROOMS,
    WORLD_TICK_MS,
    WORLD_UNKNOWN_BYE_REASON,
    WORLD_UNKNOWN_REFUSE_REASON,
    SUPPORTED_WORLD_PROTOCOL_VERSIONS,
    WorldAccountIdSchema,
    WorldActionNameSchema,
    WorldAwaySchema,
    WorldByeFrameSchema,
    WorldByeReasonSchema,
    WorldCafeClientFrameSchema,
    WorldCafeServerFrameSchema,
    WorldCardClientFrameSchema,
    WorldCardServerFrameSchema,
    WorldCardTokenClaimsSchema,
    WorldCardTokenSchema,
    WorldChatKindSchema,
    WorldClientFrameSchema,
    WorldClientMsgFrameSchema,
    WorldDirectoryEntrySchema,
    WorldDirectorySchema,
    WorldDmClientFrameSchema,
    WorldDmPayloadSchema,
    WorldDmRefusalSchema,
    WorldDmReplyFrameSchema,
    WorldDmServerFrameSchema,
    WorldFriendsClientFrameSchema,
    WorldFriendsOnlineFrameSchema,
    WorldFriendsTokenClaimsSchema,
    WorldFriendsTokenSchema,
    WorldGuildAroundFrameSchema,
    WorldGuildClientFrameSchema,
    WorldGuildMarkTokenClaimsSchema,
    WorldGuildMateSchema,
    WorldGuildPlaceSchema,
    WorldGuildRefusalSchema,
    WorldGuildReplyFrameSchema,
    WorldGuildServerFrameSchema,
    WorldHelloFrameSchema,
    WorldIdSchema,
    WorldNoticeFrameSchema,
    WorldPartyTagSchema,
    WorldPayloadSchema,
    WorldPeerEntrySchema,
    WorldPeerIdSchema,
    WorldPeersFrameSchema,
    WorldPopulationSchema,
    WorldRecentFrameSchema,
    WorldRecentLineSchema,
    WorldRefuseFrameSchema,
    WorldRefuseReasonSchema,
    WorldRelayKindSchema,
    WorldReportFrameSchema,
    WorldRoomFrameSchema,
    WorldRoomKeySchema,
    WorldRosterEntrySchema,
    WorldRosterFrameSchema,
    WorldServerFrameSchema,
    WorldServerMsgFrameSchema,
    WorldStateFrameSchema,
    WorldTickFrameSchema,
    WorldTicketClaimsSchema,
    WorldWelcomeFrameSchema,
    isWorldPresenceValue,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from './world';
export type {
    CafeOrder,
    CafeOrderState,
    CafeSettings,
    CafeStatus,
    WorldActionSpec,
    WorldByeReason,
    WorldCafeClientFrame,
    WorldCafeServerFrame,
    WorldCardServerFrame,
    WorldCardTokenClaims,
    WorldChatKind,
    WorldClientFrame,
    WorldDirectory,
    WorldDirectoryEntry,
    WorldDmClientFrame,
    WorldDmRefusal,
    WorldDmReplyFrame,
    WorldDmServerFrame,
    WorldFriendsClientFrame,
    WorldFriendsOnlineFrame,
    WorldFriendsTokenClaims,
    WorldGuildAroundFrame,
    WorldGuildClientFrame,
    WorldGuildMarkTokenClaims,
    WorldGuildMate,
    WorldGuildPlace,
    WorldGuildRefusal,
    WorldGuildReplyFrame,
    WorldGuildServerFrame,
    WorldNoticeFrame,
    WorldPayload,
    WorldPhase,
    WorldPopulation,
    WorldPresenceKey,
    WorldRecentFrame,
    WorldRecentLine,
    WorldRefuseReason,
    WorldRelayKind,
    WorldReportFrame,
    WorldRegionId,
    WorldRegionRoom,
    WorldRoomKey,
    WorldRosterEntry,
    WorldServerFrame,
    WorldTicketClaims,
} from './world';

// The relay's own HTTP routes (`GET /worlds`, `/population`, `/health`,
// `/version`) as route definitions (@singularity/http-contract), and the
// bodies of the two probes. libs/contracts builds pmd-world's OpenAPI
// document from them; the relay's served-routes spec holds it to them.
export {
    WORLD_GUILD_MARK_BODY_MAX_BYTES,
    WorldGuildMarkUpdateSchema,
    WorldHealthSchema,
    WorldHealthWorldSchema,
    WorldHttpErrorSchema,
    WorldVersionSchema,
    getWorldDirectoryRoute,
    getWorldHealthRoute,
    getWorldPopulationRoute,
    getWorldVersionRoute,
    updateWorldGuildMarkRoute,
    worldHttpRoutes,
} from './world-http';
export type { WorldGuildMarkUpdate, WorldHealth, WorldVersion } from './world-http';

// The chat word filter, shared by the client and the world relay (audit WORLD-03).
export { CHAT_FILTER_GLYPHS, CHAT_FILTERED_WORDS, filterChatText } from './chat-filter';

// The world ticket api-time issues; its claims are WorldTicketClaimsSchema above.
// The friends token likewise (Friends chat, doc 84): WorldFriendsTokenClaimsSchema.
export { WorldFriendsTokenResponseSchema, WorldTicketRequestSchema, WorldTicketResponseSchema } from './world-ticket';
export type { WorldFriendsTokenResponse, WorldTicketRequest } from './world-ticket';

// The player's online standing (anti-cheat): consent to the online-play
// notice, admin notices, bans, restrictions, and the refusals the world ticket answers.
export {
    INFRACTION_LEVELS,
    InfractionLevelSchema,
    ONLINE_CONSENT_VERSION,
    ONLINE_STANDING_ERRORS,
    OnlineBanSchema,
    OnlineConsentRequestSchema,
    OnlineConsentSchema,
    OnlineConsentVersionSchema,
    OnlineRestrictionSchema,
    OnlineStandingSchema,
    PLAYER_NOTICE_LIMITS,
    PlayerNoticeChangeSchema,
    PlayerNoticeSchema,
    hasCurrentOnlineConsent,
    noticeMustAcknowledge,
    orderPlayerNotices,
} from './online-standing';
export type {
    InfractionLevel,
    OnlineBan,
    OnlineConsent,
    OnlineConsentRequest,
    OnlineRestriction,
    OnlineStanding,
    OnlineStandingError,
    PlayerNotice,
    PlayerNoticeChange,
} from './online-standing';

// A world stranger's player card, through the relay's card token (#4541).
export {
    PlayerProfileStatsSchema,
    WORLD_PLAYER_RELATIONS,
    WorldPlayerCardRequestSchema,
    WorldPlayerCardResponseSchema,
    WorldPlayerRelationSchema,
    WorldPlayerWalkerSchema,
} from './world-card';
export type {
    PlayerProfileStats,
    WorldPlayerCardRequest,
    WorldPlayerCardResponse,
    WorldPlayerRelation,
    WorldPlayerWalker,
} from './world-card';

// Reporting a world stranger to the operator, through the relay's card token (#5820).
export {
    PLAYER_REPORT_ERROR_CODES,
    PLAYER_REPORT_LIMITS,
    PLAYER_REPORT_REASONS,
    PlayerReportReasonSchema,
    PlayerReportRequestSchema,
} from './player-report';
export type { PlayerReportReason, PlayerReportRequest } from './player-report';

// A player-chosen display name in place of the pseudonym (owner, 2026-12-06).
export {
    BIDI_CONTROLS,
    PLAYER_NAME_ERROR_CODES,
    PLAYER_NAME_LIMITS,
    PLAYER_NAME_PROBLEMS,
    PlayerNameProblemSchema,
    PlayerNameResponseSchema,
    SetPlayerNameRequestSchema,
    checkPlayerName,
    normalizePlayerName,
} from './player-name';
export type { PlayerNameCheck, PlayerNameProblem, PlayerNameResponse, SetPlayerNameRequest } from './player-name';

// The in-game bug report (#6342): a player's report, filed by api-time as a fleet ticket.
export {
    BUG_REPORT_ERROR_CODES,
    BUG_REPORT_KINDS,
    BUG_REPORT_LIMITS,
    BugReportDiagnosticsSchema,
    BugReportKindSchema,
    BugReportRequestSchema,
    BugReportResponseSchema,
    scrubReportText,
} from './bug-report';
export type { BugReportDiagnostics, BugReportKind, BugReportRequest, BugReportResponse } from './bug-report';
// Its connection section (#6942): the player's multiplayer links, anonymised.
export {
    BUG_REPORT_APPLIED_CANDIDATE_TYPES,
    BUG_REPORT_ATTEMPT_INTENTS,
    BUG_REPORT_ATTEMPT_STATES,
    BUG_REPORT_CANDIDATE_TYPES,
    BUG_REPORT_CONNECTION_LIMITS,
    BUG_REPORT_CONNECTION_ROLES,
    BUG_REPORT_ENGINE_STATES,
    BUG_REPORT_GATHERING_STATES,
    BUG_REPORT_ICE_ROUTES,
    BUG_REPORT_ICE_STATES,
    BUG_REPORT_JOIN_FAILURES,
    BUG_REPORT_LINK_DEGRADED_KINDS,
    BUG_REPORT_LINK_DROP_CAUSES,
    BUG_REPORT_LOCATIONS,
    BUG_REPORT_LOG_DIRS,
    BUG_REPORT_LOG_ROOMS,
    BUG_REPORT_PARTY_TAG,
    BUG_REPORT_PEER_ALIAS,
    BUG_REPORT_PEER_CONNECTION_STATES,
    BUG_REPORT_REJOIN_OUTCOME,
    BUG_REPORT_REJOIN_STATUSES,
    BUG_REPORT_RELAY_PROTOCOLS,
    BUG_REPORT_RELAY_SOCKET_STATES,
    BUG_REPORT_SIGNALLING_STATES,
    BUG_REPORT_STATS_STATES,
    BUG_REPORT_TRANSITION_KINDS,
    BUG_REPORT_TRANSPORT_PROTOCOLS,
    BUG_REPORT_TURN_ACCOUNTS,
    BUG_REPORT_TURN_OUTCOMES,
    BUG_REPORT_WORLD_REASONS,
    BUG_REPORT_WORLD_STATES,
    BUG_REPORT_WORLD_UNAVAILABLE,
    BugReportConnectionSchema,
} from './bug-report-connection';
export type {
    BugReportAppliedCandidateType,
    BugReportAttempt,
    BugReportAttemptConnection,
    BugReportAttemptIntent,
    BugReportAttemptState,
    BugReportCandidateType,
    BugReportConnection,
    BugReportConnectionLink,
    BugReportConnectionRole,
    BugReportConnectivity,
    BugReportEngineState,
    BugReportGatheringState,
    BugReportHealth,
    BugReportIceRoute,
    BugReportIceState,
    BugReportJoinFailure,
    BugReportLinkDegradedKind,
    BugReportLinkDropCause,
    BugReportLocation,
    BugReportLogDir,
    BugReportLogRoom,
    BugReportPeerConnectionState,
    BugReportRecentEvent,
    BugReportRejoinStatus,
    BugReportRelayProtocol,
    BugReportRelaySocketState,
    BugReportRound,
    BugReportSignallingState,
    BugReportStatsState,
    BugReportTransitionKind,
    BugReportTransportProtocol,
    BugReportTurnAccount,
    BugReportTurnOutcome,
    BugReportWorld,
    BugReportWorldReason,
    BugReportWorldState,
} from './bug-report-connection';

// PMD's public population: the anonymous presence heartbeat and install
// writes, and `GET /pmd/population`'s counts (api-time's population module).
export {
    InstallRequestSchema,
    PopulationResponseSchema,
    PresenceHeartbeatRequestSchema,
} from './population';
export type { InstallRequest, PopulationResponse, PresenceHeartbeatRequest } from './population';

// Player numbers: how a finished run or minigame went, sent once from town.
export {
    PLAY_HIT_CAUSES,
    PLAY_ITEMS,
    PLAY_MINIGAMES,
    PLAY_MINIGAME_ENDS,
    PLAY_NAME_OTHER,
    PLAY_NUMBERS_LIMITS,
    PLAY_RUN_ENDS,
    PLAY_RUN_MODES,
    PLAY_SPECIAL_RUNS,
    PLAY_TRAPS,
    PlayMinigameEndSchema,
    PlayMinigameMessageSchema,
    PlayMinigameSchema,
    PlayNumbersRequestSchema,
    PlayRunEndSchema,
    PlayRunMessageSchema,
    PlayRunModeSchema,
    parsePlayMessage,
} from './play-numbers';
export type {
    PlayMessage,
    PlayMinigame,
    PlayMinigameEnd,
    PlayMinigameMessage,
    PlayNumbersRequest,
    PlayRunEnd,
    PlayRunMessage,
    PlayRunMode,
} from './play-numbers';

// The server notice and release the presence heartbeat's 204 carries as
// headers: a coming restart, update or maintenance, and the API's build.
export {
    SERVER_NOTICE_HEADER,
    SERVER_NOTICE_HEADER_MAX,
    SERVER_RELEASE_HEADER,
    ServerNoticeKindSchema,
    ServerNoticeSchema,
    ServerReleaseSchema,
    formatServerNoticeHeader,
    parseServerNoticeHeader,
} from './server-notice';
export type { ServerNotice, ServerNoticeKind, ServerRelease } from './server-notice';

// Short-lived TURN credentials for the client's P2P sessions (pmd-online
// doc 52 §2.4, #1230).
export { TURN_UNCONFIGURED_CODE, TurnCredentialsSchema } from './turn';
export type { TurnCredentials } from './turn';

// Whether the signed-in player may open the Dev tools (ticket #4453):
// `GET /pmd/dev-tools`, a boolean and nothing else about their roles.
export { DevToolsAccessSchema } from './dev-tools';
export type { DevToolsAccess } from './dev-tools';

// Account friends and friend-plot deeds (doc 19 §4 / doc 22 §6.4), and blocks (doc 84).
export {
    BLOCK_LIMITS,
    BlockWorldPlayerSchema,
    BlockedPlayerSchema,
    BlocksResponseSchema,
    FRIEND_LIMITS,
    FRIEND_ERROR_CODES,
    FriendSchema,
    FriendRequestSchema,
    FriendsResponseSchema,
    FriendRequestsResponseSchema,
    SendFriendRequestSchema,
    SendWorldFriendRequestSchema,
} from './friends';
export type {
    BlockWorldPlayer,
    BlockedPlayer,
    BlocksResponse,
    Friend,
    FriendRequest,
    FriendsResponse,
    FriendRequestsResponse,
    FriendErrorCode,
} from './friends';

// Player guilds, phase 1: the Guild Roll (doc 87 §6).
export {
    CollectGuildNightRewardRequestSchema,
    CollectGuildNightRewardResponseSchema,
    FoundGuildRequestSchema,
    GUILD_CHAT_SETTING,
    GUILD_EMBLEM_COLORS,
    GUILD_EMBLEM_SHAPES,
    GUILD_EMBLEM_SYMBOLS,
    GUILD_ERROR_CODES,
    GUILD_LAMPS,
    GUILD_LAMP_DEEDS,
    GUILD_LAST_ONLINE,
    GUILD_LIMITS,
    GUILD_NIGHT,
    GUILD_NIGHT_ACTIVITIES,
    GUILD_NIGHT_REWARD,
    GUILD_NIGHT_REWARD_STATES,
    GUILD_PLACEHOLDER_TAG,
    GUILD_REQUEST_KINDS,
    GUILD_ROLES,
    GUILD_TIMERS,
    GuildBadgeCountSchema,
    GuildBookPageSchema,
    GuildBookQuerySchema,
    GuildCardSchema,
    GuildDeclineRequestSchema,
    GuildEmblemColorSchema,
    GuildEmblemSchema,
    GuildEmblemShapeSchema,
    GuildEmblemSymbolSchema,
    GuildHomeSchema,
    GuildHomesResponseSchema,
    GuildIdSchema,
    GuildInviteRequestSchema,
    GuildLampDeedSchema,
    GuildLampRowSchema,
    GuildLampSchema,
    GuildMemberSchema,
    GuildMembershipSchema,
    GuildNameSchema,
    GuildNightActivitySchema,
    GuildNightBoardSchema,
    GuildNightComingRequestSchema,
    GuildNightPartRequestSchema,
    GuildNightRewardSchema,
    GuildNightRewardStateSchema,
    GuildNightSchema,
    GuildPennantSchema,
    GuildRequestKindSchema,
    GuildRequestSchema,
    GuildRoleSchema,
    GuildRollPageSchema,
    GuildSettingsSchema,
    GuildStatsSchema,
    GuildSummarySchema,
    GuildTagSchema,
    MyGuildCardSchema,
    MyGuildMemberSchema,
    MyGuildResponseSchema,
    RenameGuildRequestSchema,
    SetGuildMarkRequestSchema,
    SetGuildNightRequestSchema,
    UpdateGuildSettingsRequestSchema,
    guildNameKey,
    guildNightRewardWeek,
    guildNightRewardWindow,
    guildPlaceholderName,
    isGuildNameAllowed,
} from './guilds';
export type {
    CollectGuildNightRewardRequest,
    CollectGuildNightRewardResponse,
    FoundGuildRequest,
    GuildBadgeCount,
    GuildBookPage,
    GuildBookQuery,
    GuildCard,
    GuildDeclineRequest,
    GuildEmblem,
    GuildEmblemColor,
    GuildEmblemShape,
    GuildEmblemSymbol,
    GuildErrorCode,
    GuildHome,
    GuildHomesResponse,
    GuildInviteRequest,
    GuildLamp,
    GuildLampDeed,
    GuildLampRow,
    GuildMember,
    GuildMembership,
    GuildNight,
    GuildNightActivity,
    GuildNightBoard,
    GuildNightComingRequest,
    GuildNightPartRequest,
    GuildNightReward,
    GuildNightRewardState,
    GuildNightRewardWindow,
    GuildPennant,
    GuildRequest,
    GuildRequestKind,
    GuildRole,
    GuildRollPage,
    GuildSettings,
    GuildStats,
    GuildSummary,
    MyGuildCard,
    MyGuildMember,
    MyGuildResponse,
    RenameGuildRequest,
    SetGuildMarkRequest,
    SetGuildNightRequest,
    UpdateGuildSettingsRequest,
} from './guilds';
// The mark a member wears (doc 102 §4, idea 5): the guild on the player card, and presence `gm`.
export {
    GuildMarkSchema,
    TownGuildMarkSchema,
    WORLD_GUILD_MARK_RE,
    WorldGuildMarkSchema,
    decodeTownGuildMark,
    encodeTownGuildMark,
} from './guild-mark';
export type { GuildMark, TownGuildMark } from './guild-mark';
export {
    FRIEND_PLOT_CONFIG,
    FRIEND_PLOT_ERROR_CODES,
    FriendPlotSlotSchema,
    FriendPlotSchema,
    FriendPlotsResponseSchema,
    PutFriendPlotLayoutRequestSchema,
    SetPlotPermissionRequestSchema,
    MyDeedsResponseSchema,
} from './home';
export type {
    FriendPlot,
    FriendPlotsResponse,
    PutFriendPlotLayoutRequest,
    MyDeedsResponse,
    FriendPlotErrorCode,
} from './home';

export { RESCUE_GIFT_ITEM_IDS, isRescueGiftItemId } from './rescue-gift-items.generated';
export { EXCLUSIVE_ITEM_IDS } from './exclusive-items.generated';
export {
    ACQUISITION_CATALOG,
    ACQUISITION_CATALOG_VERSION,
    acquisitionDungeon,
    acquisitionSpecies,
    isAcquisitionPoolMember,
} from './acquisition-catalog.generated';
export type {
    AcquisitionBoss,
    AcquisitionCatalog,
    AcquisitionCoatOdds,
    AcquisitionDungeon,
    AcquisitionGender,
    AcquisitionPoolEntry,
    AcquisitionSpecies,
    AcquisitionStoryDescent,
} from './acquisition-catalog.generated';

// Wild-recruit acquisition protocol v1 (pmd-online doc 28 §3.1).
export {
    ACQUISITION_PROTOCOL_VERSION,
    ACQUISITION_SOURCES,
    RUN_ENTRY_KINDS,
    ACQUISITION_CONFIG,
    ACQUISITION_LIMITS,
    ACQUISITION_ERRORS,
    ACQUISITION_ERROR_CODES,
    AcquisitionSourceSchema,
    RunEntryKindSchema,
    AcquisitionRunKeySchema,
    AcquisitionSlotKeySchema,
    AcquisitionKeySchema,
    AcquisitionCatalogVersionSchema,
    OpenAcquisitionRunRequestSchema,
    AcquisitionRunGrantSchema,
    AcquisitionRunParamsSchema,
    ReserveAcquisitionSlotRequestSchema,
    AcquisitionSlotGrantSchema,
    RedeemAcquisitionRequestSchema,
    RedeemAcquisitionResponseSchema,
    AcquisitionCatalogMismatchRefusalSchema,
    CURRENT_ACQUISITION_CATALOG,
    namedAcquisitionCatalog,
    acquisitionDungeonIn,
    acquisitionSpeciesIn,
    isAcquisitionPoolMemberIn,
    acquisitionEligibility,
    acquisitionEligibilityIn,
    // Run numbers, receipts and registering after a run.
    REGISTRATION_CONFIG,
    REGISTRATION_ERRORS,
    REGISTRATION_ERROR_CODES,
    RECEIPT_KINDS,
    RunNumberKeySchema,
    RunNumberRequestSchema,
    RunNumberSchema,
    ReceiptKeySchema,
    ReceiptKindSchema,
    RecruitReceiptKindSchema,
    ReceiptRequestItemSchema,
    RequestReceiptsRequestSchema,
    RecruitReceiptSchema,
    ReceiptResultSchema,
    RequestReceiptsResponseSchema,
    RegistrationPlacesSchema,
    ReceiptPageSchema,
    RegisterReceiptsRequestSchema,
    RegisterReceiptResultSchema,
    RegisterReceiptsResponseSchema,
    acquisitionBossIn,
    acquisitionBossOnFloorIn,
    acquisitionPitBossIn,
    acquisitionCoatOdds,
} from './acquisition';
export type {
    AcquisitionErrorCode,
    RunEntryKind,
    OpenAcquisitionRunRequest,
    AcquisitionRunGrant,
    ReserveAcquisitionSlotRequest,
    AcquisitionSlotGrant,
    RedeemAcquisitionRequest,
    AcquisitionEligibilityQuery,
    AcquisitionEligibility,
    AcquisitionCatalogMismatchRefusal,
    NamedAcquisitionCatalog,
    RegistrationErrorCode,
    RunNumberRequest,
    RunNumber,
    ReceiptKind,
    RecruitReceiptKind,
    ReceiptRequestItem,
    RequestReceiptsRequest,
    RecruitReceipt,
    ReceiptResult,
    RequestReceiptsResponse,
    RegistrationPlaces,
    ReceiptPage,
    RegisterReceiptsRequest,
    RegisterReceiptResult,
    RegisterReceiptsResponse,
} from './acquisition';

// The game's two coat formulas, and the vectors both halves are held to.
export { COAT_NUMBER_MAX, bossCoatRoll, isShinyRoll, wildCoatRoll } from './coat-roll';
export type { CoatRun } from './coat-roll';
export { COAT_ROLL_VECTORS } from './coat-roll-vectors';
export type { BossCoatVector, CoatRollVectors, WildCoatVector } from './coat-roll-vectors';

// The shortcuts of a long rescue (pmd-online doc 105 §4): which stairs have
// one, how far it goes, and the most a rescue can skip in all.
export {
    RESCUE_SHORTCUTS,
    rescueShortcutChance,
    rescueShortcutLanding,
    rescueShortcutLength,
    rescueShortcutMaxSkipped,
    rescueShortcuts,
} from './rescue-shortcuts';
export type { RescueShortcut, ShortcutRescue, ShortcutRunState } from './rescue-shortcuts';
export { RESCUE_SHORTCUT_VECTORS } from './rescue-shortcuts-vectors';
export type {
    RescueShortcutVectors,
    RescueShortcutsVector,
    ShortcutLengthVector,
} from './rescue-shortcuts-vectors';

// Per-locale translation staleness: the manifest pmd-online's i18n
// maintenance script and api-time's admin translation endpoints both keep.
// The one implementation; nothing else may re-implement any of it.
export {
    TRANSLATION_KEY_RE,
    TRANSLATION_KEY_SEGMENT_RE,
    TRANSLATION_SOURCE_LOCALE,
    TRANSLATION_HASH_ALGORITHM,
    DEFAULT_TRANSLATION_LOCALES,
    TranslationKeySchema,
    TranslationStateSchema,
    TranslationStateError,
    flattenPack,
    unflattenPack,
    sourceHash,
    keyState,
    emptyTranslationState,
    parseTranslationState,
    reconcileState,
    markCaughtUp,
    applyEdits,
    serializePack,
    serializeState,
} from './translation-state';
export type {
    TranslationPack,
    FlatPack,
    TranslationPacks,
    TranslationState,
    TranslationKeyState,
    TranslationStateChange,
    TranslationEdit,
} from './translation-state';

// Story-script suggestions (#5818, owner 2026-12-06): a player's proposed
// wording for one line of the game's text, queued for the owner's review.
export {
    STORY_SUGGESTION_ERRORS,
    STORY_SUGGESTION_ERROR_CODES,
    STORY_SUGGESTION_LIMITS,
    STORY_SUGGESTION_LOCALES,
    STORY_SUGGESTION_OUTDATED_REASONS,
    STORY_SUGGESTION_STATUSES,
    OwnStorySuggestionPageSchema,
    OwnStorySuggestionSchema,
    StorySuggestionKeySchema,
    StorySuggestionLocaleSchema,
    StorySuggestionNoteSchema,
    StorySuggestionOutdatedReasonSchema,
    StorySuggestionSchema,
    StorySuggestionStatusSchema,
    StorySuggestionTextSchema,
    SubmitStorySuggestionSchema,
    storySuggestionNewMarkup,
} from './story-suggestions';
export type {
    OwnStorySuggestion,
    OwnStorySuggestionPage,
    StorySuggestion,
    StorySuggestionErrorCode,
    StorySuggestionLocale,
    StorySuggestionOutdatedReason,
    StorySuggestionStatus,
    SubmitStorySuggestionRequest,
} from './story-suggestions';

// Scene packs (pmd-online doc 90 §1, §7; PS-0): a player's own story as one
// versioned file, read alike by the game, a party and a future server.
export {
    SCENE_PACK_ARRIVALS,
    SCENE_PACK_BLOCK_KINDS,
    SCENE_PACK_DIRECTIONS,
    SCENE_PACK_DIRECTION_KINDS,
    SCENE_PACK_FILE_FORMAT,
    SCENE_PACK_FILE_VERSION,
    SCENE_PACK_FORMAT,
    SCENE_PACK_LIGHTS,
    SCENE_PACK_LIMITS,
    SCENE_PACK_PLACEHOLDERS,
    SCENE_PACK_REFUSALS,
    SCENE_PACK_RESERVED_CAST_IDS,
    SCENE_PACK_VERSION,
    ScenePackActSchema,
    ScenePackArtPointSchema,
    ScenePackBlockSchema,
    ScenePackCastMemberSchema,
    ScenePackConditionSchema,
    ScenePackFileSchema,
    ScenePackIdSchema,
    ScenePackImageSlotSchema,
    ScenePackKeySchema,
    ScenePackLangSchema,
    ScenePackLineTextSchema,
    ScenePackNameTextSchema,
    ScenePackPlaceSchema,
    ScenePackPremiseSchema,
    ScenePackSceneSchema,
    ScenePackSchema,
    ScenePackSpeakerSchema,
    ScenePackStageSchema,
    checkScenePack,
    migrateScenePack,
    readScenePack,
    scenePackBytes,
    scenePackHash,
} from './scene-pack';
export type {
    ScenePack,
    ScenePackAct,
    ScenePackBlock,
    ScenePackCastMember,
    ScenePackCheck,
    ScenePackCondition,
    ScenePackDirection,
    ScenePackFile,
    ScenePackImageSlot,
    ScenePackMigration,
    ScenePackOption,
    ScenePackPremise,
    ScenePackRead,
    ScenePackRefusal,
    ScenePackScene,
    ScenePackSpeaker,
    ScenePackText,
} from './scene-pack';
