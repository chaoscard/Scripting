import {
  Button,
  GlassEffectContainer,
  Group,
  HStack,
  Image,
  Menu,
  ProgressView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useState,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { getFavoriteFolderName, useAuth } from "../../store/appStore"
import type {
  DownloadTask,
  Gallery,
  GalleryDetail,
  ReadingProgressEntry,
} from "../../types"
import { InteractiveStarRating } from "../components"
import {
  ehAccentColor,
  ehGlass,
  ehInteractiveGlass,
  RADIUS,
  SHADOW_FLOAT,
  SPACING,
  STAR_GOLD_COLOR,
} from "../theme"

export interface DetailActionBarProps {
  gallery: Gallery
  detail: GalleryDetail | null
  progress: ReadingProgressEntry | null
  downloadTask: DownloadTask | null
  isMutatingFavorite: boolean
  isSubmittingRating: boolean
  onRead: () => void
  onFavor: (folderIndex: number) => void
  onUnfavor: () => void
  onStartDownload: () => void
  onPauseDownload: () => void
  onResumeDownload: () => void
  onDeleteDownload: () => void
  onSubmitRating: (rating: number) => void
  onFindSimilar?: () => void
  onShare: () => void
  onOpenBrowser: () => void
}

const FOLDER_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const

export function DetailActionBar(props: DetailActionBarProps) {
  const {
    gallery,
    detail,
    progress,
    downloadTask,
    isMutatingFavorite,
    isSubmittingRating,
    onRead,
    onFavor,
    onUnfavor,
    onStartDownload,
    onPauseDownload,
    onResumeDownload,
    onDeleteDownload,
    onSubmitRating,
    onFindSimilar,
    onShare,
    onOpenBrowser,
  } = props

  const auth = useAuth()
  const accent = ehAccentColor()
  const [showRatingBar, setShowRatingBar] = useState(false)
  const [draftRating, setDraftRating] = useState<number>(
    detail?.userRating && detail.userRating > 0
      ? detail.userRating
      : Math.max(0.5, Math.round((detail?.rating ?? gallery.rating) * 2) / 2)
  )

  const totalPages = detail?.pageCount ?? gallery.pageCount
  const resumePage = progress?.currentPage ?? 0
  const hasProgress = resumePage > 1 && totalPages > 0
  const isFavorited = detail?.isFavorited ?? gallery.favoriteIndex != null
  const favFolderIdx = detail?.favoriteIndex ?? gallery.favoriteIndex
  const favFolderLabel =
    favFolderIdx != null && favFolderIdx >= 0
      ? getFavoriteFolderName(favFolderIdx)
      : detail?.favoriteName || gallery.favoriteName || "已收藏"

  const dlStatus = downloadTask?.status ?? null
  const dlProgressText =
    downloadTask && downloadTask.totalPages > 0
      ? `${downloadTask.completedPages}/${downloadTask.totalPages}`
      : ""

  const downloadIcon =
    dlStatus === "completed"
      ? "checkmark.circle.fill"
      : dlStatus === "downloading" || dlStatus === "queued"
        ? "pause.circle.fill"
        : dlStatus === "paused"
          ? "play.circle.fill"
          : dlStatus === "failed"
            ? "arrow.clockwise.circle.fill"
            : "arrow.down.circle"

  const downloadLabel =
    dlStatus === "completed"
      ? "已离线"
      : dlStatus === "downloading" || dlStatus === "queued"
        ? `下载中 ${dlProgressText}`
        : dlStatus === "paused"
          ? `已暂停 ${dlProgressText}`
          : dlStatus === "failed"
            ? "重试下载"
            : "离线下载"

  return (
    <VStack spacing={SPACING.sm} frame={{ maxWidth: "infinity" }}>
      {/* Primary CTA + Quick Glass Actions */}
      <GlassEffectContainer spacing={SPACING.sm}>
        <HStack spacing={SPACING.sm} alignment="center" frame={{ maxWidth: "infinity" }}>
          {/* Read / Continue Reading prominent glass button */}
          <Button
            buttonStyle="glassProminent"
            tint={accent}
            controlSize="large"
            frame={{ maxWidth: "infinity" }}
            action={() => {
              triggerHaptic("medium")
              onRead()
            }}
          >
            <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
              <Image
                systemName={hasProgress ? "book.pages.fill" : "book.fill"}
                font="body"
                fontWeight="semibold"
              />
              <Text font="headline" fontWeight="semibold" lineLimit={1}>
                {hasProgress ? `继续阅读 · ${resumePage}/${totalPages}` : "开始阅读"}
              </Text>
            </HStack>
          </Button>

          {/* Favorite Menu (folders 0-9 + remove) */}
          <Menu
            label={
              <ZStack
                frame={{ width: 46, height: 46 }}
                glassEffect={ehInteractiveGlass("circle")}
                shadow={SHADOW_FLOAT}
              >
                {isMutatingFavorite ? (
                  <ProgressView controlSize="small" />
                ) : (
                  <Image
                    systemName={isFavorited ? "heart.fill" : "heart"}
                    font="body"
                    fontWeight="semibold"
                    foregroundStyle={isFavorited ? "systemPink" : "label"}
                  />
                )}
              </ZStack>
            }
          >
            {auth.isSignedIn ? (
              <Group>
                {isFavorited ? (
                  <Button
                    title={`取消收藏 (${favFolderLabel})`}
                    systemImage="heart.slash"
                    role="destructive"
                    action={() => {
                      triggerHaptic("warning")
                      onUnfavor()
                    }}
                  />
                ) : null}
                {FOLDER_INDICES.map((idx) => (
                  <Button
                    key={`fav-folder-${idx}`}
                    title={`${idx === favFolderIdx ? "✓ " : ""}${idx}. ${getFavoriteFolderName(idx)}`}
                    systemImage={idx === favFolderIdx ? "heart.fill" : "folder"}
                    action={() => {
                      triggerHaptic("selection")
                      onFavor(idx)
                    }}
                  />
                ))}
              </Group>
            ) : (
              <Button
                title="登录后可使用收藏夹"
                systemImage="person.crop.circle.badge.exclamationmark"
                disabled={true}
                action={() => {}}
              />
            )}
          </Menu>

          {/* More / Share / Open in Browser menu */}
          <Menu
            label={
              <ZStack
                frame={{ width: 46, height: 46 }}
                glassEffect={ehInteractiveGlass("circle")}
                shadow={SHADOW_FLOAT}
              >
                <Image
                  systemName="ellipsis"
                  font="body"
                  fontWeight="semibold"
                  foregroundStyle="label"
                />
              </ZStack>
            }
          >
            <Button
              title="在浏览器中打开"
              systemImage="safari"
              action={() => {
                triggerHaptic("light")
                onOpenBrowser()
              }}
            />
            <Button
              title="分享画廊链接"
              systemImage="square.and.arrow.up"
              action={() => {
                triggerHaptic("light")
                onShare()
              }}
            />
            <Button
              title="复制画廊链接"
              systemImage="doc.on.doc"
              action={() => {
                triggerHaptic("selection")
                try {
                  void Pasteboard.setString(detail?.galleryUrl || gallery.galleryUrl)
                } catch {}
              }}
            />
            {onFindSimilar ? (
              <Button
                title="查找相似画廊"
                systemImage="photo.on.rectangle.angled"
                action={() => {
                  triggerHaptic("selection")
                  onFindSimilar()
                }}
              />
            ) : null}
          </Menu>
        </HStack>
      </GlassEffectContainer>

      {/* Secondary Action Row: Download, Rate, Share */}
      <HStack spacing={SPACING.sm} frame={{ maxWidth: "infinity" }}>
        {/* Download button / menu */}
        {dlStatus === "completed" ? (
          <Menu
            label={
              <HStack
                spacing={6}
                alignment="center"
                padding={{ horizontal: 12, vertical: 10 }}
                frame={{ maxWidth: "infinity" }}
                glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
              >
                <Image
                  systemName={downloadIcon}
                  font="subheadline"
                  foregroundStyle="systemGreen"
                />
                <Text font="footnote" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
                  {downloadLabel}
                </Text>
              </HStack>
            }
          >
            <Button
              title="从离线缓存阅读"
              systemImage="book.fill"
              action={onRead}
            />
            <Button
              title="删除离线文件"
              systemImage="trash"
              role="destructive"
              action={() => {
                triggerHaptic("warning")
                onDeleteDownload()
              }}
            />
          </Menu>
        ) : (
          <Button
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            action={() => {
              triggerHaptic("light")
              if (dlStatus === "downloading" || dlStatus === "queued") {
                onPauseDownload()
              } else if (dlStatus === "paused" || dlStatus === "failed") {
                onResumeDownload()
              } else {
                onStartDownload()
              }
            }}
          >
            <HStack
              spacing={6}
              alignment="center"
              padding={{ horizontal: 12, vertical: 10 }}
              frame={{ maxWidth: "infinity" }}
              glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
            >
              <Image
                systemName={downloadIcon}
                font="subheadline"
                foregroundStyle={
                  dlStatus === "failed"
                    ? "systemRed"
                    : dlStatus === "downloading"
                      ? accent
                      : "label"
                }
              />
              <Text font="footnote" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
                {downloadLabel}
              </Text>
            </HStack>
          </Button>
        )}

        {/* Rate toggle button */}
        <Button
          buttonStyle="plain"
          frame={{ maxWidth: "infinity" }}
          disabled={!auth.isSignedIn}
          opacity={auth.isSignedIn ? 1 : 0.55}
          action={() => {
            triggerHaptic("selection")
            if (!showRatingBar && detail?.userRating && detail.userRating > 0) {
              setDraftRating(detail.userRating)
            }
            setShowRatingBar((prev) => !prev)
          }}
        >
          <HStack
            spacing={6}
            alignment="center"
            padding={{ horizontal: 12, vertical: 10 }}
            frame={{ maxWidth: "infinity" }}
            glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
          >
            <Image
              systemName={
                detail?.userRating && detail.userRating > 0
                  ? "star.fill"
                  : "star.leadinghalf.filled"
              }
              font="subheadline"
              foregroundStyle={STAR_GOLD_COLOR}
            />
            <Text font="footnote" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
              {detail?.userRating && detail.userRating > 0
                ? `已评 ${detail.userRating.toFixed(1)}`
                : "评分"}
            </Text>
          </HStack>
        </Button>

        {/* Share quick button */}
        <Button
          buttonStyle="plain"
          frame={{ maxWidth: "infinity" }}
          action={() => {
            triggerHaptic("light")
            onShare()
          }}
        >
          <HStack
            spacing={6}
            alignment="center"
            padding={{ horizontal: 12, vertical: 10 }}
            frame={{ maxWidth: "infinity" }}
            glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.md })}
          >
            <Image
              systemName="square.and.arrow.up"
              font="subheadline"
              foregroundStyle="label"
            />
            <Text font="footnote" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
              分享
            </Text>
          </HStack>
        </Button>
      </HStack>

      {/* Expandable Interactive 0.5-5.0 Star Rating Liquid Glass Bar */}
      {showRatingBar ? (
        <HStack
          alignment="center"
          spacing={SPACING.sm}
          padding={{ horizontal: 14, vertical: 12 }}
          frame={{ maxWidth: "infinity" }}
          glassEffect={ehGlass({ type: "rect", cornerRadius: RADIUS.lg })}
        >
          <InteractiveStarRating
            value={draftRating}
            disabled={isSubmittingRating}
            onChange={(val) => setDraftRating(val)}
          />
          <Spacer />
          <Button
            buttonStyle="glassProminent"
            tint={accent}
            controlSize="small"
            disabled={isSubmittingRating}
            action={() => {
              triggerHaptic("success")
              onSubmitRating(draftRating)
              setShowRatingBar(false)
            }}
          >
            {isSubmittingRating ? (
              <ProgressView controlSize="small" />
            ) : (
              <Text font="footnote" fontWeight="semibold">
                提交
              </Text>
            )}
          </Button>
        </HStack>
      ) : null}
    </VStack>
  )
}
