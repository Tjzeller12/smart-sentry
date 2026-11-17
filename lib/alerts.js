/**
 * lib/alerts.js
 *
 * Turns an alert as the board sends it (sentry/alerts, and the same fields in
 * the SmartSentryEvents table) into what the screens show.
 *
 * The board sends two levels (Smart_Sentry_Model/docs/LOUD_ALARM.md):
 *   - a threat the model named: GlassBreaking, Gunshot, Alarm. If it came
 *     during a loud episode it also carries "loud": true and "loudRiseDb".
 *   - LoudNoise: the room got much louder than normal and no threat was named.
 * SelfTest comes from the board's `aws` console command.
 *
 * No React or React Native imports here, so `node --test` can run it.
 */

const THREAT_TITLES = {
  GlassBreaking: 'Glass breaking detected',
  Gunshot: 'Gunshot detected',
  Alarm: 'Alarm detected',
};

// What the model heard under a loud sound (topClass)
const HEARD_LABELS = {
  glass_breaking: 'glass breaking',
  gunshot: 'a gunshot',
  alarm: 'an alarm',
};

export const LOUD_ALARM_DEFAULT = 'sustained';

export const LOUD_ALARM_OPTIONS = [
  {
    value: 'sustained',
    label: 'Sustained',
    hint: 'Alerts when the room stays well above its normal level for 3 seconds. A single door slam or bark is ignored.',
  },
  {
    value: 'any',
    label: 'Any',
    hint: 'Alerts on any loud sound, however short. Expect more alerts.',
  },
  {
    value: 'off',
    label: 'Off',
    hint: 'No loud-sound alerts. Glass breaking, gunshots and alarms are still reported.',
  },
];

export const isLoudAlarmSetting = (value) => LOUD_ALARM_OPTIONS.some((option) => option.value === value);

const num = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** A DynamoDB item ({ key: { S | N | BOOL } }) as a plain object. */
export function fromDynamoItem(item) {
  const out = {};
  for (const [key, attr] of Object.entries(item || {})) {
    if (!attr) continue;
    if (attr.S !== undefined) out[key] = attr.S;
    else if (attr.N !== undefined) out[key] = Number(attr.N);
    else if (attr.BOOL !== undefined) out[key] = attr.BOOL;
  }
  return out;
}

/** "PowerOutage" -> "Power outage" */
const humanize = (type) => {
  const words = String(type).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1).toLowerCase() : 'Alert';
};

/**
 * The board's azimuth is 0 = straight ahead of it, + to its right, - to its
 * left. dirConf is 0 when it could not solve a direction.
 */
function describeDirection(azDeg, dirConf) {
  const az = num(azDeg);
  const conf = num(dirConf);
  if (az === null || !conf || conf <= 0) return null;
  const size = Math.round(Math.abs(az));
  const label = size < 10 ? 'Straight ahead' : `${size}° ${az > 0 ? 'right' : 'left'}`;
  return { azDeg: az, label };
}

/**
 * One alert, ready to draw.
 *   kind: 'threat' | 'loud' | 'test' | 'other'
 */
export function describeAlert(raw) {
  const a = raw || {};
  const alertType = typeof a.alertType === 'string' && a.alertType ? a.alertType : null;
  const seconds = num(a.timestamp);

  let kind = 'other';
  let title = alertType ? humanize(alertType) : (typeof a.message === 'string' && a.message) || 'Alert';
  if (alertType && THREAT_TITLES[alertType]) {
    kind = 'threat';
    title = THREAT_TITLES[alertType];
  } else if (alertType === 'LoudNoise') {
    kind = 'loud';
    title = 'Loud sound';
  } else if (alertType === 'SelfTest') {
    kind = 'test';
    title = 'Test alert';
  }

  const confidenceScore = num(a.confidenceScore);
  const decibels = num(a.decibelLevel);
  const riseDb = num(kind === 'loud' ? a.riseDb : a.loudRiseDb);
  const direction = describeDirection(a.azDeg, a.dirConf);

  // The short facts under the title
  const details = [];
  if (kind === 'loud') {
    if (riseDb !== null) details.push(`+${Math.round(riseDb)} dB over normal`);
    if (decibels !== null) details.push(`${Math.round(decibels)} dB`);
  } else {
    // A loud sound's confidence is always 1 (it is measured), so it is not shown above
    if (confidenceScore !== null) details.push(`${Math.round(confidenceScore * 100)}% confidence`);
    if (decibels !== null) details.push(`${Math.round(decibels)} dB`);
  }
  if (direction) details.push(direction.label);

  // A sentence for the cases that need one
  let note = null;
  if (kind === 'threat' && a.loud === true) {
    note = riseDb !== null
      ? `During a loud sound, ${Math.round(riseDb)} dB over normal. It may have been covering this.`
      : 'During a loud sound. It may have been covering this.';
  } else if (kind === 'loud') {
    const heard = HEARD_LABELS[a.topClass];
    const score = num(a.topScore);
    note = heard && score !== null
      ? `No threat confirmed. Closest match: ${heard} (${Math.round(score * 100)}%).`
      : 'No threat recognised. Worth a look.';
  } else if (kind === 'test') {
    note = 'Sent from the device console. The alert path is working.';
  }

  return {
    id: `${a.deviceId || 'device'}-${seconds ?? 'live'}`,
    alertType: alertType || 'Alert',
    kind,
    title,
    time: seconds !== null ? seconds * 1000 : Date.now(),
    details,
    note,
    coverSound: kind === 'threat' && a.loud === true,
    direction,
  };
}

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Today", "Yesterday", or "Wed, Nov 12" */
export function formatDay(ms, now = new Date()) {
  const date = new Date(ms);
  if (sameDay(date, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  const options = { weekday: 'short', month: 'short', day: 'numeric' };
  if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString(undefined, options);
}

/** "8:02 PM" */
export function formatTime(ms) {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Alerts, newest first, grouped for a SectionList: [{ title: 'Today', data: [...] }] */
export function groupByDay(alerts, now = new Date()) {
  const sections = [];
  for (const alert of alerts) {
    const title = formatDay(alert.time, now);
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.data.push(alert);
    else sections.push({ title, data: [alert] });
  }
  return sections;
}
