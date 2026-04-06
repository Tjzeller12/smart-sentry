/**
 * HistoryScreen.js
 * 
 * Fetches and displays historical security logs from the 'SmartSentryEvents' DynamoDB table.
 * Uses the AWS SDK for JavaScript (v3) dynamically retrieving active Cognito Identity Credentials.
 */

import { DynamoDBClient, ScanCommand } from '@aws-sdk/client-dynamodb';
import { fetchAuthSession } from 'aws-amplify/auth';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';

const HistoryScreen = () => {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Reusable function to fetch data directly from DynamoDB
  const fetchHistory = async () => {
    try {
      setLoading(true);
      setError(null);

      // 1. Retrieve the current authenticated session credentials from Amplify Auth
      const session = await fetchAuthSession();
      if (!session.credentials) {
        throw new Error('No AWS credentials available. Ensure you are logged in correctly.');
      }

      // 2. Initialize the DynamoDB Client with the temporary Cognito Identity credentials
      // NOTE: Ensure region matches your DynamoDB table region
      const ddbClient = new DynamoDBClient({
        region: 'us-east-1',
        credentials: session.credentials,
      });

      // 3. Scan the events table (Warning: in a heavy production scenario, use Query on a sorted index)
      const params = {
        TableName: 'SmartSentryEvents',
        Limit: 10, // Limit results for UI performance and to display last 10 alarm events
      };

      const command = new ScanCommand(params);
      const response = await ddbClient.send(command);

      // 4. Map the raw DynamoDB response values into a clean JS array
      // Assuming typical schema: { eventId: { S: '...' }, timestamp: { N: '...' }, confidenceScore: { N: '...' } }
      if (response.Items) {
        const parsedItems = response.Items.map(item => ({
          id: item.eventId?.S || Math.random().toString(),
          timestamp: item.timestamp?.N ? parseInt(item.timestamp.N, 10) : Date.now(),
          confidenceScore: item.confidenceScore?.N ? parseFloat(item.confidenceScore.N).toFixed(2) : 'N/A',
        }));
        
        // Sort chronologically (newest first)
        parsedItems.sort((a, b) => b.timestamp - a.timestamp);
        setEvents(parsedItems);
      }

    } catch (err) {
      console.error('DynamoDB Fetch Error:', err);
      setError(err.message || 'Failed to load event history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Fetch events immediately on component mount
    fetchHistory();
    
    // An explicit teardown isn't strictly necessary for a one-off async fetch block like this,
    // though in standard implementations you might utilize an abort controller.
    return () => {
      // Future-proofing: Clean up logic if we switch this to a polling system.
    };
  }, []);

  // Helper to render individual log entries
  const renderEventItem = ({ item }) => {
    const dateStr = new Date(item.timestamp).toLocaleString();
    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.timestamp}>{dateStr}</Text>
          <View style={styles.scoreBadge}>
            <Text style={styles.scoreText}>Confidence: {item.confidenceScore}%</Text>
          </View>
        </View>
        <Text style={styles.eventId}>Ref ID: {item.id}</Text>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {loading && !events.length ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#00ffcc" />
          <Text style={styles.loadingText}>Loading intelligence logs...</Text>
        </View>
      ) : error ? (
        <View style={styles.centerContainer}>
          <Text style={styles.errorText}>⚠️ {error}</Text>
        </View>
      ) : (
        <FlatList
          data={events}
          keyExtractor={(item) => item.id}
          renderItem={renderEventItem}
          contentContainerStyle={styles.listContent}
          // Utilizing RefreshControl for pull-to-refresh
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={fetchHistory}
              tintColor="#00ffcc"
            />
          }
          ListEmptyComponent={
            <Text style={styles.emptyText}>No security events recorded in the system.</Text>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  loadingText: {
    color: '#00ffcc',
    marginTop: 15,
    fontFamily: 'monospace',
  },
  errorText: {
    color: '#ff0033',
    fontSize: 16,
    textAlign: 'center',
    fontFamily: 'monospace',
  },
  emptyText: {
    color: '#666',
    textAlign: 'center',
    marginTop: 50,
    fontSize: 16,
  },
  listContent: {
    padding: 15,
  },
  card: {
    backgroundColor: '#141414',
    padding: 15,
    borderRadius: 8,
    marginBottom: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#00ffcc',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  timestamp: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '500',
  },
  scoreBadge: {
    backgroundColor: 'rgba(0, 255, 204, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#00ffcc',
  },
  scoreText: {
    color: '#00ffcc',
    fontSize: 12,
    fontWeight: 'bold',
  },
  eventId: {
    color: '#666',
    fontSize: 12,
    fontFamily: 'monospace',
  }
});

export default HistoryScreen;
