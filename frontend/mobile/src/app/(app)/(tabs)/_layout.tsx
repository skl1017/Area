import { Ionicons } from '@expo/vector-icons'
import { Tabs } from 'expo-router'
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

function tabIcon(name: ComponentProps<typeof Ionicons>['name']) {
  return ({ color, size }: { color: unknown; size: number }) => (
    <Ionicons name={name} size={size} color={typeof color === 'string' ? color : undefined} />
  )
}

export default function TabsLayout() {
  const { t } = useTranslation()

  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: undefined,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('workflows.title'),
          tabBarLabel: t('nav.workflows'),
          tabBarAccessibilityLabel: t('nav.workflows'),
          tabBarIcon: tabIcon('git-network-outline'),
        }}
      />
      <Tabs.Screen
        name="services"
        options={{
          title: t('services.title'),
          tabBarLabel: t('nav.services'),
          tabBarAccessibilityLabel: t('nav.services'),
          tabBarIcon: tabIcon('apps-outline'),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t('settings.title'),
          tabBarLabel: t('nav.settings'),
          tabBarAccessibilityLabel: t('nav.settings'),
          tabBarIcon: tabIcon('settings-outline'),
        }}
      />
    </Tabs>
  )
}
