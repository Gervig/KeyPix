export const gameConfig = {
  comboPicker: {
    turnAttempts: 5,
    timedDurationSeconds: 20,
    selectionsAllowed: 3,
    cardsToChoose: 24,
  },
  mazeRun: {
    gridSize: 9,
    movesPerAttempt: 5,
    attemptsPerSeed: 4,
  },
} as const;
