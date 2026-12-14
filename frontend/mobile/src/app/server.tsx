import { useMutation } from '@tanstack/react-query'
import { Stack, router } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { send } from '../api/problem'
import { rawWorkflowClient } from '../api/raw'
import { Button } from '../components/Button'
import { TextField } from '../components/TextField'
import { getServerUrl, normalizeServerUrl, setServerUrl } from '../session/server'
import { colors, spacing } from '../theme'

// The host machine as seen from the Android emulator, gateway on port 80.
const DEFAULT_SERVER = 'http://10.0.2.2'

// Asks for the server address and keeps it only if an AREA server answers
// `/about.json` there.
export default function ServerScreen() {
  const { t } = useTranslation()
  const [input, setInput] = useState(getServerUrl() ?? DEFAULT_SERVER)
  const [error, setError] = useState<string | null>(null)

  const check = useMutation({
    mutationFn: async (url: string) => {
      await send(() => rawWorkflowClient(url).GET('/about.json'))
      await setServerUrl(url)
    },
    onSuccess: () => router.replace('/'),
    onError: () => setError(t('server.unreachable')),
  })

  function submit() {
    const url = normalizeServerUrl(input)
    if (!url) {
      setError(t('server.invalid'))
      return
    }
    setError(null)
    check.mutate(url)
  }

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: t('server.title') }} />
      <TextField
        label={t('server.label')}
        hint={t('server.hint')}
        error={error}
        value={input}
        onChangeText={setInput}
        onSubmitEditing={submit}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
      />
      <Button label={t('server.submit')} onPress={submit} busy={check.isPending} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: spacing.xl, gap: spacing.lg, backgroundColor: colors.background },
})
