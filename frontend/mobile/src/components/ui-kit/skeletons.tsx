// Skeletons are the only loading state of a read: add new shapes here.
import { View } from 'react-native'
import { Skeleton } from '@/components/ui/skeleton'

const WIDTHS = ['w-1/3', 'w-1/2', 'w-2/5', 'w-1/4', 'w-3/5']

export function CardListSkeleton({ label }: { label: string }) {
  return (
    <View
      className="flex-1 gap-3 bg-background p-4"
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
    >
      {WIDTHS.map((width) => (
        <View key={width} className="rounded-lg border border-border bg-card p-4">
          <Skeleton className={`h-6 ${width}`} />
        </View>
      ))}
    </View>
  )
}
