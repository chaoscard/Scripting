import {
  Button,
  Group,
  HStack,
  Image,
  ScrollView,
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
  TagChip,
} from "../components"
import {
  RADIUS,
  SPACING,
} from "../theme"

export interface GalleryCardCellProps {
  gallery: Gallery
  priority?: number
  onSelect: (gallery: Gallery) => void
  onRead?: (gallery: Gallery) => void
  onTagTap?: (tagQuery: string) => void
  onUploaderTap?: (uploader: string) => void
}

function languageShortLabel(language?: string): string | null {
  if (!language) return null
  const normalized = language.trim().toLowerCase()
  if (!normalized) return null
  if (normalized.includes("chinese") || normalized === "zh") return "中文"
  if (normalized.includes("japanese") || normalized === "ja") return "日语"
  if (normalized.includes("english") || normalized === "en") return "英语"
  if (normalized.includes("korean") || normalized === "ko") return "韩语"
  return language.slice(0, 8)
}

export function GalleryCardCell(props: GalleryCardCellProps) {
  const { gallery, priority, onSelect, onRead, onTagTap, onUploaderTap } = props
  const [settings] = useSettings()
  const progress = useReadingProgress(gallery.gid)
  const downloadTask = useDownloadTask(gallery.gid)

  const title = getDisplayTitle(gallery, settings.displayJapaneseTitle)
  const langBadge = languageShortLabel(gallery.language)
  const visibleTags = settings.showTagsInList
    ? gallery.tags.slice(0, Math.max(0, settings.maxTagsInList))
    : []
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
      cornerRadius={RADIUS.lg}
      contentPadding={10}
      spacing={0}
      interactive={true}
      onTap={() => {
        triggerHaptic("light")
        onSelect(gallery)
      }}
    >
      <HStack
        alignment="top"
        spacing={SPACING.md}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        contextMenu={contextMenu}
      >
        <ZStack
          alignment="bottomLeading"
          frame={{ width: 96, height: 136 }}
        >
          <RemoteCoverImage
            url={gallery.coverUrl}
            aspectRatioValue={0.707}
            cornerRadius={RADIUS.sm}
            contentMode="fill"
            frame={{ width: 96, height: 136 }}
            priority={priority}
          />
          {hasProgress || isDownloaded ? (
            <HStack
              spacing={4}
              padding={{ horizontal: 6, vertical: 3 }}
              background={{
                style: "rgba(0,0,0,0.68)" as Color,
                shape: "capsule",
              }}
              offset={{ x: 5, y: -5 }}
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
                  lineLimit={1}
                >
                  {progress!.currentPage}/{gallery.pageCount || progress!.totalPages}
                </Text>
              ) : null}
            </HStack>
          ) : null}
        </ZStack>

        <VStack
          alignment="leading"
          spacing={6}
          frame={{ maxWidth: "infinity", minHeight: 136, alignment: "topLeading" }}
        >
          <Text
            font="subheadline"
            fontWeight="semibold"
            foregroundStyle="label"
            lineLimit={2}
            multilineTextAlignment="leading"
          >
            {title}
          </Text>

          <HStack alignment="center" spacing={6}>
            {gallery.uploader ? (
              <HStack spacing={3} alignment="center">
                <Image
                  systemName="person.fill"
                  font="caption2"
                  foregroundStyle="tertiaryLabel"
                />
                <Text
                  font="caption"
                  foregroundStyle="secondaryLabel"
                  lineLimit={1}
                >
                  {gallery.uploader}
                </Text>
              </HStack>
            ) : null}
            <Spacer />
            {langBadge ? (
              <Text
                font="caption2"
                fontWeight="medium"
                foregroundStyle="secondaryLabel"
                padding={{ horizontal: 6, vertical: 2 }}
                background={{
                  style: "tertiarySystemFill",
                  shape: "capsule",
                }}
                lineLimit={1}
                fixedSize={{ horizontal: true, vertical: false }}
              >
                {langBadge}
              </Text>
            ) : null}
          </HStack>

          {visibleTags.length > 0 ? (
            <ScrollView
              axes="horizontal"
              scrollIndicator="hidden"
            >
              <HStack spacing={4}>
                {visibleTags.map((tag, idx) => (
                  <TagChip
                    key={`${gallery.gid}-tag-${idx}-${tag.namespace}-${tag.name}`}
                    namespace={tag.namespace}
                    name={tag.name}
                    backgroundColor={tag.backgroundColor}
                    compact={true}
                    onPress={onTagTap}
                  />
                ))}
              </HStack>
            </ScrollView>
          ) : null}

          <Spacer />

          <HStack alignment="center" spacing={6}>
            <StarRatingView
              rating={gallery.rating}
              hasRated={gallery.hasRated}
              compact={true}
            />
            <Spacer />
            {gallery.favoriteIndex != null ? (
              <Image
                systemName="heart.fill"
                font="caption2"
                foregroundStyle="systemPink"
              />
            ) : null}
            <HStack spacing={3} alignment="center">
              <Image
                systemName="photo.on.rectangle"
                font="caption2"
                foregroundStyle="secondaryLabel"
              />
              <Text
                font="caption2"
                fontWeight="medium"
                foregroundStyle="secondaryLabel"
                monospacedDigit={true}
                lineLimit={1}
              >
                {gallery.pageCount}P
              </Text>
            </HStack>
          </HStack>

          <HStack alignment="center" spacing={6}>
            <CategoryBadge
              category={gallery.category}
              host={settings.host}
              compact={true}
            />
            {gallery.isExpunged ? (
              <Text
                font="caption2"
                fontWeight="semibold"
                foregroundStyle="systemRed"
              >
                已删
              </Text>
            ) : null}
            <Spacer />
            <Text
              font="caption2"
              foregroundStyle="tertiaryLabel"
              monospacedDigit={true}
              lineLimit={1}
            >
              {gallery.postedDate}
            </Text>
          </HStack>
        </VStack>
      </HStack>
    </GlassCard>
  )
}
