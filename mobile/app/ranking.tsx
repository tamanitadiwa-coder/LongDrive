// LongDrive — Ranking: the live world Top 100 from the existing Worker,
// ranked by best single-run distance (score breaks ties). Offline, the last
// list this phone saw is shown with its time. Your own position and ranked
// runs need your name + PIN in this app, which arrives with accounts.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getLeaderboard, type Board, ApiError } from '../src/net/api';
import { carById } from '../src/garage/catalog';
import { haptics } from '../src/haptics';
import { MenuButton, ScreenHeader } from '../src/ui/controls';
import { caps, colors, fonts } from '../src/ui/theme';

const SNAPSHOT = 'longdrive.boardCache';
type State =
  | { kind: 'loading' }
  | { kind: 'live'; board: Board }
  | { kind: 'offline'; board: Board | null }
  | { kind: 'error'; board: Board | null };

const fmtKm = (m: number) => (m / 1000).toFixed(2);
const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function Ranking() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState((s) => (s.kind === 'live' ? s : { kind: 'loading' }));
    try {
      const board = await getLeaderboard(100);
      setState({ kind: 'live', board });
      AsyncStorage.setItem(SNAPSHOT, JSON.stringify(board)).catch(() => {});
    } catch (e) {
      let saved: Board | null = null;
      try { const raw = await AsyncStorage.getItem(SNAPSHOT); saved = raw ? (JSON.parse(raw) as Board) : null; } catch (_) { /* none */ }
      setState(e instanceof ApiError && e.kind === 'offline' ? { kind: 'offline', board: saved } : { kind: 'error', board: saved });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const refresh = (
    <Pressable accessibilityRole="button" accessibilityLabel="Refresh" hitSlop={12} onPress={() => { haptics.tick(); void load(); }}>
      <Text style={styles.refresh}>Refresh</Text>
    </Pressable>
  );

  const board = state.kind === 'loading' ? null : state.board;
  let sub = '';
  if (state.kind === 'live') sub = `${state.board.total} ${state.board.total === 1 ? 'driver' : 'drivers'} · best single run`;
  else if (state.kind === 'offline') sub = board ? `Offline · saved list from ${fmtTime(board.at)}` : '';
  else if (state.kind === 'error') sub = board ? `Ranking unavailable · saved list from ${fmtTime(board.at)}` : '';

  return (
    <View style={styles.root}>
      <ScreenHeader title="Ranking" right={refresh} />
      {state.kind === 'loading' ? (
        <View style={styles.center}><ActivityIndicator color={colors.ice} /><Text style={styles.sub}>Loading the world ranking…</Text></View>
      ) : (
        <FlatList
          data={board?.rows ?? []}
          keyExtractor={(r) => `${r.rank}-${r.name}`}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24 }}
          ListHeaderComponent={
            <View style={styles.headBlock}>
              <Text style={styles.sub}>{sub}</Text>
              <Text style={styles.me}>Your position appears here once you sign in with your name and PIN in this app.</Text>
              {!!board?.rows.length && <View style={styles.cols}>
                <Text style={[styles.colLabel, { width: 42 }]}>#</Text>
                <Text style={[styles.colLabel, { flex: 1 }]}>Driver</Text>
                <Text style={[styles.colLabel, { width: 74, textAlign: 'right' }]}>Distance</Text>
                <Text style={[styles.colLabel, { width: 70, textAlign: 'right' }]}>Score</Text>
              </View>}
            </View>
          }
          ListEmptyComponent={
            state.kind === 'live' ? (
              <Text style={styles.empty}>No ranked runs yet. The first run sets the world record.</Text>
            ) : (
              <View style={styles.emptyBlock}>
                <Text style={styles.emptyTitle}>{state.kind === 'offline' ? 'No connection' : 'Ranking unavailable'}</Text>
                <Text style={styles.emptyText}>{state.kind === 'offline' ? 'The world ranking appears here when your phone is online.' : 'The ranking service did not answer. Your runs on this phone are safe.'}</Text>
                <MenuButton label="Try again" onPress={() => void load()} style={{ marginTop: 22, alignSelf: 'stretch' }} />
              </View>
            )
          }
          renderItem={({ item: r }) => (
            <View style={styles.row}>
              <Text style={[styles.rank, r.rank <= 3 && { color: colors.ice }]}>{r.rank}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.nameText} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.meta}>{carById(r.car).name} · {r.runs} {r.runs === 1 ? 'run' : 'runs'}</Text>
              </View>
              <Text style={styles.dist}>{fmtKm(r.distance)}<Text style={styles.unit}> km</Text></Text>
              <Text style={styles.score}>{r.score.toLocaleString()}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.black },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  refresh: { fontFamily: fonts.display, fontSize: 14, color: colors.ice },
  headBlock: { paddingTop: 4, paddingBottom: 6 },
  sub: { fontFamily: fonts.display, fontSize: 13, color: colors.silver, textAlign: 'center' },
  me: { fontFamily: fonts.display, fontSize: 12, color: colors.dim, textAlign: 'center', marginTop: 8, marginBottom: 18 },
  cols: { flexDirection: 'row', paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.midnightLine },
  colLabel: { ...caps(9, 0.26), color: colors.dim },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.midnightLine },
  rank: { width: 42, fontFamily: fonts.wordmark, fontSize: 18, color: colors.white },
  nameText: { fontFamily: fonts.display, fontSize: 15, color: colors.white },
  meta: { ...caps(9, 0.18), color: colors.dim, marginTop: 2 },
  dist: { width: 74, textAlign: 'right', fontFamily: fonts.display, fontSize: 15, color: colors.white },
  unit: { fontSize: 11, color: colors.silver },
  score: { width: 70, textAlign: 'right', fontFamily: fonts.display, fontSize: 13, color: colors.silver },
  emptyBlock: { alignItems: 'center', marginTop: 64, paddingHorizontal: 12 },
  emptyTitle: { fontFamily: fonts.wordmark, fontSize: 24, color: colors.white },
  emptyText: { fontFamily: fonts.display, fontSize: 13, color: colors.dim, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  empty: { fontFamily: fonts.display, fontSize: 13, color: colors.dim, textAlign: 'center', marginTop: 40 },
});
