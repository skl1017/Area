import { ScrollView, View } from 'react-native'
import { LogoutButton } from '@/features/auth/logout-button'
import { ServerSettings } from '@/features/settings/server-settings'

export default function SettingsTab() {
  return (
    <ScrollView className="bg-background" contentContainerClassName="gap-6 p-4">
      <ServerSettings />
      <View className="items-start">
        <LogoutButton />
      </View>
    </ScrollView>
  )
}
