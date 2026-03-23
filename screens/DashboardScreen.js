/**
 * DashboardScreen.js
 * 
 * The main UI for Smart Sentry.
 * Subscribes to the AWS IoT Core MQTT topic 'sentry/alerts' for real-time alerts.
 * Subscribes to the ESP32 AWS IoT Device Shadow to display Online/Offline hardware status.
 */

import { PubSub } from '@aws-amplify/pubsub'; // Amplify v6 PubSub API
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, StyleSheet, Text, View } from 'react-native';

const pubsub = new PubSub({
  region: process.env.EXPO_PUBLIC_AWS_REGION,
  endpoint: `wss://${process.env.EXPO_PUBLIC_IOT_ENDPOINT}/mqtt`
});

const DashboardScreen = () => {
  const [isReady, setIsReady] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState('Checking...');
  const [recentAlert, setRecentAlert] = useState(null);
  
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
          next: ({ data }) => {
            console.log('Alert received via MQTT:', data);
            setRecentAlert(data);
            triggerFlash();
          },
          error: (error) => console.error('Alert Subscription Error:', error),
        });

        // 2. Subscribe to Device Shadow (Assuming standard AWS IoT shadow topics)
        // Topic: $aws/things/ESP32_Smart_Sentry/shadow/update/accepted
        const shadowTopic = '$aws/things/ESP32_Smart_Sentry/shadow/update/accepted';
        shadowSub = pubsub.subscribe({ topics: shadowTopic }).subscribe({
          next: ({ data }) => {
            console.log('Shadow state updated:', data);
            // Assuming the payload contains a state.reported.status indicating "Online" / "Offline"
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

  return (
    <View style={styles.container}>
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
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    padding: 20,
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
  }
});

export default DashboardScreen;
