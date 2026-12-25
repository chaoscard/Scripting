import { Button, HStack, Image, Text, type Color } from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { STAR_GOLD_COLOR, STAR_USER_RATED_COLOR } from "../theme"

export interface StarRatingViewProps {
  /** 0.0 - 5.0 */
  rating: number
  hasRated?: boolean
  ratingCount?: number
  showNumeric?: boolean
  compact?: boolean
  tint?: Color
}

export function StarRatingView(props: StarRatingViewProps) {
  const {
    rating,
    hasRated = false,
    ratingCount,
    showNumeric = false,
    compact = false,
    tint,
  } = props

  const clamped = Math.max(0, Math.min(5, Number.isFinite(rating) ? rating : 0))
  const fullCount = Math.floor(clamped)
  const hasHalf = clamped - fullCount >= 0.25 && clamped - fullCount < 0.75
  const effectiveFull = clamped - fullCount >= 0.75 ? fullCount + 1 : fullCount
  const starColor: Color =
    tint ?? (hasRated ? STAR_USER_RATED_COLOR : STAR_GOLD_COLOR)
  const starFont = compact ? "caption2" : "caption"

  const stars = [0, 1, 2, 3, 4].map((idx) => {
    let icon = "star"
    if (idx < effectiveFull) {
      icon = "star.fill"
    } else if (idx === effectiveFull && hasHalf) {
      icon = "star.leadinghalf.filled"
    }
    return (
      <Image
        key={`star-${idx}`}
        systemName={icon}
        font={starFont}
        foregroundStyle={starColor}
      />
    )
  })

  return (
    <HStack spacing={compact ? 1 : 2} alignment="center">
      {stars}
      {showNumeric ? (
        <Text
          font={compact ? "caption2" : "caption"}
          fontWeight="semibold"
          foregroundStyle="secondaryLabel"
          padding={{ leading: 3 }}
        >
          {clamped.toFixed(2)}
        </Text>
      ) : null}
      {typeof ratingCount === "number" && ratingCount > 0 ? (
        <Text
          font={compact ? "caption2" : "caption"}
          foregroundStyle="tertiaryLabel"
        >
          ({ratingCount})
        </Text>
      ) : null}
    </HStack>
  )
}

export interface InteractiveStarRatingProps {
  value: number
  onChange: (nextRating: number) => void
  disabled?: boolean
}

export function InteractiveStarRating(props: InteractiveStarRatingProps) {
  const { value, onChange, disabled = false } = props
  const clamped = Math.max(0, Math.min(5, value))

  return (
    <HStack spacing={6} alignment="center">
      {[1, 2, 3, 4, 5].map((star) => {
        const isFull = clamped >= star
        const isHalf = !isFull && clamped >= star - 0.5
        const icon = isFull
          ? "star.fill"
          : isHalf
            ? "star.leadinghalf.filled"
            : "star"

        return (
          <Button
            key={`rate-${star}`}
            buttonStyle="plain"
            disabled={disabled}
            action={() => {
              triggerHaptic("selection")
              // Tapping a full star toggles to half-star; tapping otherwise sets full star
              const next = clamped === star ? star - 0.5 : star
              onChange(Math.max(0.5, next))
            }}
          >
            <Image
              systemName={icon}
              font="title2"
              foregroundStyle={STAR_GOLD_COLOR}
            />
          </Button>
        )
      })}
      <Text
        font="subheadline"
        fontWeight="semibold"
        foregroundStyle="secondaryLabel"
        padding={{ leading: 4 }}
      >
        {clamped > 0 ? clamped.toFixed(1) : "未评分"}
      </Text>
    </HStack>
  )
}
