import React from 'react';
import { Text, type TextStyle } from 'react-native';
import { colors, fonts } from './theme';

/** The LongDrive wordmark: "Long" in white, "Drive" in the LongDrive lime (as in the browser game). */
export function Wordmark({ size = 46, style }: { size?: number; style?: TextStyle }) {
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel="LongDrive"
      style={[{ fontFamily: fonts.wordmark, fontSize: size, lineHeight: size * 1.12, color: colors.white, letterSpacing: -0.01 * size }, style]}
    >
      Long<Text style={{ color: colors.lime }}>Drive</Text>
    </Text>
  );
}
