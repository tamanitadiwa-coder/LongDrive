// The phone save: browser-compatible checksum, defensive loading,
// distance-based unlocks, unknown fields kept, fallback to the backup.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyUnlocks, checksum, defaults, loadSave, normalise, recordAbandoned, recordRun, seal, syncGhostCapacity, unlockByDistance, unseal, writeSave } from '../src/persistence/save';

describe('save', () => {
  test('checksum is identical to the browser game (js/core/storage.js)', () => {
    // reference value computed with the browser game's own checksum()
    expect(checksum('{"best":1234,"x":"LongDrive"}')).toBe('9f646f81');
  });

  test('seal / unseal round-trip and detect damage', () => {
    const text = seal({ a: 1, b: 'x' });
    expect(JSON.parse(unseal(text))).toEqual({ a: 1, b: 'x' });
    expect(() => unseal(text.replace('"x"', '"y"'))).toThrow();
  });

  test('a new save owns only the Arrow and Arctic White', () => {
    const d = defaults();
    expect(d.version).toBe(4);
    expect(d.garage.selected).toBe('coupe');
    expect(Object.entries(d.garage.owned).filter(([, v]) => v).map(([k]) => k)).toEqual(['coupe']);
    expect(Object.entries(d.garage.paints).filter(([, v]) => v).map(([k]) => k)).toEqual(['white']);
  });

  test('cars and paints unlock by career distance (browser thresholds)', () => {
    const d = defaults();
    d.career.distance = 61_000; // 61 km
    applyUnlocks(d);
    expect(d.garage.owned).toMatchObject({ coupe: true, veloce: true, furia: true, atlas: false, kestrel: false });
    expect(d.garage.paints).toMatchObject({ white: true, glacier: true, red: true, black: true, graphite: true, silver: true, violet: true, midnight: false });
  });

  test('loading never trusts the stored shape', () => {
    const d = normalise({ best: -5, career: { distance: 'lots', ghostCapacity: 9 }, garage: { selected: 'kestrel', owned: { kestrel: 'yes' }, paint: { coupe: 'gold' } } });
    expect(d.best).toBe(0);
    expect(d.career.distance).toBe(0);
    expect(d.career.ghostCapacity).toBe(3);
    expect(d.garage.selected).toBe('coupe');      // kestrel isn't owned
    expect(d.garage.paint.coupe).toBe('white');   // gold isn't unlocked
  });

  test('fields from a newer save are kept', () => {
    const d = normalise({ ...defaults(), player: { handle: 'Night_Rider', status: 'verified' }, ledger: { abc1: {} } });
    expect((d as Record<string, unknown>).player).toEqual({ handle: 'Night_Rider', status: 'verified' });
    expect((d as Record<string, unknown>).ledger).toEqual({ abc1: {} });
  });

  test('a damaged main copy falls back to the backup', async () => {
    const d = defaults();
    d.career.distance = 25_000;
    await writeSave(d);
    await AsyncStorage.setItem('longdrive.save', '{"broken');
    const back = await loadSave();
    expect(back.career.distance).toBe(25_000);
    expect(back.garage.owned.veloce).toBe(true);
  });

  test('a finished run is recorded once (browser rules: best, records, career)', () => {
    const d = defaults();
    const run = { runId: 'mabc-1', score: 4321, distance: 2500, nearMisses: 7, bestCombo: 4 };
    expect(recordRun(d, run)).toEqual({ isBest: true, duplicate: false });
    expect(recordRun(d, run)).toEqual({ isBest: false, duplicate: true });
    expect(d.stats.runs).toBe(1);
    expect(d.career.distance).toBe(2500);
    expect(d.career.score).toBe(4321);
    expect(d.best).toBe(4321);
    expect(d.records).toEqual({ bestDistance: 2500, bestNearMisses: 7 });
    expect(d.stats.bestCombo).toBe(4);
  });

  test('a run left from the pause menu adds distance only, once', () => {
    const d = defaults();
    expect(recordAbandoned(d, 'mabc-2', 900)).toBe(true);
    expect(recordAbandoned(d, 'mabc-2', 900)).toBe(false);
    expect(d.career.distance).toBe(900);
    expect(d.stats.runs).toBe(0);
    expect(d.best).toBe(0);
  });

  test('Ghost storage grows with career score (10,000 → 2, 30,000 → 3) and never shrinks', () => {
    const d = defaults();
    expect(syncGhostCapacity(d)).toBe(1);
    d.career.score = 10_000;
    expect(syncGhostCapacity(d)).toBe(2);
    d.career.score = 30_000;
    expect(syncGhostCapacity(d)).toBe(3);
    d.career.score = 0;
    expect(syncGhostCapacity(d)).toBe(3);
  });

  test('a newly unlocked car starts in its own paint when that paint is unlocked', () => {
    const d = defaults();
    d.career.distance = 20_000; // Veloce (20 km) and Racing Red (10 km)
    const fresh = unlockByDistance(d);
    expect(fresh.cars).toEqual(['veloce']);
    expect(fresh.paints).toEqual(['glacier', 'red', 'black']);
    expect(d.garage.paint.veloce).toBe('red');
  });
});
