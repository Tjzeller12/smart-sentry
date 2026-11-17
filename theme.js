/**
 * theme.js
 *
 * The app's one palette. Dark, with a cyan accent; red is kept for threats
 * and amber for things worth a look.
 */

import { Platform } from 'react-native';

// 'monospace' is an Android name; iOS has no font called that.
export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

export const colors = {
  background: '#0a0a0a',
  card: '#141414',
  cardRaised: '#1c1c1c',
  border: '#222222',
  text: '#ffffff',
  textMuted: '#8d8d8d',
  textFaint: '#666666',
  accent: '#00ffcc',
  accentSoft: 'rgba(0, 255, 204, 0.1)',
  danger: '#ff0033',
  dangerSoft: 'rgba(255, 0, 51, 0.14)',
  warning: '#ffb020',
  warningSoft: 'rgba(255, 176, 32, 0.12)',
  switchOff: '#333333',
};

// Colours for each kind of alert (lib/alerts.js). `flash` is what the
// dashboard's alert card pulses to when the alert arrives.
export const kindColors = {
  threat: { solid: colors.danger, soft: colors.dangerSoft, flash: 'rgba(255, 0, 51, 0.6)' },
  loud: { solid: colors.warning, soft: colors.warningSoft, flash: 'rgba(255, 176, 32, 0.45)' },
  test: { solid: colors.textFaint, soft: 'rgba(255, 255, 255, 0.05)', flash: 'rgba(255, 255, 255, 0.2)' },
  other: { solid: colors.accent, soft: colors.accentSoft, flash: 'rgba(0, 255, 204, 0.4)' },
};
