/**
 * App.js
 * 
 * Root component of the Smart Sentry application.
 * Wrapped in AWS Amplify Authenticator for secure access (only logged in users).
 * Implements React Navigation (Tabs) with a dark-mode security aesthetic.
 */

// Critical polyfill specifically required by AWS Amplify v6 in React Native environments
// This MUST execute before ANY other imports (especially aws-amplify)
import 'react-native-get-random-values';

// Paho MQTT (used by Amplify PubSub) writes to localStorage during connect.
// React Native has no localStorage, so Paho fails silently and never joins IoT.
if (typeof global.localStorage === 'undefined') {
  const memoryStore = {};
  global.localStorage = {
    setItem: (key, value) => {
      memoryStore[key] = String(value);
    },
    getItem: (key) => (Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null),
    removeItem: (key) => {
      delete memoryStore[key];
    },
    clear: () => {
      Object.keys(memoryStore).forEach((key) => {
        delete memoryStore[key];
      });
    },
  };
}

import { useAuthenticator, withAuthenticator } from '@aws-amplify/ui-react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StatusBar, Text, View } from 'react-native';

// Initialize AWS configuration BEFORE rendering any components
import './awsConfig';

import { isAlertNotification, releasePushForSignOut } from './lib/push';
import { colors } from './theme';

// Screen Imports
import DashboardScreen from './screens/DashboardScreen';
import HistoryScreen from './screens/HistoryScreen';

const Tab = createBottomTabNavigator();
const navigationRef = createNavigationContainerRef();

function LiveDashIcon({ color }) {
  return (
    <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ position: 'absolute', width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: color }} />
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
    </View>
  );
}

function EventLogsIcon({ color }) {
  return (
    <View style={{ width: 18, height: 16, justifyContent: 'space-between' }}>
      <View style={{ height: 2, borderRadius: 1, backgroundColor: color }} />
      <View style={{ height: 2, borderRadius: 1, backgroundColor: color }} />
      <View style={{ height: 2, width: 12, borderRadius: 1, backgroundColor: color }} />
    </View>
  );
}

// The header's Sign out. This phone's push registration goes first, so a
// signed-out phone stops getting the account's alerts.
function SignOutButton() {
  const { signOut } = useAuthenticator();

  const confirmSignOut = () => {
    Alert.alert('Sign out?', 'This phone will not get alerts until you sign back in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await releasePushForSignOut();
          signOut();
        },
      },
    ]);
  };

  return (
    <Pressable onPress={confirmSignOut} hitSlop={12} style={{ marginRight: 16 }} accessibilityRole="button">
      <Text style={{ color: colors.textMuted, fontSize: 15 }}>Sign out</Text>
    </Pressable>
  );
}

// Custom Dark Theme for the App (Security Aesthetic)
const SmartSentryTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent, // Cyberpunk/Security cyan accent
    background: colors.background, // Deep dark background
    card: colors.card, // Slightly lighter dark for headers/tabs
    text: colors.text,
    border: colors.border,
  },
};

const App = () => {
  // Tapping an alert notification opens the event log, whether the app was
  // open, in the background or closed. `refresh` makes the log reload even if
  // it is already on screen.
  const [navigationReady, setNavigationReady] = useState(false);
  const lastResponse = Notifications.useLastNotificationResponse();
  const handledResponse = useRef(null);

  useEffect(() => {
    if (!navigationReady || !isAlertNotification(lastResponse)) return;
    const id = lastResponse.notification.request.identifier;
    if (handledResponse.current === id) return;
    handledResponse.current = id;
    navigationRef.navigate('History', { refresh: Date.now() });
  }, [navigationReady, lastResponse]);

  return (
    <NavigationContainer theme={SmartSentryTheme} ref={navigationRef} onReady={() => setNavigationReady(true)}>
      <StatusBar barStyle="light-content" backgroundColor={colors.background} />
      <Tab.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
          headerTintColor: colors.accent,
          headerRight: () => <SignOutButton />,
          tabBarStyle: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border },
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.textFaint,
        }}
      >
        <Tab.Screen
          name="Dashboard"
          component={DashboardScreen}
          options={{
            title: 'Live Dash',
            tabBarIcon: ({ color }) => <LiveDashIcon color={color} />,
          }}
        />
        <Tab.Screen
          name="History"
          component={HistoryScreen}
          options={{
            title: 'Event Logs',
            tabBarIcon: ({ color }) => <EventLogsIcon color={color} />,
          }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
};

// Wrap the root component to enforce Cognito Authentication
// Only Authenticated users will be able to view the Dashboard and History Tab
export default withAuthenticator(App);
