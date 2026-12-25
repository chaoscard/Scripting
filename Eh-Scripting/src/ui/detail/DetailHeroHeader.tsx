import {
  Button,
  HStack,
  Image,
  Rectangle,
  Text,
  VStack,
  ZStack,
  useState,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { getDisplayTitle, type Gallery, type GalleryDetail, type GalleryHost } from "../../types"
import { CategoryBadge, RemoteCoverImage, StarRatingView } from "../components"
import {
  categoryColor,
  ehGlass,
  ehInteractiveGlass,
  RADIUS,
  SHADOW_CARD,
  SPACING,
} from "../theme"

export interface DetailHeroHeaderProps {
  gallery: Gallery
  detail: GalleryDetail | null
  host: GalleryHost
  preferJapaneseTitle: boolean
  onToggleTitleLanguage: () => void
  onUploaderTap?: (uploader: string) => void
  onCoverTap: () => void
}

export function DetailHeroHeader(props: DetailHeroHeaderProps) {
  const {
    gallery,
    detail,
    host,
    preferJapaneseTitle,
    onToggleTitleLanguage,
    onUploaderTap,
    onCoverTap,
  } = props

  const [expandTitle, setExpandTitle] = useState(false)

  const coverUrl = detail?.coverUrl ?? gallery.coverUrl
  const titleSource = {
    title: detail?.title || gallery.title,
    jpnTitle: detail?.jpnTitle ?? gallery.jpnTitle,
  }
  const hasJpnTitle = Boolean(titleSource.jpnTitle && titleSource.jpnTitle.trim().length > 0)
  const displayTitle = getDisplayTitle(titleSource, preferJapaneseTitle)
  const secondaryTitle =
    hasJpnTitle && preferJapaneseTitle
      ? titleSource.title
      : hasJpnTitle
        ? titleSource.jpnTitle
        : undefined

  const category = detail?.category ?? gallery.category
  const uploader = detail?.uploader || gallery.uploader || ""
  const rating = detail ? detail.rating : gallery.rating
  const ratingCount = detail?.ratingCount
  const hasRated = Boolean(detail?.userRating && detail.userRating > 0) || Boolean(gallery.hasRated)
  const pageCount = detail?.pageCount ?? gallery.pageCount
  const postedDate = detail?.postedDate || gallery.postedDate
  const language = detail?.language || gallery.language
  const accentCatColor = categoryColor(category, host)

  return (
    <ZStack alignment="top" frame={{ maxWidth: "infinity" }} clipped={true}>
      {/* Ambient blurred cover backdrop */}
      <ZStack
        frame={{ maxWidth: "infinity", height: 196 }}
        clipped={true}
      >
        {coverUrl ? (
          <ZStack
            frame={{ maxWidth: "infinity", height: 196 }}
            scaleEffect={1.25}
            blur={36}
            opacity={0.48}
          >
            <RemoteCoverImage
              url={coverUrl}
              aspectRatioValue={0}
              cornerRadius={0}
              contentMode="fill"
              priority={0}
              frame={{ maxWidth: "infinity", height: 196 }}
            />
          </ZStack>
        ) : (
          <Rectangle
            fill={{
              colors: [accentCatColor, "clear"],
              startPoint: "top",
              endPoint: "bottom",
            }}
            opacity={0.22}
            frame={{ maxWidth: "infinity", height: 196 }}
          />
        )}

        {/* Top-to-bottom fade into system background for crisp legibility in Light & Dark modes */}
        <Rectangle
          fill={{
            colors: [
              "rgba(0,0,0,0.08)",
              "rgba(0,0,0,0.02)",
              "clear",
            ],
            startPoint: "top",
            endPoint: "bottom",
          }}
          frame={{ maxWidth: "infinity", height: 196 }}
        />
      </ZStack>

      {/* Foreground Liquid Glass hero card */}
      <VStack
        alignment="leading"
        spacing={SPACING.md}
        padding={SPACING.lg}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.xl })}
        shadow={SHADOW_CARD}
      >
        <HStack alignment="top" spacing={SPACING.md}>
          {/* Tappable cover artwork */}
          <ZStack
            frame={{ width: 112, height: 158 }}
            shadow={SHADOW_CARD}
            onTapGesture={() => {
              triggerHaptic("light")
              onCoverTap()
            }}
          >
            <RemoteCoverImage
              url={coverUrl}
              aspectRatioValue={112 / 158}
              cornerRadius={RADIUS.md}
              contentMode="fill"
              priority={0}
              showLoadingSpinner={true}
              frame={{ width: 112, height: 158 }}
            />
          </ZStack>

          {/* Right column: title, uploader, category, rating, metadata */}
          <VStack
            alignment="leading"
            spacing={SPACING.xs + 2}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            <Button
              buttonStyle="plain"
              action={() => {
                triggerHaptic("selection")
                setExpandTitle((prev) => !prev)
              }}
            >
              <Text
                font="headline"
                fontWeight="bold"
                foregroundStyle="label"
                lineLimit={expandTitle ? undefined : 3}
                multilineTextAlignment="leading"
              >
                {displayTitle}
              </Text>
            </Button>

            {secondaryTitle && expandTitle ? (
              <Text
                font="caption"
                foregroundStyle="secondaryLabel"
                lineLimit={3}
                multilineTextAlignment="leading"
              >
                {secondaryTitle}
              </Text>
            ) : null}

            {/* Uploader tappable pill + EN/JP title switch */}
            <HStack spacing={SPACING.xs + 2} alignment="center">
              {uploader ? (
                <Button
                  buttonStyle="plain"
                  action={() => {
                    triggerHaptic("selection")
                    onUploaderTap?.(uploader)
                  }}
                >
                  <HStack
                    spacing={4}
                    alignment="center"
                    padding={{ horizontal: 8, vertical: 3 }}
                    glassEffect={ehInteractiveGlass("capsule")}
                  >
                    <Image
                      systemName="person.fill"
                      font="caption2"
                      foregroundStyle="secondaryLabel"
                    />
                    <Text
                      font="caption"
                      fontWeight="medium"
                      foregroundStyle="secondaryLabel"
                      lineLimit={1}
                    >
                      {uploader}
                    </Text>
                  </HStack>
                </Button>
              ) : null}

              {hasJpnTitle ? (
                <Button
                  buttonStyle="plain"
                  action={() => {
                    triggerHaptic("selection")
                    onToggleTitleLanguage()
                  }}
                >
                  <HStack
                    spacing={3}
                    alignment="center"
                    padding={{ horizontal: 7, vertical: 3 }}
                    glassEffect={ehInteractiveGlass("capsule")}
                    fixedSize={{ horizontal: true, vertical: false }}
                  >
                    <Image
                      systemName="character.book.closed"
                      font="caption2"
                      foregroundStyle="secondaryLabel"
                    />
                    <Text font="caption2" fontWeight="semibold" foregroundStyle="secondaryLabel">
                      {preferJapaneseTitle ? "日" : "EN"}
                    </Text>
                  </HStack>
                </Button>
              ) : null}
            </HStack>

            {/* Category badge + language + pages */}
            <HStack spacing={SPACING.xs + 2} alignment="center" padding={{ top: 4 }}>
              <CategoryBadge category={category} host={host} />
              {language ? (
                <Text
                  font="caption"
                  fontWeight="medium"
                  foregroundStyle="secondaryLabel"
                  padding={{ horizontal: 6, vertical: 2 }}
                  background={{
                    style: "tertiarySystemFill",
                    shape: { type: "rect", cornerRadius: 5 },
                  }}
                  lineLimit={1}
                >
                  {language}
                </Text>
              ) : null}
              {pageCount > 0 ? (
                <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                  {pageCount}P
                </Text>
              ) : null}
            </HStack>

            {/* Rating + posted date */}
            <HStack spacing={SPACING.sm} alignment="center">
              <StarRatingView
                rating={rating}
                hasRated={hasRated}
                ratingCount={ratingCount}
                showNumeric={true}
              />
            </HStack>

            {postedDate ? (
              <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={1}>
                {postedDate}
              </Text>
            ) : null}
          </VStack>
        </HStack>
      </VStack>
    </ZStack>
  )
}
