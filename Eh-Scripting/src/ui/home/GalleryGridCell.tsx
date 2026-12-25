import {
  Button,
  Group,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  ZStack,
  type Color,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import {
  useDownloadTask,
  useReadingProgress,
  useSettings,
} from "../../store"
import {
  getDisplayTitle,
  type Gallery,
} from "../../types"
import {
  CategoryBadge,
  GlassCard,
  RemoteCoverImage,
  StarRatingView,
} from "../components"
import { RADIUS, SPACING } from "../theme"

export interface GalleryGridCellProps {
  gallery: Gallery
  priority?: number
  onSelect: (gallery: Gallery) => void
  onRead?: (gallery: Gallery) => void
  onUploaderTap?: (uploader: string) => void
}

function shortLanguage(language?: string): string | null {
  if (!language) return null
  const lower = language.trim().toLowerCase()
  if (!lower) return null
  if (lower.includes("chinese") || lower === "zh") return "ZH"
  if (lower.includes("japanese") || lower === "ja") return "JA"
  if (lower.includes("english") || lower === "en") return "EN"
  if (lower.includes("korean") || lower === "ko") return "KO"
  return language.slice(0, 4).toUpperCase()
}

export function GalleryGridCell(props: GalleryGridCellProps) {
  const { gallery, priority, onSelect, onRead, onUploaderTap } = props
  const [settings] = useSettings()
  const progress = useReadingProgress(gallery.gid)
  const downloadTask = useDownloadTask(gallery.gid)

  const title = getDisplayTitle(gallery, settings.displayJapaneseTitle)
  const lang = shortLanguage(gallery.language)
  const isDownloaded = downloadTask?.status === "completed"
  const hasProgress = Boolean(progress && progress.currentPage > 0)

  const contextMenu = {
    menuItems: (
      <Group>
        <Button
          title="查看画廊详情"
          systemImage="book.closed"
          action={() => onSelect(gallery)}
        />
        {onRead ? (
          <Button
            title={hasProgress ? `继续阅读 (第 ${progress!.currentPage} 页)` : "立即阅读"}
            systemImage="play.fill"
            action={() => onRead(gallery)}
          />
        ) : null}
        {gallery.uploader && onUploaderTap ? (
          <Button
            title={`搜索上传者：${gallery.uploader}`}
            systemImage="person.crop.circle.badge.magnifyingglass"
            action={() => onUploaderTap(gallery.uploader!)}
          />
        ) : null}
        <Button
          title="复制画廊链接"
          systemImage="link"
          action={() => {
            try {
              void Pasteboard.setString(gallery.galleryUrl)
              triggerHaptic("light")
            } catch {}
          }}
        />
      </Group>
    ),
  }

  return (
    <GlassCard
      cornerRadius={RADIUS.md}
      contentPadding={8}
      spacing={SPACING.sm}
      interactive={true}
      onTap={() => {
        triggerHaptic("light")
        onSelect(gallery)
      }}
    >
      <VStack
        alignment="leading"
        spacing={6}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        contextMenu={contextMenu}
      >
        <ZStack
          alignment="topTrailing"
          frame={{ maxWidth: "infinity" }}
        >
          <RemoteCoverImage
            url={gallery.coverUrl}
            aspectRatioValue={0.707}
            cornerRadius={RADIUS.sm}
            contentMode="fill"
            priority={priority}
          />

          <VStack
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            padding={5}
          >
            <HStack alignment="center">
              {gallery.favoriteIndex != null ? (
                <ZStack
                  frame={{ width: 22, height: 22 }}
                  background={{
                    style: "rgba(0,0,0,0.55)" as Color,
                    shape: "circle",
                  }}
                >
                  <Image
                    systemName="heart.fill"
                    font="caption2"
                    foregroundStyle="systemPink"
                  />
                </ZStack>
              ) : null}
              <Spacer />
              <CategoryBadge
                category={gallery.category}
                host={settings.host}
                compact={true}
              />
            </HStack>

            <Spacer />

            <HStack alignment="center" spacing={4}>
              {isDownloaded || hasProgress ? (
                <HStack
                  spacing={3}
                  padding={{ horizontal: 6, vertical: 2 }}
                  background={{
                    style: "rgba(0,0,0,0.68)" as Color,
                    shape: "capsule",
                  }}
                >
                  {isDownloaded ? (
                    <Image
                      systemName="arrow.down.circle.fill"
                      font="caption2"
                      foregroundStyle="systemGreen"
                    />
                  ) : null}
                  {hasProgress ? (
                    <Text
                      font="caption2"
                      fontWeight="semibold"
                      foregroundStyle="#FFFFFF"
                      monospacedDigit={true}
                    >
                      {progress!.currentPage}P
                    </Text>
                  ) : null}
                </HStack>
              ) : null}

              <Spacer />

              <Text
                font="caption2"
                fontWeight="semibold"
                foregroundStyle="#FFFFFF"
                monospacedDigit={true}
                padding={{ horizontal: 6, vertical: 2 }}
                background={{
                  style: "rgba(0,0,0,0.64)" as Color,
                  shape: "capsule",
                }}
                lineLimit={1}
              >
                {gallery.pageCount}P
              </Text>
            </HStack>
          </VStack>
        </ZStack>

        <Text
          font="footnote"
          fontWeight="semibold"
          foregroundStyle="label"
          lineLimit={2}
          multilineTextAlignment="leading"
          frame={{ maxWidth: "infinity", minHeight: 34, alignment: "topLeading" }}
        >
          {title}
        </Text>

        <HStack alignment="center" spacing={4}>
          <StarRatingView
            rating={gallery.rating}
            hasRated={gallery.hasRated}
            compact={true}
          />
          <Spacer />
          {lang ? (
            <Text
              font="caption2"
              fontWeight="semibold"
              foregroundStyle="secondaryLabel"
              padding={{ horizontal: 5, vertical: 1 }}
              background={{
                style: "tertiarySystemFill",
                shape: "capsule",
              }}
              lineLimit={1}
            >
              {lang}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    </GlassCard>
  )
}
