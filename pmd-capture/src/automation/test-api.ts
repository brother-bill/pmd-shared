/** Structural view of the existing browser hook; never imports the game. */
export interface TestApiWindow {
    __pmdTestApi: {
        completeQuiz(nature: string, species: string): unknown;
        markStoryBeat(name: string): unknown;
        assetUrl(path: string): string;
        currentScene(): string | null;
        chatBubbleCount(): number | null;
        openRoad(name: string): unknown;
        /** The square's station table and whether its walk-up prompt is built; null off the square. */
        hubStations(): { promptReady: boolean } | null;
        /** Open a district station through the scene's own handler; false when no district is live. */
        openDistrictStation(station: string): Promise<boolean>;
        pinNextRunSeed(seed: number): unknown;
        enterDungeon(id: string): boolean;
        playerPromptReady(): boolean;
        /** The leader is at an open action prompt (absent on older builds). */
        playerPromptOpen?(): boolean;
        /**
         * Why the prompt is or is not open (absent on older builds). Only
         * `engine.stage` is read here; the rest is reported as it comes.
         */
        turnDiagnostics?(): { engine?: { stage?: { label: string; ms: number } } | null } | null;
        dungeonState(): {
            dungeonActive: boolean;
            phase: string;
            turnNumber: number;
            player: { position: { x: number; y: number } } | null;
        };
    };
}
