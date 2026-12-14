import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TextInput, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { isServerReachable, normalizeServerUrl } from '@/lib/server-url'

type SaveResult = { status: 'saved' } | { status: 'invalid' } | { status: 'unreachable' }

type ServerSettingsProps = {
  // Called after a successful save, for example to leave a standalone /server route.
  onSaved?: () => void
}

export function ServerSettings({ onSaved }: ServerSettingsProps) {
  const { t } = useTranslation()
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
      onSaved?.()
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
    <View className="gap-4">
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
  )
}
