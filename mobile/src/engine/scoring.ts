// LongDrive — score: whole metres driven + near-miss bonuses of
// base × (combo + 1); the combo ends if no near miss lands within the
// window; capped at maxCombo. Port of js/game/scoring.js.
export interface ScoringCfg { pointsPerMetre: number; nearMissBase: number; comboWindowSec: number; maxCombo: number }
export interface Scoring {
  distancePoints: number; bonus: number; combo: number; comboTimer: number; nearMisses: number; bestCombo: number;
  readonly score: number;
  reset(): void;
  update(dt: number, metres: number): void;
  nearMiss(): number;
}

export function createScoring(scfg: ScoringCfg): Scoring {
  const s: Scoring = {
    distancePoints: 0, bonus: 0, combo: 0, comboTimer: 0, nearMisses: 0, bestCombo: 0,
    get score() { return Math.floor(s.distancePoints) + s.bonus; },
    reset() {
      s.distancePoints = 0; s.bonus = 0; s.combo = 0; s.comboTimer = 0; s.nearMisses = 0; s.bestCombo = 0;
    },
    update(dt, metres) {
      s.distancePoints += metres * scfg.pointsPerMetre;
      if (s.comboTimer > 0) {
        s.comboTimer -= dt;
        if (s.comboTimer <= 0) { s.comboTimer = 0; s.combo = 0; }
      }
    },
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
