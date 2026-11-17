import assert from 'node:assert/strict';
import test from 'node:test';

import { describeAlert, formatDay, fromDynamoItem, groupByDay, isLoudAlarmSetting } from './alerts.js';

test('a threat as the board sends it over MQTT', () => {
  const a = describeAlert({
    deviceId: 'SmartSentry_ESP32', timestamp: 1794421815, alertType: 'Gunshot',
    confidenceScore: 0.981, decibelLevel: 118.4, azDeg: 42.3, elDeg: 3, dirConf: 0.7,
  });
  assert.equal(a.kind, 'threat');
  assert.equal(a.title, 'Gunshot detected');
  assert.equal(a.time, 1794421815000);
  assert.equal(a.id, 'SmartSentry_ESP32-1794421815');
  assert.deepEqual(a.details, ['98% confidence', '118 dB', '42° right']);
  assert.equal(a.note, null);
  assert.equal(a.coverSound, false);
});

test('a threat under a cover sound is marked', () => {
  const a = describeAlert({ alertType: 'GlassBreaking', timestamp: 10, confidenceScore: 0.9, loud: true, loudRiseDb: 18.2 });
  assert.equal(a.coverSound, true);
  assert.match(a.note, /During a loud sound, 18 dB over normal/);
});

test('a loud sound: its rise, not its confidence, and what the model heard', () => {
  const a = describeAlert({
    alertType: 'LoudNoise', timestamp: 10, confidenceScore: 1, decibelLevel: 95, riseDb: 17.4,
    topClass: 'alarm', topScore: 0.33, azDeg: -3, dirConf: 0.4, loudAlarm: 'any',
  });
  assert.equal(a.kind, 'loud');
  assert.equal(a.title, 'Loud sound');
  assert.deepEqual(a.details, ['+17 dB over normal', '95 dB', 'Straight ahead']);
  assert.equal(a.note, 'No threat confirmed. Closest match: an alarm (33%).');
  assert.equal(a.coverSound, false);

  const nothing = describeAlert({ alertType: 'LoudNoise', riseDb: 12, topClass: 'background', topScore: 0.9 });
  assert.equal(nothing.note, 'No threat recognised. Worth a look.');
});

test('an old row from the events table, read out of DynamoDB', () => {
  const row = fromDynamoItem({
    deviceId: { S: 'SmartSentry_ESP32' }, timestamp: { N: '1794436906' }, alertType: { S: 'SelfTest' },
    confidenceScore: { N: '0.99' }, decibelLevel: { N: '42' }, loud: { BOOL: false },
  });
  assert.deepEqual(row, {
    deviceId: 'SmartSentry_ESP32', timestamp: 1794436906, alertType: 'SelfTest',
    confidenceScore: 0.99, decibelLevel: 42, loud: false,
  });
  const a = describeAlert(row);
  assert.equal(a.kind, 'test');
  assert.equal(a.title, 'Test alert');
  assert.deepEqual(a.details, ['99% confidence', '42 dB']);
});

test('unknown types, the old message field, and nothing at all', () => {
  assert.equal(describeAlert({ alertType: 'PowerOutage' }).title, 'Power outage');
  assert.equal(describeAlert({ alertType: 'PowerOutage' }).kind, 'other');
  assert.equal(describeAlert({ message: 'Motion in hallway' }).title, 'Motion in hallway');
  const empty = describeAlert(undefined);
  assert.equal(empty.title, 'Alert');
  assert.deepEqual(empty.details, []);
});

test('direction is left out when the board could not solve one', () => {
  assert.equal(describeAlert({ alertType: 'Alarm', azDeg: 0, dirConf: 0 }).direction, null);
  assert.equal(describeAlert({ alertType: 'Alarm' }).direction, null);
  assert.equal(describeAlert({ alertType: 'Alarm', azDeg: -75.6, dirConf: 0.9 }).direction.label, '76° left');
});

test('loudAlarm takes the three settings the firmware knows', () => {
  assert.equal(isLoudAlarmSetting('any'), true);
  assert.equal(isLoudAlarmSetting('sustained'), true);
  assert.equal(isLoudAlarmSetting('off'), true);
  assert.equal(isLoudAlarmSetting('loud'), false);
  assert.equal(isLoudAlarmSetting(true), false);
  assert.equal(isLoudAlarmSetting(undefined), false);
});

test('events group under Today, Yesterday, then the date', () => {
  const now = new Date(2026, 10, 14, 20, 0, 0);
  const at = (day, hour) => ({ time: new Date(2026, 10, day, hour).getTime() });
  assert.equal(formatDay(at(14, 0).time, now), 'Today');
  assert.equal(formatDay(at(13, 23).time, now), 'Yesterday');
  assert.match(formatDay(at(11, 9).time, now), /11/);

  const sections = groupByDay([at(14, 19), at(14, 3), at(13, 22), at(11, 9)], now);
  assert.deepEqual(sections.map((s) => [s.title === 'Today' || s.title === 'Yesterday' ? s.title : 'date', s.data.length]), [
    ['Today', 2], ['Yesterday', 1], ['date', 1],
  ]);
});
