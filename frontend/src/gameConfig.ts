export const gameConfig = {
  comboPicker: {
    turnAttempts: 5,
    timedDurationSeconds: 20,
    selectionsAllowed: 3,
    cardsToChoose: 24,
  },
  mazeRun: {
    ringOverlap: 0.15, // Balanced mode: how far (as a share of all cards) each ring may reach into its neighbours' cards.
    gridSize: 9,
    movesPerAttempt: 5,
    attemptsPerSeed: 4,
    attemptColors: ["#4363d8", "#e6194B", "#ffe119", "#3cb44b"], // Line colour of finished attempt 1, 2, 3, ... (repeats if there are more attempts than colours).
    attemptLineOpacity: 0.45, // 0-1: how faint the finished attempt lines are drawn over the cards.
  },
  market: {
    startingCurrency: 1000, // Starting fake-currency wallet.
    currencyName: "coins", // Shown next to amounts.
    cardsPerRow: 5, // Cards displayed in each market row.
    rows: [
      // Rows run from cheapest at the top to most expensive at the bottom.
      // A card is worth 40 - tier points. Prices rise with the same pace as a row's middle value (about 0.06 points per
      // coin), and the tier ranges are wide and overlap, so every row holds both bargains and overpriced cards.
      // Higher rows are NOT automatically better value: the best basket mixes cards from several rows.
      { priceShare: 0.10, tierMin: 32, tierMax: 39 },
      { priceShare: 0.20, tierMin: 24, tierMax: 37 },
      { priceShare: 0.30, tierMin: 16, tierMax: 34 },
      { priceShare: 0.40, tierMin: 9, tierMax: 30 },
      { priceShare: 0.50, tierMin: 1, tierMax: 24 },
    ],
    minPoolSize: 10, // Widen a row's tier range until at least this many unused cards qualify.
    revealPointsBeforePurchase: false, // Reveal tier and points while the round is in progress.
    highscoresKept: 5, // Maximum number of session high-score entries.
    minCards: 2, // A purchase needs at least this many cards.
    // Score multiplier by number of cards: first value is for minCards cards (2), then 3, 4, ... The last value is used
    // for any bigger basket. Derived with `npx vite-node scripts/marketBalance.ts`, which plays many markets as an
    // experienced player and evens out the average best score per basket size: baskets of 3-4 cards already score about
    // 6% more than 2, but 5, 6 and 7 cards (the most 1000 coins can buy) fall behind, so they get a bonus.
    cardMultipliers: [1, 1, 1.02, 1.06, 1.12, 1.23],
  },
  versus: {
    lives: 5, // Starting lives for a run.
    equalPairChance: 0.15, // Chance of a round selecting two cards from the same tier.
    scoreMode: "roundsSurvived", // "roundsSurvived" or "correctGuesses".
    highscoresKept: 5, // Maximum number of session high-score entries, kept separately for each mode.
    showSeed: true, // Hide seed UI and seedless high scores when false.
    defaultMode: "balanced", // "balanced" (some equal-tier pairs, no repeats) or "shuffle" (pure random, cards can repeat).
    timed: {
      durationMs: 20000, // Length of a timed run. Pairs are completely random (seeded); wrong guesses cost nothing but time.
      lowTimeMs: 5000, // The clock turns red when this little time is left.
      equalPoints: 2, // Points for correctly spotting an equal pair (every other correct guess is 1 point).
      // Anti button-mashing. Inputs faster than minReactionMs are ignored. The last windowSize valid guesses are kept;
      // when their average reaction is under fastAverageMs AND accuracy is at or below maxAccuracy, input freezes for
      // lockoutMs ("Slow down!") and the window starts over. A missed equal pair counts as two misses.
      minReactionMs: 190,
      windowSize: 8,
      fastAverageMs: 400,
      maxAccuracy: 0.5,
      lockoutMs: 1800,
    },
  },
  dice: {
    picks: 3, // How many cards the player chooses per game.
    rollMs: 1200, // Length of the roll animation (and sound).
    highscoresKept: 3, // Session high-score entries shown for the current mode and die.
    flyMs: 1700, // The chosen card grows, then flies down into your list.
    revealMs: 250, // Pause after the card has landed before the next pick starts.
  },
} as const;
