// LongDrive — visual identity for the mobile app.
// Black, midnight and ice blue, with the LongDrive lime used sparingly
// (the wordmark and near-miss accents, exactly as in the browser game).
export const colors = {
  black: '#000000',
  midnight: '#080D18',
  midnightLine: '#141C2C',
  ice: '#A9DFFF',
  cyan: '#75CFFF',
  ghost: '#6FE3FF', // the browser game's Ghost / studio accent
  lime: '#C6FF00',  // LongDrive wordmark accent — sparingly
  white: '#FFFFFF',
  silver: '#B8BCC2',
  dim: 'rgba(184, 188, 194, 0.56)',
  faint: 'rgba(184, 188, 194, 0.28)',
} as const;

export const fonts = {
  display: 'Saira-SemiBold',
  wordmark: 'Saira-ExtraBoldItalic',
} as const;

/** Letter-spaced capitals used across menus (POWERED BY, labels). */
export const caps = (size: number, spacing = 0.28) => ({
  fontFamily: fonts.display,
  fontSize: size,
  letterSpacing: size * spacing,
  textTransform: 'uppercase' as const,
});
