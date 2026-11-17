/**
 * push.mjs
 *
 * Sends one alert to every registered phone through Expo's push service.
 * The AWS calls are passed in (index.mjs), so `node --test` can run this.
 */

import { buildNotification } from './notification.mjs';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH = 100; // Expo takes at most 100 messages in one request
const DAY_S = 24 * 60 * 60;

/**
 * @param alert       the JSON the board published
 * @param loadTokens  async () => [{ identityId, token }]
 * @param removeToken async ({ identityId, token }) => void
 * @param accessToken Expo access token, only if the Expo project requires one
 * @returns {{ sent, failed, removed }}
 */
export async function sendAlertPush({ alert, loadTokens, removeToken, accessToken, fetchImpl = fetch }) {
  const notification = buildNotification(alert);
  if (!notification) return { sent: 0, failed: 0, removed: 0, skipped: 'not an alert' };

  const rows = await loadTokens();
  // The same phone can be registered under two accounts: send to it once.
  const tokens = [...new Set(rows.map((row) => row.token))];
  if (!tokens.length) return { sent: 0, failed: 0, removed: 0, skipped: 'no phones registered' };

  const result = { sent: 0, failed: 0, removed: 0 };
  for (let start = 0; start < tokens.length; start += EXPO_BATCH) {
    const batch = tokens.slice(start, start + EXPO_BATCH);
    const messages = batch.map((to) => ({
      to,
      title: notification.title,
      body: notification.body,
      data: notification.data,
      channelId: notification.channelId,
      sound: 'default',
      priority: 'high',
      ttl: DAY_S,
    }));

    const response = await fetchImpl(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      // Thrown so Lambda tries the alert again
      throw new Error(`Expo push service answered ${response.status}: ${await response.text()}`);
    }

    // One ticket per message, in the same order
    const tickets = (await response.json()).data || [];
    for (let i = 0; i < batch.length; i++) {
      const ticket = tickets[i];
      if (ticket?.status === 'ok') {
        result.sent++;
        continue;
      }
      result.failed++;
      console.warn('Push not accepted:', JSON.stringify({ token: batch[i], ticket }));
      // The app was uninstalled or the token retired: forget the phone.
      if (ticket?.details?.error === 'DeviceNotRegistered') {
        for (const row of rows.filter((r) => r.token === batch[i])) {
          await removeToken(row);
          result.removed++;
        }
      }
    }
  }
  return result;
}
