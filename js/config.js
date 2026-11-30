// LongDrive — central configuration.
// Every tunable number lives here so balancing never means hunting
// through the code. Gameplay values are added in Stage 3.

export const CONFIG = Object.freeze({
  version: '0.1.3',

  loop: Object.freeze({
    stepHz: 60,          // fixed simulation rate (updates per second)
    maxFrameSec: 0.25,   // longest gap we simulate after a stall/tab switch
    maxStepsPerFrame: 8, // safety cap so a slow device never spirals
  }),

  render: Object.freeze({
    maxDpr: 3,           // iPhone 15 is 3x; lower to 2 if profiling demands it
  }),

  lanes: Object.freeze({
    count: 3,            // the original three-lane concept — do not change
  }),

  input: Object.freeze({
    // Swipe recognition (CSS pixels / milliseconds).
    swipeMinPx: 22,          // horizontal travel that commits a lane change
    swipeDominance: 1.2,     // |dx| must exceed |dy| × this to count as horizontal
    tapMaxPx: 10,            // movement allowed for a press to still be a tap
    tapMaxMs: 300,           // duration allowed for a press to still be a tap
    // Lane-change buffer for quick successive swipes.
    laneBufferSize: 2,       // max queued lane changes
    laneBufferTtlMs: 220,    // queued changes older than this are discarded
  }),

  storage: Object.freeze({
    key: 'longdrive.save',
    schemaVersion: 1,
  }),
});
