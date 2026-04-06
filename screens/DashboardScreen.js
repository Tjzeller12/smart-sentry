/**
 * DashboardScreen.js
 * 
 * The main UI for Smart Sentry.
 * Subscribes to the AWS IoT Core MQTT topic 'sentry/alerts' for real-time alerts.
 * Subscribes to the ESP32 AWS IoT Device Shadow to display Online/Offline hardware status.
 */

import { PubSub } from '@aws-amplify/pubsub'; // Amplify v6 PubSub API
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

const pubsub = new PubSub({
  region: process.env.EXPO_PUBLIC_AWS_REGION,
  endpoint: `wss://${process.env.EXPO_PUBLIC_IOT_ENDPOINT}/mqtt`
});

const DashboardScreen = () => {
  const [isReady, setIsReady] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState('Checking...');
  const [recentAlert, setRecentAlert] = useState(null);
  
  // UI Control states
  const [isArmed, setIsArmed] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [soundProfilesEnabled, setSoundProfilesEnabled] = useState(false);
  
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

    const setupSubscriptions = async () => {
      try {
        // 1. Subscribe to Real-Time Alerts topic ('sentry/alerts')
        alertSub = pubsub.subscribe({ topics: 'sentry/alerts' }).subscribe({
          next: (payload) => {
            console.log('Alert received via MQTT:', payload);
            
            // Safely parse the payload regardless of how Amplify wraps it
            const alertData = payload?.value || payload?.data || payload || {};
            setRecentAlert(alertData);
            triggerFlash();

            // When a gunshot hits the cloud, pop an alert on the app screen instantly
            if (alertData.alertType === 'Gunshot' || alertData.message === 'Gunshot') {
              Alert.alert(
                "CRITICAL ALERT ⚠️", 
                `Gunshot detected! Confidence: ${(alertData.confidenceScore || 1) * 100}%`
              );
            }
          },
          error: (error) => console.error('Alert Subscription Error:', error),
        });

        // 2. Subscribe to Device Shadow (Assuming standard AWS IoT shadow topics)
        // Topic: $aws/things/SmartSentry_ESP32/shadow/update/accepted
        const shadowTopic = '$aws/things/SmartSentry_ESP32/shadow/update/accepted';
        shadowSub = pubsub.subscribe({ topics: shadowTopic }).subscribe({
          next: (payload) => {
            console.log('Shadow state updated:', payload);
            // Assuming the payload contains a state.reported.status indicating "Online" / "Offline"
            const data = payload?.value || payload?.data || payload || {};
            if (data?.state?.reported?.status) {
              setDeviceStatus(data.state.reported.status);
            }
          },
          error: (error) => console.error('Shadow Subscription Error:', error),
        });

        setIsReady(true);
      } catch (err) {
        console.error('Failed to setup subscriptions:', err);
      }
    };

    setupSubscriptions();

    // Cleanup function runs on unmount to prevent memory leaks and dangling WebSockets
    return () => {
      console.log('Tearing down MQTT subscriptions');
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
      // Blast the desired state up to the cloud (Amplify v6 Syntax)
      await pubsub.publish({ topics: shadowTopic, message: shadowPayload });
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

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Real-time Flashing Alert Banner */}
      <Animated.View style={[styles.alertBanner, { backgroundColor: bannerBackgroundColor }]}>
        <Text style={styles.alertText}>
          {recentAlert ? `⚠️ ALERT INTRUSION DETECTED: ${recentAlert.message || 'Unknown Object'}` : 'SYSTEM SECURE'}
        </Text>
      </Animated.View>

      {/* Hardware Status Display */}
      <View style={styles.statusContainer}>
        <Text style={styles.label}>ESP32 Hardware Status</Text>
        <View style={styles.statusBadge}>
          {/* Green dot for online, Red for offline */}
          <View style={[
            styles.statusDot, 
            { backgroundColor: deviceStatus.toLowerCase() === 'online' ? '#00ffcc' : '#ff0033' }
          ]} />
          <Text style={styles.statusText}>{deviceStatus}</Text>
        </View>
      </View>

      <View style={styles.infoBox}>
        <Text style={styles.infoTitle}>Sentry Active</Text>
        <Text style={styles.infoDesc}>Monitoring zones via ESP32 sensor cluster. WebSocket connections alive.</Text>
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
    paddingBottom: 40,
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
  },
  statusContainer: {
    backgroundColor: '#141414',
    padding: 20,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#222',
  },
  label: {
    color: '#888',
    fontSize: 14,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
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
  infoBox: {
    marginTop: 30,
    padding: 20,
    borderLeftWidth: 4,
    borderLeftColor: '#00ffcc',
    backgroundColor: '#0f1a1a', // slight cyan tint
  },
  infoTitle: {
    color: '#00ffcc',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  infoDesc: {
    color: '#aaa',
    fontSize: 14,
    lineHeight: 20,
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
  }
});

export default DashboardScreen;
