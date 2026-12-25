import {
  Button,
  HStack,
  Image,
  Text,
  ZStack,
  type Color,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import {
  ehAccentColor,
  ehClearGlass,
  ehInteractiveGlass,
  SHADOW_FLOAT,
} from "../theme"

export interface GlassPillProps {
  title: string
  systemImage?: string
  selected?: boolean
  tint?: Color
  compact?: boolean
  disabled?: boolean
  onPress?: () => void
}

export function GlassPill(props: GlassPillProps) {
  const {
    title,
    systemImage,
    selected = false,
    tint,
    compact = false,
    disabled = false,
    onPress,
  } = props

  const activeTint = tint ?? ehAccentColor()

  if (onPress) {
    return (
      <Button
        buttonStyle={selected ? "glassProminent" : "glass"}
        tint={selected ? activeTint : tint}
        controlSize={compact ? "mini" : "small"}
        fixedSize={{ horizontal: true, vertical: false }}
        disabled={disabled}
        action={() => {
          triggerHaptic("selection")
          onPress()
        }}
      >
        <HStack spacing={4} alignment="center">
          {systemImage ? (
            <Image
              systemName={systemImage}
              font={compact ? "caption2" : "footnote"}
              fontWeight="semibold"
            />
          ) : null}
          <Text
            font={compact ? "caption" : "subheadline"}
            fontWeight={selected ? "semibold" : "medium"}
            lineLimit={1}
          >
            {title}
          </Text>
        </HStack>
      </Button>
    )
  }

  return (
    <HStack
      spacing={4}
      alignment="center"
      padding={{
        horizontal: compact ? 8 : 11,
        vertical: compact ? 4 : 6,
      }}
      glassEffect={ehInteractiveGlass("capsule")}
      fixedSize={{ horizontal: true, vertical: false }}
    >
      {systemImage ? (
        <Image
          systemName={systemImage}
          font={compact ? "caption2" : "footnote"}
          foregroundStyle={tint ?? "secondaryLabel"}
        />
      ) : null}
      <Text
        font={compact ? "caption2" : "caption"}
        fontWeight="medium"
        foregroundStyle={tint ?? "label"}
        lineLimit={1}
      >
        {title}
      </Text>
    </HStack>
  )
}

export interface GlassIconButtonProps {
  systemImage: string
  size?: number
  tint?: Color
  clearVariant?: boolean
  disabled?: boolean
  onPress: () => void
}

export function GlassIconButton(props: GlassIconButtonProps) {
  const {
    systemImage,
    size = 38,
    tint,
    clearVariant = false,
    disabled = false,
    onPress,
  } = props

  return (
    <Button
      buttonStyle="plain"
      disabled={disabled}
      action={() => {
        triggerHaptic("light")
        onPress()
      }}
    >
      <ZStack
        frame={{ width: size, height: size }}
        glassEffect={
          clearVariant ? ehClearGlass("circle", true) : ehInteractiveGlass("circle")
        }
        shadow={SHADOW_FLOAT}
        opacity={disabled ? 0.45 : 1}
      >
        <Image
          systemName={systemImage}
          font={size >= 42 ? "body" : "subheadline"}
          fontWeight="semibold"
          foregroundStyle={tint ?? "label"}
        />
      </ZStack>
    </Button>
  )
}
