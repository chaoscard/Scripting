import {
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  type Color,
  type CommonViewProps,
  type HorizontalAlignment,
  type VirtualNode,
} from "scripting"
import {
  ehGlass,
  ehInteractiveGlass,
  RADIUS,
  SHADOW_CARD,
  SPACING,
} from "../theme"

export interface GlassCardProps {
  children: VirtualNode | (VirtualNode | null | undefined | boolean)[]
  cornerRadius?: number
  padding?: CommonViewProps["padding"]
  contentPadding?: CommonViewProps["padding"]
  spacing?: number
  alignment?: HorizontalAlignment
  interactive?: boolean
  showShadow?: boolean
  maxWidthInfinity?: boolean
  onTap?: () => void
}

export function GlassCard(props: GlassCardProps) {
  const {
    children,
    cornerRadius = RADIUS.lg,
    padding,
    contentPadding,
    spacing = SPACING.sm,
    alignment = "leading",
    interactive = false,
    showShadow = true,
    maxWidthInfinity = true,
    onTap,
  } = props

  const resolvedPadding = contentPadding ?? padding ?? SPACING.md
  const shape = { type: "rect" as const, cornerRadius }
  const glass = interactive || onTap ? ehInteractiveGlass(shape) : ehGlass(shape)

  return (
    <VStack
      alignment={alignment}
      spacing={spacing}
      padding={resolvedPadding}
      frame={maxWidthInfinity ? { maxWidth: "infinity", alignment } : undefined}
      glassEffect={glass}
      clipShape={shape}
      shadow={showShadow ? SHADOW_CARD : undefined}
      onTapGesture={onTap}
    >
      {children}
    </VStack>
  )
}

export interface GlassSectionProps {
  title: string
  systemImage?: string
  iconColor?: Color
  trailing?: VirtualNode | null
  children: VirtualNode | (VirtualNode | null | undefined | boolean)[]
  cornerRadius?: number
}

export function GlassSection(props: GlassSectionProps) {
  const {
    title,
    systemImage,
    iconColor = "secondaryLabel",
    trailing,
    children,
    cornerRadius = RADIUS.lg,
  } = props

  return (
    <VStack alignment="leading" spacing={SPACING.sm}>
      <HStack alignment="center" spacing={6} padding={{ horizontal: 4 }}>
        {systemImage ? (
          <Image
            systemName={systemImage}
            font="subheadline"
            fontWeight="semibold"
            foregroundStyle={iconColor}
          />
        ) : null}
        <Text font="headline" fontWeight="semibold" foregroundStyle="label">
          {title}
        </Text>
        <Spacer />
        {trailing ?? null}
      </HStack>
      <GlassCard cornerRadius={cornerRadius} contentPadding={SPACING.md} spacing={SPACING.sm}>
        {children}
      </GlassCard>
    </VStack>
  )
}
