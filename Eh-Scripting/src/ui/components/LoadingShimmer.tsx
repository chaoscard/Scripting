import {
  HStack,
  ProgressView,
  RoundedRectangle,
  Spacer,
  Text,
  VStack,
} from "scripting"
import { ehGlass, RADIUS, SPACING } from "../theme"

export interface LoadingViewProps {
  label?: string
  compact?: boolean
}

export function LoadingView(props: LoadingViewProps = {}) {
  const { label, compact = false } = props
  return (
    <HStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: compact ? undefined : "infinity" }}
      padding={compact ? 18 : 44}
    >
      <Spacer />
      <VStack alignment="center" spacing={10}>
        <ProgressView progressViewStyle="circular" />
        {label ? (
          <Text font="footnote" foregroundStyle="secondaryLabel">
            {label}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
    </HStack>
  )
}

export function LoadingCardSkeleton(props: { count?: number } = {}) {
  const count = Math.max(1, Math.min(10, props.count ?? 4))
  const indices = Array.from({ length: count }, (_, i) => i)

  return (
    <VStack spacing={SPACING.md} padding={{ horizontal: SPACING.md, vertical: SPACING.sm }}>
      {indices.map((idx) => (
        <HStack
          key={`skel-card-${idx}`}
          alignment="top"
          spacing={SPACING.md}
          padding={SPACING.md}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.lg })}
        >
          <RoundedRectangle
            cornerRadius={RADIUS.sm}
            fill="tertiarySystemFill"
            frame={{ width: 92, height: 130 }}
          />
          <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <RoundedRectangle
              cornerRadius={4}
              fill="tertiarySystemFill"
              frame={{ height: 16 }}
            />
            <RoundedRectangle
              cornerRadius={4}
              fill="tertiarySystemFill"
              frame={{ width: 160, height: 14 }}
            />
            <HStack spacing={6}>
              <RoundedRectangle
                cornerRadius={5}
                fill="tertiarySystemFill"
                frame={{ width: 64, height: 18 }}
              />
              <RoundedRectangle
                cornerRadius={5}
                fill="tertiarySystemFill"
                frame={{ width: 72, height: 18 }}
              />
            </HStack>
            <Spacer />
            <RoundedRectangle
              cornerRadius={4}
              fill="tertiarySystemFill"
              frame={{ width: 120, height: 12 }}
            />
          </VStack>
        </HStack>
      ))}
    </VStack>
  )
}

export function LoadingGridSkeleton(props: { count?: number } = {}) {
  const count = Math.max(2, Math.min(12, props.count ?? 6))
  const pairs: number[][] = []
  for (let i = 0; i < count; i += 2) {
    pairs.push([i, i + 1])
  }

  return (
    <VStack spacing={SPACING.md} padding={{ horizontal: SPACING.md, vertical: SPACING.sm }}>
      {pairs.map(([a, b]) => (
        <HStack key={`skel-row-${a}`} spacing={SPACING.md}>
          {[a, b].map((cell) => (
            <VStack
              key={`skel-grid-${cell}`}
              alignment="leading"
              spacing={8}
              padding={SPACING.sm}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.md })}
            >
              <RoundedRectangle
                cornerRadius={RADIUS.sm}
                fill="tertiarySystemFill"
                aspectRatio={{ value: 0.707, contentMode: "fill" }}
                frame={{ maxWidth: "infinity" }}
              />
              <RoundedRectangle
                cornerRadius={4}
                fill="tertiarySystemFill"
                frame={{ height: 14 }}
              />
              <RoundedRectangle
                cornerRadius={4}
                fill="tertiarySystemFill"
                frame={{ width: 84, height: 12 }}
              />
            </VStack>
          ))}
        </HStack>
      ))}
    </VStack>
  )
}
