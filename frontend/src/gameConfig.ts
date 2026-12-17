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
  market: {
    startingCurrency: 1000, // Starting fake-currency wallet.
    currencyName: "coins", // Shown next to amounts.
    cardsPerRow: 5, // Cards displayed in each market row.
    rows: [
      // Rows run from cheapest at the top to most expensive at the bottom.
      // priceShare sets the row price; tier ranges prefer board tiers.
      { priceShare: 0.10, tierMin: 33, tierMax: 39 },
      { priceShare: 0.20, tierMin: 26, tierMax: 33 },
      { priceShare: 0.30, tierMin: 19, tierMax: 26 },
      { priceShare: 0.40, tierMin: 12, tierMax: 19 },
      { priceShare: 0.50, tierMin: 1, tierMax: 12 },
    ],
    minPoolSize: 10, // Widen a row's tier range until at least this many unused cards qualify.
    revealPointsBeforePurchase: false, // Reveal tier and points while the round is in progress.
    highscoresKept: 5, // Maximum number of session high-score entries.
  },
  versus: {
    lives: 5, // Starting lives for a run.
    equalPairChance: 0.15, // Chance of a round selecting two cards from the same tier.
    scoreMode: "roundsSurvived", // "roundsSurvived" or "correctGuesses".
    highscoresKept: 5, // Maximum number of session high-score entries.
    showSeed: true, // Hide seed UI and seedless high scores when false.
    defaultMode: "balanced", // "balanced" (some equal-tier pairs, no repeats) or "shuffle" (pure random, cards can repeat).
  },
  dice: {
    picks: 3, // How many cards the player chooses per game.
    rollMs: 1200, // Length of the roll animation (and sound).
    highscoresKept: 3, // Session high-score entries shown for the current mode and die.
    flyMs: 1700, // The chosen card grows, then flies down into your list.
    revealMs: 250, // Pause after the card has landed before the next pick starts.
  },
} as const;
