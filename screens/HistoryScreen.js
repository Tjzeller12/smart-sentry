/**
 * HistoryScreen.js
 *
 * The event log: every alert the board has sent, newest first, from the
 * 'SmartSentryEvents' DynamoDB table (key: deviceId + timestamp in Unix
 * seconds). Reads it with the AWS SDK for JavaScript (v3) and the signed-in
 * user's Cognito Identity credentials.
 */

import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { useFocusEffect } from '@react-navigation/native';
import { fetchAuthSession } from 'aws-amplify/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { AWS_REGION, EVENTS_TABLE, THING_NAME } from '../config';
import { describeAlert, formatTime, fromDynamoItem, groupByDay } from '../lib/alerts';
import { colors, kindColors } from '../theme';

const PAGE_SIZE = 30;

// One page of events, newest first. startKey continues after the previous page.
async function queryEvents(startKey) {
  const session = await fetchAuthSession();
  if (!session.credentials) {
    throw new Error('Your session has expired. Sign out and sign back in.');
  }

  const client = new DynamoDBClient({ region: AWS_REGION, credentials: session.credentials });
  const response = await client.send(
    new QueryCommand({
      TableName: EVENTS_TABLE,
      KeyConditionExpression: 'deviceId = :deviceId',
      ExpressionAttributeValues: { ':deviceId': { S: THING_NAME } },
      ScanIndexForward: false,
      Limit: PAGE_SIZE,
      ExclusiveStartKey: startKey || undefined,
    })
  );

  return {
    events: (response.Items || []).map((item) => describeAlert(fromDynamoItem(item))),
    nextKey: response.LastEvaluatedKey || null,
  };
}

const EventCard = ({ event }) => {
  const tone = kindColors[event.kind];
  return (
    <View style={[styles.card, { borderLeftColor: tone.solid }]}>
      <View style={styles.cardHeader}>
        <Text style={[styles.title, event.kind === 'test' && styles.titleMuted]} numberOfLines={1}>
          {event.title}
        </Text>
        <Text style={styles.time}>{formatTime(event.time)}</Text>
      </View>
      {event.details.length ? <Text style={styles.details}>{event.details.join('  ·  ')}</Text> : null}
      {event.note && event.kind !== 'test' ? (
        <Text style={[styles.note, event.coverSound && { color: colors.warning }]}>{event.note}</Text>
      ) : null}
    </View>
  );
};

const HistoryScreen = ({ route }) => {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const nextKeyRef = useRef(null);
  const latestRequest = useRef(0);

  // Load the newest page. Replaces the list, so it is also the refresh.
  const loadNewest = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const page = await queryEvents(null);
      if (request !== latestRequest.current) return;
      nextKeyRef.current = page.nextKey;
      setEvents(page.events);
      setError(null);
    } catch (err) {
      console.error('DynamoDB Fetch Error:', err);
      if (request !== latestRequest.current) return;
      setError(err.message || 'Failed to load the event log.');
    } finally {
      if (request === latestRequest.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const loadMore = async () => {
    if (loadingMore || refreshing || loading || !nextKeyRef.current) return;
    const request = latestRequest.current;
    setLoadingMore(true);
    try {
      const page = await queryEvents(nextKeyRef.current);
      if (request !== latestRequest.current) return;
      nextKeyRef.current = page.nextKey;
      setEvents((current) => {
        const seen = new Set(current.map((event) => event.id));
        return current.concat(page.events.filter((event) => !seen.has(event.id)));
      });
    } catch (err) {
      console.error('DynamoDB Fetch Error:', err);
    } finally {
      setLoadingMore(false);
    }
  };

  // Every time the tab is opened
  useFocusEffect(
    useCallback(() => {
      loadNewest();
    }, [loadNewest])
  );

  // A tapped notification sends a new `refresh` param, also when this tab is already open
  const refreshParam = route?.params?.refresh;
  useEffect(() => {
    if (refreshParam) loadNewest();
  }, [refreshParam, loadNewest]);

  const sections = useMemo(() => groupByDay(events), [events]);

  if (loading && !events.length) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.loadingText}>Loading the event log...</Text>
      </View>
    );
  }

  if (error && !events.length) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.emptyTitle}>Could not load the event log</Text>
        <Text style={styles.emptyBody}>{error}</Text>
        <Pressable
          style={styles.retryButton}
          onPress={() => {
            setLoading(true);
            loadNewest();
          }}
        >
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <SectionList
      style={styles.container}
      contentContainerStyle={events.length ? styles.listContent : styles.listEmpty}
      sections={sections}
      keyExtractor={(event) => event.id}
      renderItem={({ item }) => <EventCard event={item} />}
      renderSectionHeader={({ section }) => <Text style={styles.sectionHeader}>{section.title}</Text>}
      stickySectionHeadersEnabled={false}
      onEndReached={loadMore}
      onEndReachedThreshold={0.4}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadNewest();
          }}
          tintColor={colors.accent}
          colors={[colors.accent]}
          progressBackgroundColor={colors.card}
        />
      }
      ListHeaderComponent={
        error ? <Text style={styles.staleBanner}>Could not refresh. Showing the last events loaded.</Text> : null
      }
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>No events yet</Text>
          <Text style={styles.emptyBody}>Alerts from the sentry show up here.</Text>
        </View>
      }
      ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accent} style={styles.footerSpinner} /> : null}
    />
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    color: colors.textMuted,
    marginTop: 15,
    fontSize: 14,
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
  },
  listEmpty: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  sectionHeader: {
    color: colors.textMuted,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 8,
    marginBottom: 10,
    marginLeft: 4,
  },
  card: {
    backgroundColor: colors.card,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginBottom: 10,
    borderLeftWidth: 3,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  title: {
    flex: 1,
    color: colors.text,
    fontSize: 17,
    fontWeight: '600',
  },
  titleMuted: {
    color: colors.textMuted,
    fontWeight: '500',
  },
  time: {
    color: colors.textMuted,
    fontSize: 13,
  },
  details: {
    color: colors.textMuted,
    fontSize: 14,
    marginTop: 5,
  },
  note: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyBody: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  retryButton: {
    marginTop: 20,
    minHeight: 44,
    paddingHorizontal: 24,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '600',
  },
  staleBanner: {
    color: colors.warning,
    fontSize: 13,
    marginBottom: 12,
    marginLeft: 4,
  },
  footerSpinner: {
    marginVertical: 16,
  },
});

export default HistoryScreen;
