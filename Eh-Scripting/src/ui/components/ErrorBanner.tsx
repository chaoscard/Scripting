import { Button, HStack, Image, Spacer, Text, VStack, ZStack } from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { ehAccentColor, ehTintedGlass, RADIUS, SHADOW_FLOAT, SPACING } from "../theme"

export interface ErrorBannerProps {
  message: string
  onRetry?: () => void
  onDismiss?: () => void
}

export function ErrorBanner(props: ErrorBannerProps) {
  const { message, onRetry, onDismiss } = props

  return (
    <HStack
      alignment="center"
      spacing={SPACING.sm}
      padding={{ horizontal: 14, vertical: 10 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      glassEffect={ehTintedGlass("#FF3B30", 16, { type: "rect", cornerRadius: RADIUS.md }, false)}
      shadow={SHADOW_FLOAT}
    >
      <Image
        systemName="exclamationmark.triangle.fill"
        font="subheadline"
        foregroundStyle="systemRed"
      />
      <Text
        font="footnote"
        foregroundStyle="label"
        lineLimit={3}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {message}
      </Text>
      {onRetry ? (
        <Button
          title="重试"
          buttonStyle="glass"
          controlSize="mini"
          action={() => {
            triggerHaptic("light")
            onRetry()
          }}
        />
      ) : null}
      {onDismiss ? (
        <Button
          buttonStyle="plain"
          action={onDismiss}
        >
          <Image
            systemName="xmark.circle.fill"
            font="subheadline"
            foregroundStyle="secondaryLabel"
          />
        </Button>
      ) : null}
    </HStack>
  )
}

export interface ErrorStateViewProps {
  title?: string
  message: string
  onRetry?: () => void
  secondaryActionTitle?: string
  onSecondaryAction?: () => void
  bottomInset?: number
}

export function ErrorStateView(props: ErrorStateViewProps) {
  const {
    title = "加载失败",
    message,
    onRetry,
    secondaryActionTitle,
    onSecondaryAction,
    bottomInset = 60,
  } = props

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      padding={{ top: 48, horizontal: 32, bottom: bottomInset }}
    >
      <VStack alignment="center" spacing={SPACING.md}>
        <Image
          systemName="wifi.exclamationmark"
          font="largeTitle"
          foregroundStyle="systemOrange"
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
          <Text
            font="subheadline"
            foregroundStyle="secondaryLabel"
            multilineTextAlignment="center"
          >
            {message}
          </Text>
        </VStack>
        <HStack spacing={10}>
          <Spacer />
          {onRetry ? (
            <Button
              title="重试"
              systemImage="arrow.clockwise"
              buttonStyle="glassProminent"
              tint={ehAccentColor()}
              action={() => {
                triggerHaptic("light")
                onRetry()
              }}
            />
          ) : null}
          {secondaryActionTitle && onSecondaryAction ? (
            <Button
              title={secondaryActionTitle}
              buttonStyle="glass"
              action={() => {
                triggerHaptic("selection")
                onSecondaryAction()
              }}
            />
          ) : null}
          <Spacer />
        </HStack>
      </VStack>
    </ZStack>
  )
}
