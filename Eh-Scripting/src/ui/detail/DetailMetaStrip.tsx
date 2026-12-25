import {
  Button,
  Divider,
  HStack,
  Image,
  ScrollView,
  Text,
  VStack,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import type { Gallery, GalleryDetail } from "../../types"
import { StarRatingView } from "../components"
import { ehGlass, ehInteractiveGlass, RADIUS, SPACING } from "../theme"

export interface DetailMetaStripProps {
  gallery: Gallery
  detail: GalleryDetail | null
  onShowInfo: () => void
}

function MetaCell(props: {
  topLabel: string
  value: string
  bottomLabel: string
}) {
  return (
    <VStack
      alignment="center"
      spacing={2}
      frame={{ minWidth: 74 }}
      padding={{ horizontal: 10, vertical: 6 }}
    >
      <Text
        font="caption2"
        fontWeight="semibold"
        foregroundStyle="tertiaryLabel"
        lineLimit={1}
      >
        {props.topLabel}
      </Text>
      <Text
        font="headline"
        fontWeight="semibold"
        foregroundStyle="label"
        monospacedDigit={true}
        lineLimit={1}
      >
        {props.value}
      </Text>
      <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
        {props.bottomLabel}
      </Text>
    </VStack>
  )
}

function languageAbbrev(lang?: string): string {
  if (!lang) return "N/A"
  const lower = lang.trim().toLowerCase()
  if (lower.startsWith("chinese")) return "ZH"
  if (lower.startsWith("japanese")) return "JP"
  if (lower.startsWith("english")) return "EN"
  if (lower.startsWith("korean")) return "KR"
  if (lower.startsWith("spanish")) return "ES"
  if (lower.startsWith("french")) return "FR"
  if (lower.startsWith("russian")) return "RU"
  if (lower.startsWith("german")) return "DE"
  return lang.slice(0, 3).toUpperCase()
}

export function DetailMetaStrip(props: DetailMetaStripProps) {
  const { gallery, detail, onShowInfo } = props

  const favoritedCount = detail?.favoritedCount ?? 0
  const language = detail?.language || gallery.language || "Unknown"
  const rating = detail ? detail.rating : gallery.rating
  const ratingCount = detail?.ratingCount ?? 0
  const pageCount = detail?.pageCount ?? gallery.pageCount
  const sizeValue =
    detail?.sizeCount != null
      ? detail.sizeCount >= 100
        ? Math.round(detail.sizeCount).toString()
        : detail.sizeCount.toFixed(1)
      : detail?.fileSizeText
        ? detail.fileSizeText.split(/\s+/)[0] || "--"
        : "--"
  const sizeUnit =
    detail?.sizeType ||
    (detail?.fileSizeText ? detail.fileSizeText.split(/\s+/)[1] || "MB" : "大小")

  return (
    <ScrollView
      axes="horizontal"
      scrollIndicator="hidden"
    >
      <HStack
        alignment="center"
        spacing={0}
        padding={{ horizontal: 6, vertical: 6 }}
        glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.lg })}
      >
        <MetaCell
          topLabel="收藏"
          value={String(favoritedCount)}
          bottomLabel="次收藏"
        />

        <Divider frame={{ height: 34 }} />

        <MetaCell
          topLabel="语言"
          value={languageAbbrev(language)}
          bottomLabel={language}
        />

        <Divider frame={{ height: 34 }} />

        <VStack
          alignment="center"
          spacing={2}
          frame={{ minWidth: 92 }}
          padding={{ horizontal: 10, vertical: 6 }}
        >
          <Text
            font="caption2"
            fontWeight="semibold"
            foregroundStyle="tertiaryLabel"
            lineLimit={1}
          >
            {ratingCount > 0 ? `${ratingCount} 评分` : "评分"}
          </Text>
          <Text
            font="headline"
            fontWeight="semibold"
            foregroundStyle="label"
            monospacedDigit={true}
            lineLimit={1}
          >
            {rating.toFixed(2)}
          </Text>
          <StarRatingView
            rating={rating}
            hasRated={Boolean(detail?.userRating && detail.userRating > 0)}
            compact={true}
          />
        </VStack>

        <Divider frame={{ height: 34 }} />

        <MetaCell
          topLabel="页数"
          value={String(pageCount)}
          bottomLabel="页"
        />

        <Divider frame={{ height: 34 }} />

        <MetaCell
          topLabel="体积"
          value={sizeValue}
          bottomLabel={sizeUnit}
        />

        <Divider frame={{ height: 34 }} />

        <Button
          buttonStyle="plain"
          action={() => {
            triggerHaptic("light")
            onShowInfo()
          }}
        >
          <VStack
            alignment="center"
            spacing={4}
            frame={{ minWidth: 68 }}
            padding={{ horizontal: 10, vertical: 6 }}
          >
            <Image
              systemName="info.circle"
              font="headline"
              foregroundStyle="label"
            />
            <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
              详细信息
            </Text>
          </VStack>
        </Button>
      </HStack>
    </ScrollView>
  )
}
