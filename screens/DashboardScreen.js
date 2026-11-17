/**
 * DashboardScreen.js
 *
 * The main screen: what the sentry is doing now, the latest alert, and its
 * controls.
 *
 * Subscribes to the AWS IoT Core MQTT topic 'sentry/alerts' for live alerts
 * and to the board's device shadow for its state. Controls write the shadow's
 * desired state; the board reads it (Smart_Sentry_Model/docs/AWS_IOT.md):
 *   systemArmed  true | false               arms and disarms cloud alerts
 *   loudAlarm    'sustained' | 'any' | 'off'  the loud-sound alarm
 * Push notifications are a setting of this phone, not of the board (lib/push.js).
 */

import { CONNECTION_STATE_CHANGE, ConnectionState, PubSub } from '@aws-amplify/pubsub';
import { fetchAuthSession } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import SegmentedControl from '../components/SegmentedControl';
import { ALERT_TOPIC, AWS_REGION, IOT_ENDPOINT, SHADOW_TOPIC } from '../config';
import {
  LOUD_ALARM_DEFAULT,
  LOUD_ALARM_OPTIONS,
  describeAlert,
  formatDay,
  formatTime,
  isLoudAlarmSetting,
} from '../lib/alerts';
import { disablePush, enablePush, syncPush } from '../lib/push';
import { colors, kindColors, mono } from '../theme';

const pubsub = new PubSub({
  region: AWS_REGION,
  endpoint: `wss://${IOT_ENDPOINT}/mqtt`,
});

const isConnected = (state) =>
  state === ConnectionState.Connected || state === ConnectionState.ConnectedPendingKeepAlive;

const requestShadow = () =>
  pubsub
    .publish({ topics: `${SHADOW_TOPIC}/get`, message: {} })
    .catch((err) => console.warn('Shadow get failed:', err));

const DashboardScreen = ({ navigation }) => {
  const [isReady, setIsReady] = useState(false);
  const [mqttState, setMqttState] = useState(ConnectionState.Disconnected);
  const mqttStateRef = useRef(ConnectionState.Disconnected);
  const [deviceStatus, setDeviceStatus] = useState('Unknown');
  const [recentAlert, setRecentAlert] = useState(null);

  // Controls. isArmed and loudAlarm mirror the shadow's desired state;
  // deviceArmed is what the board says it has applied.
  const [isArmed, setIsArmed] = useState(false);
  const [deviceArmed, setDeviceArmed] = useState(null);
  const [loudAlarm, setLoudAlarm] = useState(LOUD_ALARM_DEFAULT);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const [showDebug, setShowDebug] = useState(false);
  const [identityId, setIdentityId] = useState('');
  const [lastPublish, setLastPublish] = useState('none');
  const [lastShadow, setLastShadow] = useState('none');

  // Animation value for the flashing alert card
  const flashAnim = useRef(new Animated.Value(0)).current;

  const triggerFlash = () => {
    Animated.sequence([
      Animated.timing(flashAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 0, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 0, duration: 1000, useNativeDriver: false }),
    ]).start();
  };

  useEffect(() => {
    let alertSub;
    let shadowSub;
    let reconnectTimer;

    const hubListener = Hub.listen('pubsub', ({ payload }) => {
      if (payload.event === CONNECTION_STATE_CHANGE) {
        const nextState = payload.data.connectionState;
        console.log('MQTT connection state:', nextState);
        const wasConnected = isConnected(mqttStateRef.current);
        mqttStateRef.current = nextState;
        setMqttState(nextState);
        // After a reconnect the controls may be out of date: read the shadow again.
        if (!wasConnected && isConnected(nextState)) {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(requestShadow, 500);
        }
      }
    });

    // Coming back to the app: the shadow may have changed while it was in the background.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && isConnected(mqttStateRef.current)) requestShadow();
    });

    const setupSubscriptions = async () => {
      try {
        const session = await fetchAuthSession();
        if (!session.credentials) {
          throw new Error('No Cognito credentials yet. Sign out and sign back in.');
        }
        console.log('MQTT using identity:', session.identityId);
        setIdentityId(session.identityId || '');

        // 1. Live alerts
        alertSub = pubsub.subscribe({ topics: ALERT_TOPIC }).subscribe({
          next: (payload) => {
            console.log('Alert received via MQTT:', payload);

            // Safely parse the payload regardless of how Amplify wraps it
            const alertData = payload?.value || payload?.data || payload || {};
            setRecentAlert(alertData);
            triggerFlash();
          },
          error: (error) => console.error('Alert Subscription Error:', error),
        });

        // 2. The board's shadow
        const applyShadow = (payload) => {
          console.log('Shadow payload:', payload);
          const data = payload?.value || payload?.data || payload || {};
          const reported = data?.state?.reported || {};
          const desired = data?.state?.desired || {};
          setLastShadow(JSON.stringify({ desired, reported }, null, 2));

          if (typeof reported.status === 'string') {
            setDeviceStatus(reported.status);
          }
          if (typeof reported.systemArmed === 'boolean') {
            setDeviceArmed(reported.systemArmed);
          }

          // Only keys in this message's desired state may move a control.
          // A device report does not include desired, and must not flip the controls back.
          if (typeof desired.systemArmed === 'boolean') {
            setIsArmed(desired.systemArmed);
          }
          if (isLoudAlarmSetting(desired.loudAlarm)) {
            setLoudAlarm(desired.loudAlarm);
          }
        };

        shadowSub = pubsub
          .subscribe({ topics: [`${SHADOW_TOPIC}/update/accepted`, `${SHADOW_TOPIC}/get/accepted`] })
          .subscribe({
            next: applyShadow,
            error: (error) => console.error('Shadow Subscription Error:', error),
          });

        await requestShadow();
        setIsReady(true);
      } catch (err) {
        console.error('Failed to setup subscriptions:', err);
        Alert.alert('Connection Error', 'Could not connect to Smart Sentry. Sign out and sign back in.');
        setIsReady(true);
      }
    };

    setupSubscriptions();

    // This phone's push registration
    syncPush().then(({ enabled, problem }) => {
      setPushEnabled(enabled);
      if (problem) Alert.alert('Push notifications are off', problem.message);
    });

    // Cleanup function runs on unmount to prevent memory leaks and dangling WebSockets
    return () => {
      console.log('Tearing down MQTT subscriptions');
      hubListener();
      appStateSub.remove();
      clearTimeout(reconnectTimer);
      if (alertSub) alertSub.unsubscribe();
      if (shadowSub) shadowSub.unsubscribe();
    };
  }, []);

  if (!isReady) {
    return (
      <View style={[styles.container, styles.centerElements]}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.loadingText}>Connecting to Smart Sentry...</Text>
      </View>
    );
  }

  // Write one key of the shadow's desired state. The control moves at once and
  // moves back if the cloud could not be reached.
  const updateCloudSetting = async (key, newValue, previousValue, setterCallback) => {
    setterCallback(newValue);
    console.log(`Setting ${key} to:`, newValue);

    try {
      if (!isConnected(mqttStateRef.current)) {
        throw new Error('Not connected.');
      }
      await pubsub.publish({
        topics: `${SHADOW_TOPIC}/update`,
        message: { state: { desired: { [key]: newValue } } },
      });
      setLastPublish(`${key}=${String(newValue)}`);
    } catch (error) {
      console.error('Shadow publish failed:', error);
      setterCallback(previousValue);
      Alert.alert('Not saved', 'Could not reach Smart Sentry. Check your connection and try again.');
    }
  };

  const toggleSystemArmed = (value) => updateCloudSetting('systemArmed', value, isArmed, setIsArmed);
  const changeLoudAlarm = (value) => updateCloudSetting('loudAlarm', value, loudAlarm, setLoudAlarm);

  const togglePush = async (value) => {
    setPushEnabled(value);
    setPushBusy(true);
    try {
      if (value) await enablePush();
      else await disablePush();
    } catch (error) {
      setPushEnabled(!value);
      const message = error?.message || 'Something went wrong. Try again.';
      if (error?.code === 'permission') {
        Alert.alert('Notifications are off', message, [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]);
      } else {
        Alert.alert(value ? 'Could not turn on push notifications' : 'Could not turn off push notifications', message);
      }
    } finally {
      setPushBusy(false);
    }
  };

  const appConnected = isConnected(mqttState);
  const status = deviceStatus.toLowerCase();
  const deviceOnline = status === 'online';
  const hardwareLabel = deviceOnline ? 'Online' : status === 'offline' ? 'Offline' : 'Unknown';

  // The one line that says what is going on, most pressing first
  let state;
  if (!appConnected) {
    state = { color: colors.warning, title: 'Reconnecting', body: 'No connection to the cloud. Controls are paused until it is back.' };
  } else if (!deviceOnline) {
    state = {
      color: status === 'offline' ? colors.danger : colors.textFaint,
      title: status === 'offline' ? 'Device offline' : 'Waiting for the device',
      body: 'The sentry is not reporting. Check its power and Wi-Fi.',
    };
  } else if (!isArmed) {
    state = { color: colors.textFaint, title: 'Disarmed', body: 'The sentry is on, but it sends no alerts.' };
  } else if (deviceArmed !== true) {
    state = { color: colors.warning, title: 'Arming', body: 'Waiting for the sentry to confirm.' };
  } else {
    state = { color: colors.accent, title: 'Armed', body: 'Listening for glass breaking, gunshots and alarms.' };
  }

  const alert = recentAlert ? describeAlert(recentAlert) : null;
  const alertColors = alert ? kindColors[alert.kind] : null;
  const loudHint = LOUD_ALARM_OPTIONS.find((option) => option.value === loudAlarm)?.hint;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* What the sentry is doing */}
      <View style={styles.card}>
        <View style={styles.stateRow}>
          <View style={[styles.stateRing, { borderColor: state.color }]}>
            <View style={[styles.stateCore, { backgroundColor: state.color }]} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.stateTitle}>{state.title}</Text>
            <Text style={styles.stateBody}>{state.body}</Text>
          </View>
        </View>

        <View style={styles.divider} />

        <View style={styles.statusRow}>
          <View style={styles.statusCell}>
            <Text style={styles.label}>Connection</Text>
            <View style={styles.statusValueRow}>
              <View style={[styles.statusDot, { backgroundColor: appConnected ? colors.accent : colors.warning }]} />
              <Text style={styles.statusText}>{appConnected ? 'Connected' : 'Not connected'}</Text>
            </View>
          </View>
          <View style={styles.statusCell}>
            <Text style={styles.label}>Device</Text>
            <View style={styles.statusValueRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: deviceOnline ? colors.accent : status === 'offline' ? colors.danger : colors.textFaint },
                ]}
              />
              <Text style={styles.statusText}>{hardwareLabel}</Text>
            </View>
          </View>
        </View>
      </View>

      {/* The latest live alert, until it is dismissed */}
      {alert ? (
        <Animated.View
          style={[
            styles.alertCard,
            {
              borderColor: alertColors.solid,
              backgroundColor: flashAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [alertColors.soft, alertColors.flash],
              }),
            },
          ]}
        >
          <View style={styles.alertHeader}>
            <Text style={[styles.alertKicker, { color: alertColors.solid }]}>
              {alert.kind === 'threat' ? 'ALERT' : alert.kind === 'loud' ? 'LOUD SOUND' : 'NOTICE'}
            </Text>
            <Text style={styles.alertTime}>
              {formatDay(alert.time)} {formatTime(alert.time)}
            </Text>
          </View>
          <Text style={styles.alertTitle}>{alert.title}</Text>
          {alert.details.length ? <Text style={styles.alertDetails}>{alert.details.join('  ·  ')}</Text> : null}
          {alert.note ? <Text style={styles.alertNote}>{alert.note}</Text> : null}
          <View style={styles.alertActions}>
            <Pressable style={styles.alertButton} onPress={() => navigation.navigate('History')}>
              <Text style={styles.alertButtonText}>Event log</Text>
            </Pressable>
            <Pressable style={styles.alertButton} onPress={() => setRecentAlert(null)}>
              <Text style={styles.alertButtonText}>Dismiss</Text>
            </Pressable>
          </View>
        </Animated.View>
      ) : null}

      {/* Controls */}
      <Text style={styles.sectionTitle}>Controls</Text>
      <View style={styles.card}>
        <View style={styles.controlRow}>
          <View style={styles.flex}>
            <Text style={styles.controlLabel}>Armed</Text>
            <Text style={styles.controlHint}>Arm when the house is empty. Disarmed, no alerts are sent.</Text>
          </View>
          <Switch
            trackColor={{ false: colors.switchOff, true: colors.accent }}
            thumbColor={isArmed ? '#fff' : '#888'}
            ios_backgroundColor={colors.switchOff}
            onValueChange={toggleSystemArmed}
            value={isArmed}
            disabled={!appConnected}
            accessibilityLabel="Armed"
          />
        </View>

        <View style={styles.divider} />

        <Text style={styles.controlLabel}>Loud sound alarm</Text>
        <Text style={[styles.controlHint, styles.controlHintSpaced]}>
          Alerts when the room gets much louder than normal, even if no threat is recognised.
        </Text>
        <SegmentedControl
          options={LOUD_ALARM_OPTIONS}
          value={loudAlarm}
          onChange={changeLoudAlarm}
          disabled={!appConnected}
        />
        {loudHint ? <Text style={styles.segmentHint}>{loudHint}</Text> : null}

        <View style={styles.divider} />

        <View style={styles.controlRow}>
          <View style={styles.flex}>
            <Text style={styles.controlLabel}>Push notifications</Text>
            <Text style={styles.controlHint}>Send alerts to this phone, even when the app is closed.</Text>
          </View>
          {pushBusy ? <ActivityIndicator color={colors.accent} style={styles.controlSpinner} /> : null}
          <Switch
            trackColor={{ false: colors.switchOff, true: colors.accent }}
            thumbColor={pushEnabled ? '#fff' : '#888'}
            ios_backgroundColor={colors.switchOff}
            onValueChange={togglePush}
            value={pushEnabled}
            disabled={pushBusy}
            accessibilityLabel="Push notifications"
          />
        </View>
      </View>

      <Pressable style={styles.debugToggle} onPress={() => setShowDebug((open) => !open)}>
        <Text style={styles.debugToggleText}>{showDebug ? 'Hide debug' : 'Debug'}</Text>
      </Pressable>
      {showDebug ? (
        <View style={styles.debugBox}>
          <Text style={styles.debugLine}>MQTT: {mqttState}</Text>
          <Text style={styles.debugLine} selectable>Identity: {identityId || 'none'}</Text>
          <Text style={styles.debugLine}>Last publish: {lastPublish}</Text>
          <Text style={styles.debugLine}>Device raw: {deviceStatus}</Text>
          <Text style={styles.debugLine}>Device armed: {String(deviceArmed)}</Text>
          <Text style={styles.debugLine}>Last shadow:</Text>
          <Text style={styles.debugJson}>{lastShadow}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 48,
  },
  centerElements: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
  loadingText: {
    color: colors.accent,
    marginTop: 15,
    fontFamily: mono,
  },
  card: {
    backgroundColor: colors.card,
    padding: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 16,
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  stateRing: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateCore: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  stateTitle: {
    color: colors.text,
    fontSize: 26,
    fontWeight: '700',
  },
  stateBody: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 19,
    marginTop: 2,
  },
  statusRow: {
    flexDirection: 'row',
    gap: 16,
  },
  statusCell: {
    flex: 1,
  },
  label: {
    color: colors.textMuted,
    fontSize: 12,
    letterSpacing: 0.6,
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  statusValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  statusText: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
  },
  alertCard: {
    marginTop: 16,
    padding: 18,
    borderRadius: 12,
    borderWidth: 1,
  },
  alertHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  alertKicker: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
  alertTime: {
    color: colors.textMuted,
    fontSize: 13,
  },
  alertTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
  },
  alertDetails: {
    color: colors.text,
    fontSize: 14,
    marginTop: 6,
  },
  alertNote: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 19,
    marginTop: 8,
  },
  alertActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  alertButton: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertButtonText: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 28,
    marginBottom: 10,
    marginLeft: 4,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  controlLabel: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  controlHint: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 3,
  },
  controlHintSpaced: {
    marginBottom: 12,
  },
  controlSpinner: {
    marginRight: 4,
  },
  segmentHint: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 10,
  },
  debugToggle: {
    marginTop: 24,
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  debugToggleText: {
    color: colors.textFaint,
    fontSize: 13,
  },
  debugBox: {
    marginTop: 8,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#101010',
    borderWidth: 1,
    borderColor: colors.border,
  },
  debugLine: {
    color: colors.textMuted,
    fontSize: 12,
    fontFamily: mono,
    marginBottom: 6,
  },
  debugJson: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: mono,
  },
});

export default DashboardScreen;
