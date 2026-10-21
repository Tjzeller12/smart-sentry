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

import { withAuthenticator } from '@aws-amplify/ui-react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'react-native';

// Initialize AWS configuration BEFORE rendering any components
import './awsConfig';

// Screen Imports
import DashboardScreen from './screens/DashboardScreen';
import HistoryScreen from './screens/HistoryScreen';

const Tab = createBottomTabNavigator();

// Custom Dark Theme for the App (Security Aesthetic)
const SmartSentryTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: '#00ffcc', // Cyberpunk/Security cyan accent
    background: '#0a0a0a', // Deep dark background
    card: '#141414', // Slightly lighter dark for headers/tabs
    text: '#ffffff',
    border: '#222222',
  },
};

const App = () => {
  return (
    <NavigationContainer theme={SmartSentryTheme}>
      <StatusBar barStyle="light-content" backgroundColor="#0a0a0a" />
      <Tab.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: '#141414', borderBottomWidth: 1, borderBottomColor: '#222' },
          headerTintColor: '#00ffcc',
          tabBarStyle: { backgroundColor: '#141414', borderTopWidth: 1, borderTopColor: '#222' },
          tabBarActiveTintColor: '#00ffcc',
          tabBarInactiveTintColor: '#666',
        }}
      >
        <Tab.Screen 
          name="Dashboard" 
          component={DashboardScreen} 
          options={{ title: 'Live Dash' }} 
        />
        <Tab.Screen 
          name="History" 
          component={HistoryScreen} 
          options={{ title: 'Event Logs' }} 
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
};

// Wrap the root component to enforce Cognito Authentication
// Only Authenticated users will be able to view the Dashboard and History Tab
export default withAuthenticator(App);
