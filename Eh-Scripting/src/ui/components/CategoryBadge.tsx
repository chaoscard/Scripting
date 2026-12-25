import { HStack, Text } from "scripting"
import type { GalleryCategory, GalleryHost } from "../../types"
import { categoryColor, categoryLabel } from "../theme"

export interface CategoryBadgeProps {
  category: GalleryCategory
  host?: GalleryHost
  compact?: boolean
  localized?: boolean
}

export function CategoryBadge(props: CategoryBadgeProps) {
  const { category, host, compact = false, localized = false } = props
  const bg = categoryColor(category, host)
  const text = categoryLabel(category, localized)

  return (
    <HStack
      padding={{
        horizontal: compact ? 6 : 8,
        vertical: compact ? 2 : 3,
      }}
      background={{
        style: bg,
        shape: { type: "rect", cornerRadius: compact ? 5 : 6 },
      }}
      fixedSize={{ horizontal: true, vertical: false }}
    >
      <Text
        font={compact ? "caption2" : "caption"}
        fontWeight="bold"
        foregroundStyle="#FFFFFF"
        lineLimit={1}
      >
        {text}
      </Text>
    </HStack>
  )
}
