// LongDrive — on-screen frame-rate meter for device testing (test builds
// only, off by default: Settings → Frame rate meter). Shows display frames
// per second, the JavaScript time per frame and how many frames ran long.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import Constants from 'expo-constants';
import { perf } from '../perf';
import { useSave } from '../persistence/SaveProvider';
import { colors } from './theme';

export const PERF_METER_AVAILABLE = (Constants.expoConfig?.extra as { testBuild?: boolean } | undefined)?.testBuild === true;

export function PerfMeter({ top }: { top: number }) {
  const { data } = useSave();
  const on = PERF_METER_AVAILABLE && !!data?.settings.perfMeter;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [on]);
  if (!on) return null;
  const mode = __DEV__ ? 'dev JS' : 'prod JS';
  return (
    <Text style={[styles.meter, { top }]} pointerEvents="none">
      {perf.fps} fps · {perf.workMs.toFixed(1)} ms (worst {perf.worstMs.toFixed(1)}) · long {perf.longFrames} · cars {perf.cars} · {mode}
    </Text>
  );
}

const styles = StyleSheet.create({
  meter: { position: 'absolute', left: 12, fontFamily: 'monospace', fontSize: 10, color: colors.lime, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 6, paddingVertical: 2 },
});
