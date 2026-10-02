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
        dungeonState(): {
            dungeonActive: boolean;
            phase: string;
            turnNumber: number;
            player: { position: { x: number; y: number } } | null;
        };
    };
}
