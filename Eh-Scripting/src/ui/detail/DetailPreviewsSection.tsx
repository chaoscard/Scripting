import {
  Button,
  HStack,
  Image,
  LazyVGrid,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  type GridItem,
} from "scripting"
import { isIPadDevice } from "../../platform/capabilities"
import { triggerHaptic } from "../../platform/haptics"
import type { GalleryPreviewItem } from "../../types"
import { GlassSection, RemoteCoverImage } from "../components"
import {
  ehAccentColor,
  ehInteractiveGlass,
  RADIUS,
  SPACING,
} from "../theme"

export interface DetailPreviewsSectionProps {
  previews: GalleryPreviewItem[]
  totalPages: number
  previewPageCount: number
  loadedPreviewPages: number[]
  loadingPreviewPage: number | null
  onSelectPage: (pageIndex: number) => void
  onLoadPreviewPage: (previewPage: number) => void
}

export function DetailPreviewsSection(props: DetailPreviewsSectionProps) {
  const {
    previews,
    totalPages,
    previewPageCount,
    loadedPreviewPages,
    loadingPreviewPage,
    onSelectPage,
    onLoadPreviewPage,
  } = props

  if (!previews.length && totalPages <= 0) return null

  const isPad = isIPadDevice()
  const columns: GridItem[] = [
    {
      size: {
        type: "adaptive",
        min: isPad ? 115 : 88,
        max: isPad ? 160 : 126,
      },
      spacing: SPACING.sm,
    },
  ]

  const sortedPreviews = [...previews].sort((a, b) => a.pageIndex - b.pageIndex)
  const loadedSet = new Set(loadedPreviewPages)
  const nextUnloadedPage = Array.from(
    { length: Math.max(1, previewPageCount) },
    (_, i) => i
  ).find((p) => !loadedSet.has(p))

  const accent = ehAccentColor()

  return (
    <GlassSection
      title="预览"
      systemImage="square.grid.2x2.fill"
      trailing={
        <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
          {sortedPreviews.length} / {totalPages || sortedPreviews.length} 页
        </Text>
      }
    >
      <VStack alignment="leading" spacing={SPACING.md}>
        {/* Preview page selector pills when gallery spans multiple preview pages */}
        {previewPageCount > 1 ? (
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={6} alignment="center">
              {Array.from({ length: Math.min(previewPageCount, 30) }, (_, idx) => {
                const isLoaded = loadedSet.has(idx)
                const isLoadingThis = loadingPreviewPage === idx
                return (
                  <Button
                    key={`preview-pg-${idx}`}
                    buttonStyle={isLoaded ? "glassProminent" : "glass"}
                    tint={isLoaded ? accent : undefined}
                    controlSize="mini"
                    disabled={loadingPreviewPage !== null}
                    action={() => {
                      if (!isLoaded) {
                        triggerHaptic("selection")
                        onLoadPreviewPage(idx)
                      }
                    }}
                  >
                    <HStack spacing={4} alignment="center">
                      {isLoadingThis ? (
                        <ProgressView controlSize="mini" />
                      ) : null}
                      <Text font="caption2" fontWeight="semibold" monospacedDigit={true}>
                        第 {idx + 1} 组
                      </Text>
                    </HStack>
                  </Button>
                )
              })}
            </HStack>
          </ScrollView>
        ) : null}

        {/* Thumbnail Grid */}
        <LazyVGrid columns={columns} spacing={SPACING.sm}>
          {sortedPreviews.map((item) => {
            const aspect =
              item.spriteWidth && item.spriteHeight && item.spriteHeight > 0
                ? Math.max(0.5, Math.min(1.5, item.spriteWidth / item.spriteHeight))
                : 0.707
            const spriteCrop =
              item.isSpriteSheet &&
              item.spriteWidth != null &&
              item.spriteHeight != null
                ? {
                    x: item.spriteOffsetX ?? 0,
                    y: item.spriteOffsetY ?? 0,
                    width: item.spriteWidth,
                    height: item.spriteHeight,
                  }
                : null

            return (
              <VStack
                key={`thumb-p-${item.pageIndex}`}
                alignment="center"
                spacing={4}
                onTapGesture={() => {
                  triggerHaptic("light")
                  onSelectPage(item.pageIndex)
                }}
              >
                <ZStack alignment="bottomTrailing">
                  <RemoteCoverImage
                    url={item.thumbUrl}
                    aspectRatioValue={aspect}
                    cornerRadius={RADIUS.sm}
                    contentMode="fill"
                    spriteCrop={spriteCrop}
                    priority={5}
                  />
                  <Text
                    font="caption2"
                    fontWeight="bold"
                    foregroundStyle="#FFFFFF"
                    monospacedDigit={true}
                    padding={{ horizontal: 6, vertical: 2 }}
                    background={{
                      style: "rgba(0,0,0,0.58)",
                      shape: "capsule",
                    }}
                  >
                    {item.pageIndex}
                  </Text>
                </ZStack>
              </VStack>
            )
          })}
        </LazyVGrid>

        {/* Load more previews button */}
        {nextUnloadedPage !== undefined ? (
          <Button
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            disabled={loadingPreviewPage !== null}
            action={() => {
              triggerHaptic("light")
              onLoadPreviewPage(nextUnloadedPage)
            }}
          >
            <HStack
              spacing={8}
              alignment="center"
              padding={{ horizontal: 14, vertical: 10 }}
              frame={{ maxWidth: "infinity" }}
              glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
            >
              <Spacer />
              {loadingPreviewPage !== null ? (
                <ProgressView controlSize="small" />
              ) : (
                <Image
                  systemName="plus.circle"
                  font="subheadline"
                  foregroundStyle={accent}
                />
              )}
              <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">
                {loadingPreviewPage !== null
                  ? `正在加载第 ${loadingPreviewPage + 1} 组预览…`
                  : `加载更多预览 (${loadedPreviewPages.length}/${previewPageCount})`}
              </Text>
              <Spacer />
            </HStack>
          </Button>
        ) : null}
      </VStack>
    </GlassSection>
  )
}
