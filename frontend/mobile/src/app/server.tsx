import { useMutation } from '@tanstack/react-query'
import { Stack, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TextInput, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { isServerReachable, normalizeServerUrl } from '@/lib/server-url'

type SaveResult = { status: 'saved' } | { status: 'invalid' } | { status: 'unreachable' }

export default function ServerScreen() {
  const { t } = useTranslation()
  const router = useRouter()
  const { serverUrl, setServerUrl } = useApi()
  const [input, setInput] = useState(serverUrl)

  const save = useMutation({
    mutationFn: async (value: string): Promise<SaveResult> => {
      const normalized = normalizeServerUrl(value)
      if (normalized === null) return { status: 'invalid' }
      if (!(await isServerReachable(normalized))) return { status: 'unreachable' }
      await setServerUrl(normalized)
      return { status: 'saved' }
    },
    onSuccess: (result) => {
      if (result.status !== 'saved') return
      if (router.canGoBack()) router.back()
      else router.replace('/')
    },
    onError: (error) => {
      console.error('Server address could not be saved', error)
    },
  })

  const failure = save.isError
    ? t('errors.UNKNOWN')
    : save.data?.status === 'invalid'
      ? t('server.invalid')
      : save.data?.status === 'unreachable'
        ? t('server.unreachable')
        : null

  return (
    <>
      <Stack.Screen options={{ title: t('server.title') }} />
      <View className="flex-1 gap-4 bg-background p-4">
        <Text variant="small">{t('server.label')}</Text>
        <TextInput
          className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground"
          value={input}
          onChangeText={setInput}
          editable={!save.isPending}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          onSubmitEditing={() => save.mutate(input)}
          accessibilityLabel={t('server.label')}
          accessibilityHint={t('server.hint')}
        />
        <Text variant="muted">{t('server.hint')}</Text>
        {failure && (
          <Text className="text-destructive" role="alert">
            {failure}
          </Text>
        )}
        <Button
          disabled={save.isPending}
          accessibilityLabel={save.isPending ? t('server.checking') : t('server.save')}
          onPress={() => save.mutate(input)}
        >
          <Text>{save.isPending ? t('server.checking') : t('server.save')}</Text>
        </Button>
      </View>
    </>
  )
}
