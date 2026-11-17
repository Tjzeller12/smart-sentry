# Push notifications

How an alert reaches a phone when the app is closed, and the one-time setup.

## How it works

1. The board publishes an alert to `sentry/alerts` (as before).
2. The IoT rule `SmartSentry_Alert_Push` hands it to a Lambda. The existing
   rule `Route_To_DynamoDB` still writes it to `SmartSentryEvents`.
3. The Lambda reads every phone's Expo push token from the
   `SmartSentryPushTokens` table and sends the alert to each through
   [Expo's push service](https://docs.expo.dev/push-notifications/overview/),
   which passes it to APNs (iOS) or FCM (Android).
4. In the app, the dashboard's **Push notifications** switch adds or removes
   this phone's row in that table. It is a setting of the phone, not of the
   board, and is no longer written to the device shadow.

Threats (glass breaking, gunshot, alarm) and loud sounds use two Android
channels, so loud sounds can be made quieter in system settings. Tapping a
notification opens the event log.

The same stack also writes `reported.status: "Offline"` to the board's shadow
when it drops off AWS IoT (rule `SmartSentry_Device_Offline`), so the
dashboard's Device line is true for a board that lost power or Wi-Fi.

Code: `lib/push.js` (phone), `cloud/push-stack.yaml` and `cloud/lambda/` (cloud).

## Setup

### 1. Deploy the backend (once, anyone with AWS credentials)

```bash
./cloud/deploy.sh
```

Creates the CloudFormation stack `smart-sentry-push`: the tokens table, the
two Lambdas and IoT rules, and an inline policy on the app's signed-in role
that lets each user write only their own rows. Re-run it after changing
anything under `cloud/`.

### 2. Give the app an Expo project ID (once)

Push tokens belong to an Expo project. With a free Expo account:

```bash
npm install -g eas-cli
eas login
eas init
```

`eas init` writes `extra.eas.projectId` into `app.json`. Commit that.

### 3. Push credentials

Follow [Expo's push setup guide](https://docs.expo.dev/push-notifications/push-notifications-setup/).
In short:

- **iOS** needs a paid Apple Developer account. Pick a bundle identifier of
  your own in `app.json` first (`com.anonymous.temp-app` is Expo's
  placeholder), then run `eas credentials` and let it create the push key.
  The app must be signed with that team to run on a phone.
- **Android** needs a Firebase project (free), about five minutes
  ([Expo's guide](https://docs.expo.dev/push-notifications/fcm-credentials/)):
  1. In the [Firebase console](https://console.firebase.google.com), create a
     project. Google Analytics is not needed.
  2. Add an Android app to it with the package name `com.anonymous.tempapp`
     (`android.package` in `app.json`). Download `google-services.json`, put
     it in the project root, and set `android.googleServicesFile` to
     `./google-services.json` in `app.json`. It holds no secrets, but it is
     left out of this public repo (`.gitignore`), so each machine that
     builds the Android app needs its own copy.
  3. Project settings > Service accounts > **Generate new private key**.
     This second JSON file is a secret: keep it out of the repo.
  4. On [expo.dev](https://expo.dev), open the project > Credentials >
     Android > add the application identifier `com.anonymous.tempapp` >
     Service credentials > FCM V1 service account key > upload that file.

### 4. Rebuild the app

`expo-notifications` is native code, and steps 2 and 3 change `app.json`:

```bash
npx expo prebuild
npx expo run:ios      # or run:android
```

Expo Go cannot receive these notifications; use a build of the app.

## Testing

**Without any of the setup**, to see how a notification looks and that
tapping it opens the event log, send a simulated one to the iOS simulator:

```bash
xcrun simctl push booted com.anonymous.temp-app cloud/sample-push.apns
```

**End to end**, with the setup done and the switch on: publish a test alert.
This also adds a `SelfTest` row to the event log, like the board's `aws`
console command.

```bash
aws iot-data publish --region us-east-1 --topic sentry/alerts \
  --cli-binary-format raw-in-base64-out \
  --payload "{\"deviceId\":\"SmartSentry_ESP32\",\"timestamp\":$(date +%s),\"alertType\":\"SelfTest\",\"confidenceScore\":0.99,\"decibelLevel\":42}"
```

If nothing arrives, the Lambda's log says what Expo answered for each phone:

```bash
aws logs tail /smart-sentry/alert-push --follow --region us-east-1
```

`InvalidCredentials` there ("Could not find APNs credentials for ...") means
everything up to Expo works and step 3 is not done for that platform.

Unit tests for the alert wording and the Lambda logic: `npm test`.
