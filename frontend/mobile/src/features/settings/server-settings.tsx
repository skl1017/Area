import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { TextField } from '@/components/ui-kit/text-field'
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
        : undefined

  return (
    // Wider than the rest of the screen: an address is long.
    <View className="-mx-2 gap-4">
      <TextField
        className="h-14 text-lg"
        label={t('server.label')}
        hint={t('server.hint')}
        error={failure}
        value={input}
        onChangeText={setInput}
        editable={!save.isPending}
        keyboardType="url"
        returnKeyType="done"
        onSubmitEditing={() => save.mutate(input)}
      />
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
