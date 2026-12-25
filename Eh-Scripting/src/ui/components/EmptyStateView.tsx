import { Button, Image, Text, VStack, ZStack } from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { ehAccentColor, SPACING } from "../theme"

export interface EmptyStateViewProps {
  title: string
  subtitle?: string
  systemImage?: string
  actionTitle?: string
  onAction?: () => void
  bottomInset?: number
}

export function EmptyStateView(props: EmptyStateViewProps) {
  const {
    title,
    subtitle,
    systemImage = "books.vertical",
    actionTitle,
    onAction,
    bottomInset = 60,
  } = props

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      padding={{ top: 48, horizontal: 28, bottom: bottomInset }}
    >
      <VStack alignment="center" spacing={SPACING.md}>
        <Image
          systemName={systemImage}
          font="largeTitle"
          foregroundStyle="secondaryLabel"
        />
        <VStack alignment="center" spacing={6}>
          <Text
            font="headline"
            fontWeight="semibold"
            foregroundStyle="label"
            multilineTextAlignment="center"
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              font="subheadline"
              foregroundStyle="secondaryLabel"
              multilineTextAlignment="center"
            >
              {subtitle}
            </Text>
          ) : null}
        </VStack>
        {actionTitle && onAction ? (
          <Button
            title={actionTitle}
            buttonStyle="glassProminent"
            tint={ehAccentColor()}
            action={() => {
              triggerHaptic("light")
              onAction()
            }}
          />
        ) : null}
      </VStack>
    </ZStack>
  )
}
