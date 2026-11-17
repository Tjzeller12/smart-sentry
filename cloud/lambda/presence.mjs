/**
 * presence.mjs
 *
 * Writes reported.status "Offline" to the board's shadow when it drops off
 * AWS IoT. The board writes "Online" each time it connects, and cannot write
 * anything once it has lost power or Wi-Fi, so without this the app shows
 * "Online" for a board that is gone (Smart_Sentry_Model/docs/AWS_IOT.md).
 *
 * AWS IoT can deliver a disconnect late, after the board is already back.
 * The shadow keeps the time of the last "Online", so a disconnect that is not
 * newer than it is ignored.
 *
 * The AWS calls are passed in (index.mjs), so `node --test` can run this.
 */

const MAX_TRIES = 3;

/**
 * @param event        an AWS IoT lifecycle event ($aws/events/presence/disconnected/<clientId>)
 * @param thingName    the board's Thing name, which is also its MQTT client ID
 * @param getShadow    async () => the shadow document (object)
 * @param updateShadow async (document) => void; rejects with name 'ConflictException' on a version mismatch
 * @returns {string} what was done
 */
export async function markOffline({ event, thingName, getShadow, updateShadow }) {
  if (!event || event.eventType !== 'disconnected' || event.clientId !== thingName) {
    return 'ignored: not a disconnect of the board';
  }
  // A new connection took the client ID over: the board is connected.
  if (event.disconnectReason === 'DUPLICATE_CLIENTID') {
    return 'ignored: the board reconnected';
  }
  const disconnectedAt = Math.floor(Number(event.timestamp) / 1000);

  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const shadow = await getShadow();
    if (shadow.state?.reported?.status === 'Offline') return 'already offline';

    // Shadow metadata is in Unix seconds
    const statusAt = shadow.metadata?.reported?.status?.timestamp ?? 0;
    if (Number.isFinite(disconnectedAt) && statusAt >= disconnectedAt) {
      return 'ignored: the board reported Online after this disconnect';
    }

    try {
      // `version` makes the write fail if the shadow changed since it was read
      await updateShadow({ state: { reported: { status: 'Offline' } }, version: shadow.version });
      return 'marked offline';
    } catch (err) {
      if (err?.name !== 'ConflictException' || attempt === MAX_TRIES) throw err;
    }
  }
  return 'gave up';
}
