/**
 * config.js
 *
 * Names of the cloud resources the app talks to. The device side of these is
 * fixed by the firmware (Smart_Sentry_Model/docs/AWS_IOT.md).
 */

export const AWS_REGION = process.env.EXPO_PUBLIC_AWS_REGION || 'us-east-1';
export const IOT_ENDPOINT = process.env.EXPO_PUBLIC_IOT_ENDPOINT;

export const THING_NAME = 'SmartSentry_ESP32';
export const ALERT_TOPIC = 'sentry/alerts';
export const SHADOW_TOPIC = `$aws/things/${THING_NAME}/shadow`;

export const EVENTS_TABLE = 'SmartSentryEvents';
// Created by cloud/push-stack.yaml
export const PUSH_TOKENS_TABLE = 'SmartSentryPushTokens';
