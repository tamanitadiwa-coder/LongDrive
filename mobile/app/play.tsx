// LongDrive — the game. The browser game's simulation (ported and checked
// step for step), drawn with Skia: traffic, strict near misses, the combo
// score, Ghost, crashes, and the run recorded into your career (distance
// unlocks cars and paints, career score unlocks Ghost storage).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { GameCanvas } from '../src/render/GameCanvas';
import { createGame, type RunResult } from '../src/engine/game';
import { createLaneQueue } from '../src/input/lanes';
import { useSwipe } from '../src/input/useSwipe';
import { useSave } from '../src/persistence/SaveProvider';
import { recordAbandoned, recordRun, syncGhostCapacity, unlockByDistance } from '../src/persistence/save';
import { CARS, PAINTS, selectedLook, km } from '../src/garage/catalog';
import { fire, haptics } from '../src/haptics';
import { GhostButton, type GhostView } from '../src/ui/GhostButton';
import { PerfMeter } from '../src/ui/PerfMeter';
import { MenuButton } from '../src/ui/controls';
import { caps, colors, fonts } from '../src/ui/theme';

interface Hud { score: number; combo: number; ghost: GhostView }
interface Over { result: RunResult; best: number; isBest: boolean; newCars: string[]; newPaints: string[]; capacityUp: number | null }

export default function Play() {
  useKeepAwake();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data, update } = useSave();
  const look = selectedLook(data);
  const lanes = useRef(createLaneQueue()).current;
  const game = useMemo(() => createGame(), []);
  const [paused, setPaused] = useState(false);
  const [over, setOver] = useState<Over | null>(null);
  const [hint, setHint] = useState(true);
  const [popup, setPopup] = useState<{ id: number; text: string } | null>(null);
  const [hud, setHud] = useState<Hud>({ score: 0, combo: 0, ghost: { charges: 0, capacity: 1, energy: 0, need: 3, active: false, left: 0, relock: false } });
  const dataRef = useRef(data);
  dataRef.current = data;

  const start = useCallback(() => {
    const d = dataRef.current;
    if (!game.built) game.attract(7);
    game.setGhostCapacity(d ? Math.min(3, d.career.ghostCapacity) : 1);
    lanes.clear();
    game.startRun();
    setOver(null);
    setPaused(false);
  }, [game, lanes]);

  const started = useRef(false);
  const onReady = useCallback(() => { if (!started.current) { started.current = true; start(); } }, [start]);

  // game events → feedback and the career
  useEffect(() => {
    let pop = 0;
    game.hooks.steer = (_dir, moved) => fire(moved ? 'lane' : 'bump');
    game.hooks.nearMiss = (pts, combo) => {
      fire('near');
      setPopup({ id: ++pop, text: combo > 1 ? `+${pts}  ×${combo}` : `+${pts}  Near miss` });
    };
    game.hooks.ghost = (e) => { if (e === 'charge') fire('charge'); else if (e === 'start') fire('ghost'); };
    game.hooks.crash = () => fire('crash');
    game.hooks.over = (result) => {
      fire('over');
      let out: Over | null = null;
      update((d) => {
        const prevCap = d.career.ghostCapacity;
        const rec = recordRun(d, { runId: result.runId, score: result.score, distance: result.distance, nearMisses: result.nearMisses, bestCombo: result.bestCombo });
        const cap = syncGhostCapacity(d);
        const fresh = unlockByDistance(d);
        out = {
          result, best: d.best, isBest: rec.isBest && !rec.duplicate,
          newCars: fresh.cars.map((id) => CARS.find((c) => c.id === id)?.name ?? id),
          newPaints: fresh.paints.map((id) => PAINTS[id].name),
          capacityUp: !rec.duplicate && cap > prevCap ? cap : null,
        };
      });
      setTimeout(() => {
        if (out) { setOver(out); if (out.newCars.length || out.newPaints.length) setTimeout(() => fire('unlock'), 700); }
      }, 0);
    };
    return () => { game.hooks.steer = game.hooks.nearMiss = game.hooks.ghost = game.hooks.crash = game.hooks.over = null; };
  }, [game, update]);

  // a run left from the pause menu still counts its distance for the garage (never its score)
  const leave = useCallback((then: () => void) => {
    if (game.mode === 'run') {
      const id = game.runStamp, dist = Math.max(0, Math.floor(game.dist - game.runStartDist));
      update((d) => { recordAbandoned(d, id, dist); });
    }
    then();
  }, [game, update]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (over) { router.back(); return true; }
      setPaused((p) => !p);
      return true;
    });
    const app = AppState.addEventListener('change', (s) => { if (s !== 'active' && game.mode === 'run') setPaused(true); });
    const h = setTimeout(() => setHint(false), 3200);
    return () => { sub.remove(); app.remove(); clearTimeout(h); };
  }, [over, router, game]);

  const last = useRef(0);
  const onFrame = useCallback(() => {
    const now = Date.now();
    if (now - last.current < 90) return;
    last.current = now;
    const gh = game.ghost;
    setHud({
      score: game.scoring.score,
      combo: game.scoring.combo,
      ghost: { charges: gh.charges, capacity: gh.capacity, energy: gh.energy, need: gh.need, active: gh.active, left: gh.active ? Math.max(0, gh.left) / 1.8 : 0, relock: gh.relock > 0 },
    });
  }, [game]);

  const onLane = useCallback((dir: 'left' | 'right') => { if (!paused && game.mode === 'run') lanes.push(dir); }, [lanes, paused, game]);
  const touch = useSwipe(onLane);
  const best = Math.max(data?.best ?? 0, hud.score);

  return (
    <View style={styles.root}>
      <GameCanvas game={game} lanes={lanes} carId={look.car.id} paintHex={look.hex} paused={paused} onReady={onReady} onFrame={onFrame} />
      <View style={StyleSheet.absoluteFill} {...touch} />

      <View style={[styles.top, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="Pause" hitSlop={14} onPress={() => { haptics.tick(); setPaused(true); }} style={styles.pauseBtn}>
          <View style={styles.bar} /><View style={styles.bar} />
        </Pressable>
        <View style={styles.scoreBox} pointerEvents="none">
          <Text style={styles.score}>{hud.score.toLocaleString()}</Text>
          <Text style={styles.best}>Best {best.toLocaleString()}</Text>
        </View>
        <View style={styles.comboBox} pointerEvents="none">
          {hud.combo > 1 && <><Text style={styles.combo}>×{hud.combo}</Text><Text style={styles.comboLabel}>Combo</Text></>}
        </View>
      </View>

      <PerfMeter top={insets.top + 58} />

      {popup && !over && (
        <Animated.Text key={popup.id} entering={FadeIn.duration(120)} exiting={FadeOut.duration(500)} style={[styles.popup, { top: insets.top + 96 }]} pointerEvents="none">
          {popup.text}
        </Animated.Text>
      )}

      {hint && !over && (
        <Animated.View exiting={FadeOut.duration(400)} style={[styles.hint, { bottom: insets.bottom + 140 }]} pointerEvents="none">
          <Text style={styles.hintText}>Swipe left or right</Text>
        </Animated.View>
      )}

      {!over && (
        <View style={[styles.ghost, { bottom: insets.bottom + 28 }]} pointerEvents="box-none">
          <GhostButton g={hud.ghost} onPress={() => { if (!paused) game.activateGhost(); }} />
        </View>
      )}

      {paused && !over && (
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>Paused</Text>
          <View style={styles.sheetBtns}>
            <MenuButton label="Resume" primary onPress={() => setPaused(false)} />
            <MenuButton label="Restart" onPress={() => leave(start)} />
            <MenuButton label="Main menu" onPress={() => leave(() => router.back())} />
          </View>
        </View>
      )}

      {over && (
        <Animated.View entering={FadeIn.duration(300)} style={styles.sheet}>
          <Text style={styles.eyebrow}>Crashed</Text>
          <Text style={styles.final}>{over.result.score.toLocaleString()}</Text>
          {over.isBest && <Text style={styles.tag}>New best</Text>}
          <View style={styles.stats}>
            <Stat label="Best" value={over.best.toLocaleString()} />
            <Stat label="Distance" value={`${km(over.result.distance)} km`} />
            <Stat label="Near misses" value={String(over.result.nearMisses)} />
            <Stat label="Top combo" value={over.result.bestCombo > 1 ? `×${over.result.bestCombo}` : '—'} />
          </View>
          {over.capacityUp && <Text style={styles.unlock}>Ghost storage now holds {over.capacityUp}</Text>}
          {over.newCars.length > 0 && <Text style={styles.unlock}>New in your garage: {over.newCars.join(', ')}</Text>}
          {over.newPaints.length > 0 && <Text style={styles.unlock}>New paint: {over.newPaints.join(', ')}</Text>}
          <Text style={styles.local}>Saved on this phone. World ranking from the app arrives with name + PIN sign-in.</Text>
          <View style={styles.sheetBtns}>
            <MenuButton label="Restart" primary onPress={start} />
            <MenuButton label="Main menu" onPress={() => router.back()} />
          </View>
        </Animated.View>
      )}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  top: { position: 'absolute', left: 16, right: 16, top: 0, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  pauseBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(8,13,24,0.7)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  bar: { width: 3, height: 13, backgroundColor: colors.white, borderRadius: 1 },
  scoreBox: { alignItems: 'center', flex: 1 },
  score: { fontFamily: fonts.wordmark, fontSize: 34, color: colors.white },
  best: { ...caps(9, 0.28), color: colors.silver },
  comboBox: { width: 42 + 20, alignItems: 'flex-end' },
  combo: { fontFamily: fonts.wordmark, fontSize: 26, color: colors.lime },
  comboLabel: { ...caps(8, 0.3), color: colors.silver },
  popup: { position: 'absolute', alignSelf: 'center', ...caps(13, 0.2), color: colors.lime },
  hint: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  hintText: { ...caps(12, 0.28), color: colors.white },
  ghost: { position: 'absolute', right: 22 },
  sheet: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', paddingHorizontal: 32 },
  sheetTitle: { fontFamily: fonts.wordmark, fontSize: 38, color: colors.white, textAlign: 'center', marginBottom: 28 },
  sheetBtns: { gap: 12, marginTop: 8 },
  eyebrow: { ...caps(11, 0.36), color: colors.lime, textAlign: 'center' },
  final: { fontFamily: fonts.wordmark, fontSize: 60, color: colors.white, textAlign: 'center' },
  tag: { ...caps(11, 0.32), color: colors.ice, textAlign: 'center', marginTop: 2 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginVertical: 22, rowGap: 14 },
  stat: { width: '48%' },
  statLabel: { ...caps(9, 0.26), color: colors.dim },
  statValue: { fontFamily: fonts.display, fontSize: 19, color: colors.white, marginTop: 2 },
  unlock: { fontFamily: fonts.display, fontSize: 13, color: colors.ice, textAlign: 'center', marginBottom: 6 },
  local: { fontFamily: fonts.display, fontSize: 11, color: colors.dim, textAlign: 'center', marginTop: 6, marginBottom: 14 },
});
