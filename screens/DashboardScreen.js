/**
 * DashboardScreen.js
 * 
 * The main UI for Smart Sentry.
 * Subscribes to the AWS IoT Core MQTT topic 'sentry/alerts' for real-time alerts.
 * Subscribes to the ESP32 AWS IoT Device Shadow to display Online/Offline hardware status.
 */

import { CONNECTION_STATE_CHANGE, ConnectionState, PubSub } from '@aws-amplify/pubsub';
import { fetchAuthSession } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

const pubsub = new PubSub({
  region: process.env.EXPO_PUBLIC_AWS_REGION,
  endpoint: `wss://${process.env.EXPO_PUBLIC_IOT_ENDPOINT}/mqtt`
});

const DashboardScreen = () => {
  const [isReady, setIsReady] = useState(false);
  const [mqttState, setMqttState] = useState(ConnectionState.Disconnected);
  const mqttStateRef = useRef(ConnectionState.Disconnected);
  const [deviceStatus, setDeviceStatus] = useState('Unknown');
  const [recentAlert, setRecentAlert] = useState(null);
  
  // UI Control states
  const [isArmed, setIsArmed] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [soundProfilesEnabled, setSoundProfilesEnabled] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [identityId, setIdentityId] = useState('');
  const [lastPublish, setLastPublish] = useState('none');
  const [lastShadow, setLastShadow] = useState('none');
  
  // Animation value for the flashing red banner
  const flashAnim = useRef(new Animated.Value(0)).current;

  // Trigger a flashing animation when an alert is received
  const triggerFlash = () => {
    Animated.sequence([
      Animated.timing(flashAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 0, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
      Animated.timing(flashAnim, { toValue: 0, duration: 1000, useNativeDriver: false })
    ]).start();
  };

  useEffect(() => {
    let alertSub;
    let shadowSub;

    const hubListener = Hub.listen('pubsub', ({ payload }) => {
      if (payload.event === CONNECTION_STATE_CHANGE) {
        const nextState = payload.data.connectionState;
        console.log('MQTT connection state:', nextState);
        mqttStateRef.current = nextState;
        setMqttState(nextState);
      }
    });

    const setupSubscriptions = async () => {
      try {
        const session = await fetchAuthSession();
        if (!session.credentials) {
          throw new Error('No Cognito credentials yet. Sign out and sign back in.');
        }
        console.log('MQTT using identity:', session.identityId);
        setIdentityId(session.identityId || '');

        // 1. Subscribe to Real-Time Alerts topic ('sentry/alerts')
        alertSub = pubsub.subscribe({ topics: 'sentry/alerts' }).subscribe({
          next: (payload) => {
            console.log('Alert received via MQTT:', payload);
            
            // Safely parse the payload regardless of how Amplify wraps it
            const alertData = payload?.value || payload?.data || payload || {};
            setRecentAlert(alertData);
            triggerFlash();
          },
          error: (error) => console.error('Alert Subscription Error:', error),
        });

        const applyShadow = (payload) => {
          console.log('Shadow payload:', payload);
          const data = payload?.value || payload?.data || payload || {};
          const reported = data?.state?.reported || {};
          const desired = data?.state?.desired || {};
          setLastShadow(JSON.stringify({ desired, reported }, null, 2));

          if (reported.status) {
            setDeviceStatus(reported.status);
          }

          // Only keys in this message's desired state may move a switch.
          // A device report does not include desired, and must not flip the controls back.
          if (typeof desired.systemArmed === 'boolean') {
            setIsArmed(desired.systemArmed);
          }
          if (typeof desired.pushNotifications === 'boolean') {
            setNotificationsEnabled(desired.pushNotifications);
          }
          if (typeof desired.soundProfiles === 'boolean') {
            setSoundProfilesEnabled(desired.soundProfiles);
          }
        };

        const shadowTopics = [
          '$aws/things/SmartSentry_ESP32/shadow/update/accepted',
          '$aws/things/SmartSentry_ESP32/shadow/get/accepted',
        ];
        shadowSub = pubsub.subscribe({ topics: shadowTopics }).subscribe({
          next: applyShadow,
          error: (error) => console.error('Shadow Subscription Error:', error),
        });

        await pubsub.publish({
          topics: '$aws/things/SmartSentry_ESP32/shadow/get',
          message: {},
        });

        setIsReady(true);
      } catch (err) {
        console.error('Failed to setup subscriptions:', err);
        Alert.alert('Connection Error', 'Could not connect. Sign out and sign back in.');
        setIsReady(true);
      }
    };

    setupSubscriptions();

    // Cleanup function runs on unmount to prevent memory leaks and dangling WebSockets
    return () => {
      console.log('Tearing down MQTT subscriptions');
      hubListener();
      if (alertSub) alertSub.unsubscribe();
      if (shadowSub) shadowSub.unsubscribe();
    };
  }, []);

  if (!isReady) {
    return (
      <View style={[styles.container, styles.centerElements]}>
        <ActivityIndicator size="large" color="#00ffcc" />
        <Text style={styles.loadingText}>Connecting to Smart Sentry...</Text>
      </View>
    );
  }

  // Interpolating background color for the flashing banner effect
  const bannerBackgroundColor = flashAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['transparent', 'rgba(255, 0, 51, 0.8)'] // Flashing Red
  });

  // 2. Control the Hardware (Updating the Shadow)
  const updateCloudSetting = async (key, newValue, setterCallback) => {
    setterCallback(newValue); // Update the UI instantly
    console.log(`Attempting to toggle ${key} to:`, newValue);

    // Using the same device name from the subscription logic
    const shadowTopic = '$aws/things/SmartSentry_ESP32/shadow/update';
    const shadowPayload = {
      state: {
        desired: {
          [key]: newValue
        }
      }
    };

    try {
      if (mqttStateRef.current !== ConnectionState.Connected && mqttStateRef.current !== ConnectionState.ConnectedPendingKeepAlive) {
        throw new Error('Not connected. Wait until the status says Connected, then try again.');
      }
      // Blast the desired state up to the cloud (Amplify v6 Syntax)
      await pubsub.publish({ topics: shadowTopic, message: shadowPayload });
      setLastPublish(`${key}=${String(newValue)}`);
      console.log('✅ Shadow Publish Success! Sent:', shadowPayload);
    } catch (error) {
      console.error('❌ Shadow Publish Failed:', error);
      Alert.alert("Network Error", `Failed to sync ${key} state with the cloud.`);
      // Revert the slider if the cloud request fails
      setterCallback(!newValue); 
    }
  };

  const toggleSystemArmed = (val) => updateCloudSetting('systemArmed', val, setIsArmed);
  const toggleNotifications = (val) => updateCloudSetting('pushNotifications', val, setNotificationsEnabled);
  const toggleSoundProfiles = (val) => updateCloudSetting('soundProfiles', val, setSoundProfilesEnabled);

  const appConnected = mqttState === ConnectionState.Connected || mqttState === ConnectionState.ConnectedPendingKeepAlive;
  const hardwareLabel = deviceStatus.toLowerCase() === 'online'
    ? 'Online'
    : deviceStatus.toLowerCase() === 'offline'
      ? 'Offline'
      : 'Status unknown';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator
    >
      <Pressable onPress={() => setRecentAlert(null)}>
        <Animated.View style={[styles.alertBanner, { backgroundColor: bannerBackgroundColor }]}>
          <Text style={styles.alertText}>
            {recentAlert ? `⚠️ ALERT INTRUSION DETECTED: ${recentAlert.message || 'Unknown Object'}` : 'SYSTEM SECURE'}
          </Text>
          {recentAlert ? <Text style={styles.dismissText}>Tap to dismiss</Text> : null}
        </Animated.View>
      </Pressable>

      <View style={styles.statusContainer}>
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, { backgroundColor: appConnected ? '#00ffcc' : '#ffb020' }]} />
          <View>
            <Text style={styles.label}>Connection</Text>
            <Text style={styles.statusText}>{appConnected ? 'Connected' : 'Not connected'}</Text>
          </View>
        </View>
        <View style={styles.statusRow}>
          <View style={[
            styles.statusDot,
            { backgroundColor: hardwareLabel === 'Online' ? '#00ffcc' : hardwareLabel === 'Offline' ? '#ff0033' : '#666' }
          ]} />
          <View>
            <Text style={styles.label}>Device</Text>
            <Text style={styles.statusText}>{hardwareLabel}</Text>
          </View>
        </View>
      </View>

      {/* Control Panel */}
      <View style={styles.controlPanel}>
        <Text style={styles.controlPanelTitle}>System Controls</Text>
        
        <View style={styles.controlRow}>
          <Text style={styles.controlLabel}>System Armed</Text>
          <Switch
            trackColor={{ false: '#333', true: '#00ffcc' }}
            thumbColor={isArmed ? '#fff' : '#888'}
            onValueChange={toggleSystemArmed}
            value={isArmed}
          />
        </View>

        <View style={styles.controlRow}>
          <Text style={styles.controlLabel}>Push Notifications</Text>
          <Switch
            trackColor={{ false: '#333', true: '#00ffcc' }}
            thumbColor={notificationsEnabled ? '#fff' : '#888'}
            onValueChange={toggleNotifications}
            value={notificationsEnabled}
          />
        </View>

        <View style={styles.controlRow}>
          <Text style={styles.controlLabel}>Sound Profiles</Text>
          <Switch
            trackColor={{ false: '#333', true: '#00ffcc' }}
            thumbColor={soundProfilesEnabled ? '#fff' : '#888'}
            onValueChange={toggleSoundProfiles}
            value={soundProfilesEnabled}
          />
        </View>
      </View>

      <Pressable style={styles.debugToggle} onPress={() => setShowDebug((open) => !open)}>
        <Text style={styles.debugToggleText}>{showDebug ? 'Hide debug' : 'Debug'}</Text>
      </Pressable>
      {showDebug ? (
        <View style={styles.debugBox}>
          <Text style={styles.debugLine}>MQTT: {mqttState}</Text>
          <Text style={styles.debugLine}>Identity: {identityId || 'none'}</Text>
          <Text style={styles.debugLine}>Last publish: {lastPublish}</Text>
          <Text style={styles.debugLine}>Device raw: {deviceStatus}</Text>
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
    backgroundColor: '#0a0a0a',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 120,
  },
  centerElements: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#00ffcc',
    marginTop: 15,
    fontFamily: 'monospace',
  },
  alertBanner: {
    padding: 20,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ff0033',
    marginBottom: 30,
    justifyContent: 'center',
    alignItems: 'center',
  },
  alertText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: 'bold',
    fontFamily: 'monospace',
    textAlign: 'center',
  },
  dismissText: {
    color: '#aaa',
    fontSize: 12,
    marginTop: 8,
  },
  statusContainer: {
    backgroundColor: '#141414',
    padding: 20,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#222',
    gap: 18,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  label: {
    color: '#888',
    fontSize: 13,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  statusDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 10,
  },
  statusText: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '600',
  },
  controlPanel: {
    marginTop: 30,
    backgroundColor: '#141414',
    padding: 20,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#222',
  },
  controlPanelTitle: {
    color: '#888',
    fontSize: 14,
    marginBottom: 15,
    textTransform: 'uppercase',
  },
  controlRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  controlLabel: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '500',
  },
  debugToggle: {
    marginTop: 24,
    alignSelf: 'flex-start',
    paddingVertical: 8,
  },
  debugToggleText: {
    color: '#666',
    fontSize: 13,
  },
  debugBox: {
    marginTop: 8,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#101010',
    borderWidth: 1,
    borderColor: '#222',
  },
  debugLine: {
    color: '#8d8d8d',
    fontSize: 12,
    fontFamily: 'monospace',
    marginBottom: 6,
  },
  debugJson: {
    color: '#8d8d8d',
    fontSize: 11,
    fontFamily: 'monospace',
  },
});

export default DashboardScreen;
