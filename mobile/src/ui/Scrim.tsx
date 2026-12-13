// LongDrive — smooth darkening behind interface text over the live road:
// a soft vertical fade (no hard edge), drawn with Skia.
import React from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Canvas, LinearGradient, Rect, vec } from '@shopify/react-native-skia';

/** `stops`: [position 0–1, opacity of black] pairs from top to bottom. */
export function Scrim({ stops }: { stops: [number, number][] }) {
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout}>
      {size.h > 0 && (
        <Canvas style={StyleSheet.absoluteFill}>
          <Rect x={0} y={0} width={size.w} height={size.h}>
            <LinearGradient start={vec(0, 0)} end={vec(0, size.h)} positions={stops.map((s) => s[0])} colors={stops.map((s) => `rgba(0,0,0,${s[1]})`)} />
          </Rect>
        </Canvas>
      )}
    </View>
  );
}
