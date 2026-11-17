/**
 * index.mjs
 *
 * The two Lambda handlers of cloud/push-stack.yaml. Each is called by an AWS
 * IoT rule with the MQTT message as its event.
 *
 *   alertHandler     sentry/alerts                             -> push to every phone
 *   presenceHandler  $aws/events/presence/disconnected/<thing> -> shadow says Offline
 *
 * The Lambda Node.js runtime provides the AWS SDK and fetch: no dependencies to install.
 */

import { DeleteItemCommand, DynamoDBClient, ScanCommand } from '@aws-sdk/client-dynamodb';
import { GetThingShadowCommand, IoTDataPlaneClient, UpdateThingShadowCommand } from '@aws-sdk/client-iot-data-plane';

import { markOffline } from './presence.mjs';
import { sendAlertPush } from './push.mjs';

const TOKENS_TABLE = process.env.TOKENS_TABLE;
const THING_NAME = process.env.THING_NAME;

const dynamo = new DynamoDBClient({});
const iotData = new IoTDataPlaneClient({});

async function loadTokens() {
  const rows = [];
  let startKey;
  do {
    const page = await dynamo.send(
      new ScanCommand({
        TableName: TOKENS_TABLE,
        ProjectionExpression: 'identityId, #token',
        ExpressionAttributeNames: { '#token': 'token' },
        ExclusiveStartKey: startKey,
      })
    );
    for (const item of page.Items || []) {
      if (item.identityId?.S && item.token?.S) rows.push({ identityId: item.identityId.S, token: item.token.S });
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return rows;
}

const removeToken = ({ identityId, token }) =>
  dynamo.send(
    new DeleteItemCommand({
      TableName: TOKENS_TABLE,
      Key: { identityId: { S: identityId }, token: { S: token } },
    })
  );

export async function alertHandler(event) {
  const result = await sendAlertPush({
    alert: event,
    loadTokens,
    removeToken,
    accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
  });
  console.log('Alert push:', JSON.stringify({ alertType: event?.alertType, timestamp: event?.timestamp, ...result }));
  return result;
}

export async function presenceHandler(event) {
  const outcome = await markOffline({
    event,
    thingName: THING_NAME,
    getShadow: async () => {
      const response = await iotData.send(new GetThingShadowCommand({ thingName: THING_NAME }));
      return JSON.parse(Buffer.from(response.payload).toString('utf8'));
    },
    updateShadow: (document) =>
      iotData.send(new UpdateThingShadowCommand({ thingName: THING_NAME, payload: Buffer.from(JSON.stringify(document)) })),
  });
  console.log('Presence:', JSON.stringify({ clientId: event?.clientId, eventType: event?.eventType, outcome }));
  return outcome;
}
