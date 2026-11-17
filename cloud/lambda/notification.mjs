/**
 * notification.mjs
 *
 * The push notification for one alert, as the board publishes it to
 * sentry/alerts (Smart_Sentry_Model/docs/AWS_IOT.md and LOUD_ALARM.md).
 * The wording follows the app's lib/alerts.js.
 */

const THREAT_TITLES = {
  GlassBreaking: 'Glass breaking detected',
  Gunshot: 'Gunshot detected',
  Alarm: 'Alarm detected',
};

const HEARD_LABELS = {
  glass_breaking: 'glass breaking',
  gunshot: 'a gunshot',
  alarm: 'an alarm',
};

// Android channels, created by the app (lib/push.js)
const CHANNEL_THREATS = 'alerts';
const CHANNEL_ACTIVITY = 'activity';

const num = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** 0 = straight ahead of the board, + to its right, - to its left; dirConf 0 = not solved */
function direction(alert) {
  const az = num(alert.azDeg);
  const conf = num(alert.dirConf);
  if (az === null || !conf || conf <= 0) return null;
  const size = Math.round(Math.abs(az));
  return size < 10 ? 'straight ahead' : `${size}° ${az > 0 ? 'right' : 'left'}`;
}

/**
 * @param alert the JSON the board published
 * @returns {{title, body, channelId, data}|null} null when nothing should be sent
 */
export function buildNotification(alert) {
  if (!alert || typeof alert !== 'object') return null;
  const type = typeof alert.alertType === 'string' ? alert.alertType : '';
  // The model's "nothing heard" class. The board does not publish it; if it ever does, it is not an alert.
  if (type === 'Background') return null;

  const data = {
    alertType: type || 'Alert',
    timestamp: num(alert.timestamp),
    deviceId: typeof alert.deviceId === 'string' ? alert.deviceId : null,
  };

  if (type === 'SelfTest') {
    return {
      title: 'Test alert',
      body: 'Sent from the device console. Alerts are reaching this phone.',
      channelId: CHANNEL_ACTIVITY,
      data,
    };
  }

  const decibels = num(alert.decibelLevel);
  const from = direction(alert);

  if (type === 'LoudNoise') {
    const rise = num(alert.riseDb);
    const heard = HEARD_LABELS[alert.topClass];
    const score = num(alert.topScore);
    const parts = [
      rise !== null ? `The room got ${Math.round(rise)} dB louder than normal.` : 'The room got much louder than normal.',
      heard && score !== null
        ? `No threat confirmed. Closest match: ${heard} (${Math.round(score * 100)}%).`
        : 'No threat recognised.',
    ];
    if (from) parts.push(`Direction: ${from}.`);
    return { title: 'Loud sound', body: parts.join(' '), channelId: CHANNEL_ACTIVITY, data };
  }

  const facts = [];
  const confidence = num(alert.confidenceScore);
  if (confidence !== null) facts.push(`${Math.round(confidence * 100)}% confidence`);
  if (decibels !== null) facts.push(`${Math.round(decibels)} dB`);
  if (from) facts.push(from);
  let body = facts.join(' · ');
  if (alert.loud === true) {
    body += `${body ? '. ' : ''}During a loud sound that may have been covering it.`;
  }

  return {
    title: THREAT_TITLES[type] || (type ? `Smart Sentry: ${type}` : 'Smart Sentry alert'),
    body: body || 'Open Smart Sentry for details.',
    channelId: CHANNEL_THREATS,
    data,
  };
}
