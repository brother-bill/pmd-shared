/** Structural view of the existing browser hook; never imports the game. */
export interface TestApiWindow {
    __pmdTestApi: {
        completeQuiz(nature: string, species: string): unknown;
        markStoryBeat(name: string): unknown;
        assetUrl(path: string): string;
        currentScene(): string | null;
        chatBubbleCount(): number | null;
        openRoad(name: string): unknown;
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
