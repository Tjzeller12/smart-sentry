/**
 * lib/push.js
 *
 * Push notifications for this phone.
 *
 * The board publishes an alert to sentry/alerts. In the cloud
 * (cloud/push-stack.yaml) a Lambda reads every phone's Expo push token from
 * the SmartSentryPushTokens table and sends the alert to each through Expo's
 * push service. This file is the phone's half: ask for permission, get the
 * token, and keep this phone's row in that table.
 *
 * "Push notifications" is a setting of this phone, not of the device: turning
 * it off removes this phone's row and nobody else's.
 */

import { DeleteItemCommand, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchAuthSession } from 'aws-amplify/auth';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { AWS_REGION, PUSH_TOKENS_TABLE } from '../config';

const STORAGE_KEY = 'smartsentry.push';
const TOKEN_TIMEOUT_MS = 20000;

// Android channels. The Lambda picks one per alert (cloud/lambda/notification.mjs).
export const CHANNEL_THREATS = 'alerts';
export const CHANNEL_ACTIVITY = 'activity';

// An alert that arrives while the app is open is still shown as a banner:
// the owner may be on another tab.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * An error with a message that can be shown to the owner as it is.
 *   code: 'permission' | 'not-configured' | 'backend' | 'session' | 'token'
 */
export class PushError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PushError';
    this.code = code;
  }
}

async function readState() {
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) || '{}');
    return { enabled: stored.enabled === true, token: stored.token || null };
  } catch {
    return { enabled: false, token: null };
  }
}

const writeState = (state) => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));

async function ensureAndroidChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_THREATS, {
    name: 'Security alerts',
    description: 'Glass breaking, gunshots and alarms',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 300, 200, 300],
    lightColor: '#ff0033',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync(CHANNEL_ACTIVITY, {
    name: 'Loud sounds and tests',
    description: 'Loud-sound alerts and test alerts',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

async function hasPermission({ ask }) {
  const allowed = (status) =>
    status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

  let status = await Notifications.getPermissionsAsync();
  if (!allowed(status) && ask && status.canAskAgain) {
    status = await Notifications.requestPermissionsAsync();
  }
  return allowed(status);
}

// The Expo project the push token belongs to. `eas init` writes it to app.json.
function expoProjectId() {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    throw new PushError(
      'not-configured',
      'This build has no Expo project ID, so it cannot receive push notifications. Run "eas init" and rebuild the app (docs/push_notifications.md).'
    );
  }
  return projectId;
}

async function fetchExpoToken() {
  const projectId = expoProjectId();

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), TOKEN_TIMEOUT_MS);
  });
  try {
    const token = await Promise.race([Notifications.getExpoPushTokenAsync({ projectId }), timeout]);
    return token.data;
  } catch (err) {
    console.warn('Push token error:', err);
    const where = Device.isDevice ? '' : ' Simulators and emulators often cannot register; try a real phone.';
    throw new PushError('token', `Could not register this phone for push notifications (${err?.message || err}).${where}`);
  } finally {
    clearTimeout(timer);
  }
}

async function tokensTable() {
  const session = await fetchAuthSession();
  if (!session.credentials || !session.identityId) {
    throw new PushError('session', 'Your session has expired. Sign out and sign back in.');
  }
  return {
    identityId: session.identityId,
    client: new DynamoDBClient({ region: AWS_REGION, credentials: session.credentials }),
  };
}

const backendError = (err) => {
  console.warn('Push registration error:', err);
  if (err instanceof PushError) return err;
  if (err?.name === 'ResourceNotFoundException' || err?.name === 'AccessDeniedException') {
    return new PushError(
      'backend',
      'The push notification backend is not deployed to AWS yet (cloud/deploy.sh).'
    );
  }
  return new PushError('backend', 'Could not reach the cloud. Check your connection and try again.');
};

async function saveToken(token) {
  try {
    const { client, identityId } = await tokensTable();
    await client.send(
      new PutItemCommand({
        TableName: PUSH_TOKENS_TABLE,
        Item: {
          identityId: { S: identityId },
          token: { S: token },
          platform: { S: Platform.OS },
          deviceName: { S: Device.deviceName || Device.modelName || 'Unknown' },
          updatedAt: { N: String(Math.floor(Date.now() / 1000)) },
        },
      })
    );
  } catch (err) {
    throw backendError(err);
  }
}

async function removeToken(token) {
  try {
    const { client, identityId } = await tokensTable();
    await client.send(
      new DeleteItemCommand({
        TableName: PUSH_TOKENS_TABLE,
        Key: { identityId: { S: identityId }, token: { S: token } },
      })
    );
  } catch (err) {
    throw backendError(err);
  }
}

/** Turn push on for this phone. Asks for permission the first time. Throws PushError. */
export async function enablePush() {
  expoProjectId(); // before the permission prompt: do not ask for what this build cannot use
  await ensureAndroidChannels();
  if (!(await hasPermission({ ask: true }))) {
    throw new PushError(
      'permission',
      'Notifications are turned off for Smart Sentry. Allow them in Settings, then turn this on again.'
    );
  }
  const token = await fetchExpoToken();
  await saveToken(token);
  await writeState({ enabled: true, token });
}

/**
 * Turn push off for this phone. If the cloud cannot be told, this throws and
 * the setting stays on: a switch that says off while alerts still arrive
 * would be worse.
 */
export async function disablePush() {
  const { token } = await readState();
  if (token) await removeToken(token);
  await writeState({ enabled: false, token: null });
}

/**
 * Run when the dashboard opens. If push is on, registers the phone again, so
 * a token that changed, or a different account signed in on this phone, is
 * picked up. Never throws. Returns { enabled, problem } where problem is a
 * PushError the owner should hear about, or null.
 */
export async function syncPush() {
  const state = await readState();
  if (!state.enabled) return { enabled: false, problem: null };

  try {
    await ensureAndroidChannels();
    if (!(await hasPermission({ ask: false }))) {
      // Permission was taken away in system settings: nothing can arrive.
      if (state.token) await removeToken(state.token).catch(() => {});
      await writeState({ enabled: false, token: null });
      return {
        enabled: false,
        problem: new PushError('permission', 'Notifications were turned off for Smart Sentry in Settings, so alerts will not reach this phone.'),
      };
    }
    const token = await fetchExpoToken();
    if (state.token && state.token !== token) await removeToken(state.token).catch(() => {});
    await saveToken(token);
    await writeState({ enabled: true, token });
    return { enabled: true, problem: null };
  } catch (err) {
    // Still on: the last registration may well be good, and this runs again next launch.
    console.warn('Push sync failed:', err);
    return { enabled: true, problem: null };
  }
}

/**
 * Before signing out: stop sending this account's alerts to this phone. The
 * setting itself is kept, so signing back in registers the phone again.
 */
export async function releasePushForSignOut() {
  const state = await readState();
  if (!state.token) return;
  await removeToken(state.token).catch(() => {});
  await writeState({ enabled: state.enabled, token: null });
}

/** True when a tapped notification is one of ours and should open the event log. */
export function isAlertNotification(response) {
  if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return false;
  const data = response.notification?.request?.content?.data;
  return Boolean(data && data.alertType);
}
