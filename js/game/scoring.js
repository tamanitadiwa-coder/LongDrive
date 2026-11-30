// LongDrive — scoring: distance, near misses and combos.
//
// Score = metres driven + near-miss bonuses.
// A near miss is worth base × (combo + 1); landing another one within the
// combo window raises the combo, missing the window resets it.

export function createScoring(scfg) {
  const s = {
    distancePoints: 0,
    bonus: 0,
    combo: 0,
    comboTimer: 0,
    nearMisses: 0,
    bestCombo: 0,
    get score() {
      return Math.floor(s.distancePoints) + s.bonus;
    },
    reset() {
      s.distancePoints = 0;
      s.bonus = 0;
      s.combo = 0;
      s.comboTimer = 0;
      s.nearMisses = 0;
      s.bestCombo = 0;
    },
    update(dt, metres) {
      s.distancePoints += metres * scfg.pointsPerMetre;
      if (s.comboTimer > 0) {
        s.comboTimer -= dt;
        if (s.comboTimer <= 0) {
          s.comboTimer = 0;
          s.combo = 0;
        }
      }
    },
    /** Registers a near miss and returns the points awarded. */
    nearMiss() {
      s.combo = s.comboTimer > 0 ? Math.min(scfg.maxCombo, s.combo + 1) : 1;
      s.comboTimer = scfg.comboWindowSec;
      if (s.combo > s.bestCombo) s.bestCombo = s.combo;
      s.nearMisses++;
      const pts = scfg.nearMissBase * (s.combo + 1);
      s.bonus += pts;
      return pts;
    },
  };
  return s;
}
