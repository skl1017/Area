// Spike: one screen that reads the server address, calls GET /about.json with the
// client generated from the same OpenAPI contract as the web client, and lists the services.
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { StatusBar } from 'expo-status-bar'
import createClient from 'openapi-fetch'
import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import type { paths } from './src/generated/workflow'

const queryClient = new QueryClient()

// 10.0.2.2 is the host machine seen from the Android emulator.
const DEFAULT_SERVER = 'http://10.0.2.2:8080'

function useAbout(server: string | null) {
  return useQuery({
    queryKey: ['about', server],
    enabled: server !== null,
    queryFn: async () => {
      const client = createClient<paths>({ baseUrl: server ?? '' })
      const { data, error } = await client.GET('/about.json')
      if (error || !data) throw new Error('about.json unavailable')
      return data
    },
  })
}

function Catalog() {
  const [input, setInput] = useState(DEFAULT_SERVER)
  const [server, setServer] = useState<string | null>(null)
  const about = useAbout(server)

  return (
    <View style={styles.screen}>
      <Text style={styles.title} accessibilityRole="header">
        Services AREA
      </Text>
      <Text nativeID="server-label">Adresse du serveur</Text>
      <TextInput
        style={styles.input}
        value={input}
        onChangeText={setInput}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabelledBy="server-label"
      />
      <Pressable
        style={styles.button}
        onPress={() => setServer(input.replace(/\/+$/, ''))}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>Charger le catalogue</Text>
      </Pressable>

      {about.isFetching && <ActivityIndicator accessibilityLabel="Chargement" />}
      {about.isError && (
        <Text style={styles.error} accessibilityRole="alert">
          Serveur injoignable : vérifiez l'adresse.
        </Text>
      )}
      {about.data && (
        <FlatList
          data={about.data.server.services}
          keyExtractor={(s) => s.name}
          ListEmptyComponent={<Text>Aucun service annoncé.</Text>}
          renderItem={({ item }) => (
            <Text style={styles.item}>
              {item.name} : {item.actions.length} action(s), {item.reactions.length} réaction(s)
            </Text>
          )}
        />
      )}
      <StatusBar style="auto" />
    </View>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Catalog />
    </QueryClientProvider>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 24, paddingTop: 64, gap: 12, backgroundColor: '#fff' },
  title: { fontSize: 24, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#555', borderRadius: 6, padding: 12, minHeight: 48 },
  button: { backgroundColor: '#1d4ed8', borderRadius: 6, padding: 14, minHeight: 48, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '600' },
  error: { color: '#b91c1c' },
  item: { paddingVertical: 8, fontSize: 16 },
})
