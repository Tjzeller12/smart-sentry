import assert from 'node:assert/strict';
import test from 'node:test';

import { buildNotification } from './notification.mjs';
import { markOffline } from './presence.mjs';
import { EXPO_PUSH_URL, sendAlertPush } from './push.mjs';

// ── notification.mjs ──────────────────────────────────────────

test('a threat names itself and gives confidence, level and direction', () => {
  const n = buildNotification({
    deviceId: 'SmartSentry_ESP32', timestamp: 1794421815, alertType: 'Gunshot',
    confidenceScore: 0.981, decibelLevel: 118.4, azDeg: -42.3, elDeg: 3, dirConf: 0.7,
  });
  assert.equal(n.title, 'Gunshot detected');
  assert.equal(n.body, '98% confidence · 118 dB · 42° left');
  assert.equal(n.channelId, 'alerts');
  assert.deepEqual(n.data, { alertType: 'Gunshot', timestamp: 1794421815, deviceId: 'SmartSentry_ESP32' });
});

test('a threat under a cover sound says so', () => {
  const n = buildNotification({ alertType: 'GlassBreaking', confidenceScore: 0.9, decibelLevel: 80, loud: true, loudRiseDb: 18 });
  assert.equal(n.title, 'Glass breaking detected');
  assert.match(n.body, /^90% confidence · 80 dB\. During a loud sound/);
});

test('an unsolved direction (dirConf 0) is left out', () => {
  const n = buildNotification({ alertType: 'Alarm', confidenceScore: 0.8, decibelLevel: 70, azDeg: 0, dirConf: 0 });
  assert.equal(n.body, '80% confidence · 70 dB');
});

test('a loud sound is lower severity and says what the model heard', () => {
  const n = buildNotification({
    alertType: 'LoudNoise', confidenceScore: 1, decibelLevel: 95, riseDb: 17.4, normalDb: 40,
    topClass: 'glass_breaking', topScore: 0.41, azDeg: 30, dirConf: 0.5, loudAlarm: 'sustained',
  });
  assert.equal(n.title, 'Loud sound');
  assert.equal(n.channelId, 'activity');
  assert.equal(n.body, 'The room got 17 dB louder than normal. No threat confirmed. Closest match: glass breaking (41%). Direction: 30° right.');
});

test('a loud sound the model made nothing of', () => {
  const n = buildNotification({ alertType: 'LoudNoise', riseDb: 12, topClass: 'background', topScore: 0.97 });
  assert.equal(n.body, 'The room got 12 dB louder than normal. No threat recognised.');
});

test('SelfTest is a test alert; Background and junk send nothing', () => {
  assert.equal(buildNotification({ alertType: 'SelfTest', confidenceScore: 0.99 }).title, 'Test alert');
  assert.equal(buildNotification({ alertType: 'Background' }), null);
  assert.equal(buildNotification(null), null);
  assert.equal(buildNotification('hello'), null);
});

test('an alert type this code has never seen still gets through', () => {
  const n = buildNotification({ alertType: 'Smoke', confidenceScore: 0.5 });
  assert.equal(n.title, 'Smart Sentry: Smoke');
  assert.equal(n.channelId, 'alerts');
});

// ── push.mjs ──────────────────────────────────────────────────

const okResponse = (tickets) => ({ ok: true, status: 200, json: async () => ({ data: tickets }) });

test('sends one message per phone, once per token', async () => {
  const calls = [];
  const result = await sendAlertPush({
    alert: { alertType: 'Gunshot', confidenceScore: 0.9, decibelLevel: 110, timestamp: 5 },
    loadTokens: async () => [
      { identityId: 'a', token: 'ExponentPushToken[1]' },
      { identityId: 'b', token: 'ExponentPushToken[2]' },
      { identityId: 'c', token: 'ExponentPushToken[1]' }, // same phone, second account
    ],
    removeToken: async () => assert.fail('nothing to remove'),
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return okResponse([{ status: 'ok', id: 'x' }, { status: 'ok', id: 'y' }]);
    },
  });
  assert.deepEqual(result, { sent: 2, failed: 0, removed: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, EXPO_PUSH_URL);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  const messages = JSON.parse(calls[0].options.body);
  assert.deepEqual(messages.map((m) => m.to), ['ExponentPushToken[1]', 'ExponentPushToken[2]']);
  assert.equal(messages[0].title, 'Gunshot detected');
  assert.equal(messages[0].priority, 'high');
  assert.equal(messages[0].channelId, 'alerts');
  assert.equal(messages[0].data.alertType, 'Gunshot');
});

test('a phone Expo no longer knows is removed, under every account', async () => {
  const removed = [];
  const result = await sendAlertPush({
    alert: { alertType: 'Alarm' },
    loadTokens: async () => [
      { identityId: 'a', token: 'gone' },
      { identityId: 'b', token: 'good' },
      { identityId: 'c', token: 'gone' },
    ],
    removeToken: async (row) => removed.push(row),
    fetchImpl: async () =>
      okResponse([
        { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
        { status: 'ok', id: 'y' },
      ]),
  });
  assert.deepEqual(result, { sent: 1, failed: 1, removed: 2 });
  assert.deepEqual(removed, [{ identityId: 'a', token: 'gone' }, { identityId: 'c', token: 'gone' }]);
});

test('another kind of rejection keeps the phone', async () => {
  const result = await sendAlertPush({
    alert: { alertType: 'Alarm' },
    loadTokens: async () => [{ identityId: 'a', token: 't' }],
    removeToken: async () => assert.fail('must not remove'),
    fetchImpl: async () => okResponse([{ status: 'error', details: { error: 'MessageRateExceeded' } }]),
  });
  assert.deepEqual(result, { sent: 0, failed: 1, removed: 0 });
});

test('no phones, or not an alert: Expo is not called', async () => {
  const fetchImpl = async () => assert.fail('must not call Expo');
  const none = await sendAlertPush({ alert: { alertType: 'Alarm' }, loadTokens: async () => [], removeToken: async () => {}, fetchImpl });
  assert.equal(none.sent, 0);
  const skipped = await sendAlertPush({
    alert: { alertType: 'Background' },
    loadTokens: async () => assert.fail('must not read tokens'),
    removeToken: async () => {},
    fetchImpl,
  });
  assert.equal(skipped.sent, 0);
});

test('more than 100 phones go out in batches of 100', async () => {
  const sizes = [];
  const rows = Array.from({ length: 230 }, (_, i) => ({ identityId: `id${i}`, token: `t${i}` }));
  const result = await sendAlertPush({
    alert: { alertType: 'Alarm' },
    loadTokens: async () => rows,
    removeToken: async () => {},
    fetchImpl: async (_url, options) => {
      const count = JSON.parse(options.body).length;
      sizes.push(count);
      return okResponse(Array.from({ length: count }, () => ({ status: 'ok' })));
    },
  });
  assert.deepEqual(sizes, [100, 100, 30]);
  assert.equal(result.sent, 230);
});

test('an Expo outage throws, so Lambda retries; the access token is sent when set', async () => {
  let auth;
  await assert.rejects(
    sendAlertPush({
      alert: { alertType: 'Alarm' },
      loadTokens: async () => [{ identityId: 'a', token: 't' }],
      removeToken: async () => {},
      accessToken: 'secret',
      fetchImpl: async (_url, options) => {
        auth = options.headers.Authorization;
        return { ok: false, status: 503, text: async () => 'down' };
      },
    }),
    /answered 503/
  );
  assert.equal(auth, 'Bearer secret');
});

// ── presence.mjs ──────────────────────────────────────────────

const THING = 'SmartSentry_ESP32';
const disconnect = (overrides = {}) => ({
  clientId: THING, eventType: 'disconnected', timestamp: 1_794_500_000_500,
  clientInitiatedDisconnect: false, disconnectReason: 'MQTT_KEEP_ALIVE_TIMEOUT', ...overrides,
});
const shadowOnlineAt = (seconds, version = 7) => ({
  state: { reported: { status: 'Online', systemArmed: true } },
  metadata: { reported: { status: { timestamp: seconds } } },
  version,
});

test('a board that dropped off is marked Offline, guarded by the shadow version', async () => {
  const writes = [];
  const outcome = await markOffline({
    event: disconnect(), thingName: THING,
    getShadow: async () => shadowOnlineAt(1_794_400_000),
    updateShadow: async (doc) => writes.push(doc),
  });
  assert.equal(outcome, 'marked offline');
  assert.deepEqual(writes, [{ state: { reported: { status: 'Offline' } }, version: 7 }]);
});

test('a late disconnect, after the board came back, changes nothing', async () => {
  const noWrite = async () => assert.fail('must not write');
  // Online written 20 s after the disconnect
  assert.match(
    await markOffline({ event: disconnect(), thingName: THING, getShadow: async () => shadowOnlineAt(1_794_500_020), updateShadow: noWrite }),
    /reported Online after/
  );
  // ... and in the same second
  assert.match(
    await markOffline({ event: disconnect(), thingName: THING, getShadow: async () => shadowOnlineAt(1_794_500_000), updateShadow: noWrite }),
    /reported Online after/
  );
});

test('a takeover by a new connection, another client, or a connect event is ignored', async () => {
  const never = async () => assert.fail('must not touch the shadow');
  const run = (event) => markOffline({ event, thingName: THING, getShadow: never, updateShadow: never });
  assert.match(await run(disconnect({ disconnectReason: 'DUPLICATE_CLIENTID' })), /reconnected/);
  assert.match(await run(disconnect({ clientId: 'SmartSentry_ESP32_hosttest' })), /not a disconnect of the board/);
  assert.match(await run(disconnect({ eventType: 'connected' })), /not a disconnect of the board/);
  assert.match(await run(undefined), /not a disconnect of the board/);
});

test('already Offline: no second write', async () => {
  const outcome = await markOffline({
    event: disconnect(), thingName: THING,
    getShadow: async () => ({ state: { reported: { status: 'Offline' } }, version: 3 }),
    updateShadow: async () => assert.fail('must not write'),
  });
  assert.equal(outcome, 'already offline');
});

test('the shadow changed between read and write: read again, then decide again', async () => {
  const conflict = Object.assign(new Error('version conflict'), { name: 'ConflictException' });

  // 1. The app moved a control meanwhile: the second try writes.
  let reads = 0;
  const writes = [];
  const wrote = await markOffline({
    event: disconnect(), thingName: THING,
    getShadow: async () => shadowOnlineAt(1_794_400_000, 7 + reads++),
    updateShadow: async (doc) => {
      if (doc.version === 7) throw conflict;
      writes.push(doc);
    },
  });
  assert.equal(wrote, 'marked offline');
  assert.equal(writes[0].version, 8);

  // 2. The board came back meanwhile: the second read sees Online and stops.
  reads = 0;
  const stopped = await markOffline({
    event: disconnect(), thingName: THING,
    getShadow: async () => (reads++ === 0 ? shadowOnlineAt(1_794_400_000, 7) : shadowOnlineAt(1_794_500_003, 8)),
    updateShadow: async () => {
      throw conflict;
    },
  });
  assert.match(stopped, /reported Online after/);
});

test('any other error from the shadow is thrown', async () => {
  await assert.rejects(
    markOffline({
      event: disconnect(), thingName: THING,
      getShadow: async () => shadowOnlineAt(1_794_400_000),
      updateShadow: async () => {
        throw Object.assign(new Error('denied'), { name: 'ForbiddenException' });
      },
    }),
    /denied/
  );
});
