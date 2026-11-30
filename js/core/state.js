// LongDrive — game state machine.
//
// The game is always in exactly one of these states. Only the listed
// transitions are allowed, so impossible situations (e.g. pausing a
// finished run) can never happen.

export const STATES = Object.freeze({
  BOOT: 'boot',
  READY: 'ready',
  PLAYING: 'playing',
  PAUSED: 'paused',
  GAME_OVER: 'gameOver',
});

const ALLOWED = Object.freeze({
  boot: ['ready'],
  ready: ['playing'],
  playing: ['paused', 'gameOver'],
  paused: ['playing', 'ready'],
  gameOver: ['ready', 'playing'],
});

export function createStateMachine(initial = STATES.BOOT) {
  let current = initial;
  let enteredAt = performance.now();
  const listeners = new Set();

  return {
    get current() {
      return current;
    },
    get enteredAt() {
      return enteredAt;
    },
    is(state) {
      return current === state;
    },
    can(next) {
      return ALLOWED[current].includes(next);
    },
    /** Returns true if the transition happened. */
    go(next) {
      if (!ALLOWED[current].includes(next)) {
        console.warn(`[state] blocked transition ${current} → ${next}`);
        return false;
      }
      const prev = current;
      current = next;
      enteredAt = performance.now();
      listeners.forEach((fn) => fn(next, prev));
      return true;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
