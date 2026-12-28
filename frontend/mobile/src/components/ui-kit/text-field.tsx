import type { ComponentProps } from 'react'
import { TextInput, View } from 'react-native'
import { Text } from '@/components/ui/text'
import { cn } from '@/lib/utils'

type TextFieldProps = Omit<ComponentProps<typeof TextInput>, 'accessibilityHint'> & {
  label: string
  hint?: string
  error?: string
}

// A labelled input with its hint and its error. The error is also the hint of
// the input, so TalkBack reads it when the field gets the focus.
export function TextField({ label, hint, error, className, ...props }: TextFieldProps) {
  return (
    <View className="gap-2">
      <Text variant="small">{label}</Text>
      <TextInput
        className={cn(
          'h-12 rounded-md border border-input bg-background px-3 text-base text-foreground',
          className,
        )}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        {...props}
      />
      {hint && !error && <Text variant="muted">{hint}</Text>}
      {error && (
        <Text className="text-destructive" role="alert">
          {error}
        </Text>
      )}
    </View>
  )
}
