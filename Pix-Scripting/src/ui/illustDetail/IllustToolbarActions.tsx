import {
  Button,
  Device,
  Divider,
  Group,
  Image,
  LongPressGesture,
  Menu,
  NavigationLink,
  type VirtualNode,
  ZStack,
} from "scripting"
import type { PixivIllustration } from "../../types"
import type { FollowRestrict } from "../../store/userFollow"
import { cleanHtmlCaption } from "../../api/aiService"
import { AvatarImage } from "../components/CachedImage"
import { requestPixivRoute } from "../../store/routeNavigation"
import { AppNavigationLink } from "../DualRouteContext"
import { getActiveZoomNamespace } from "../NavigationZoomContext"
import type { IllustAIMode } from "../aiSheet"

declare const Pasteboard: any

export interface IllustToolbarActionsProps {
  illust: PixivIllustration
  isAppleMusic: boolean
  isFullScreenPad?: boolean
  quickActionEnabled?: boolean
  quickActionType?: string
  bookmarked: boolean
  bookmarkLoading: boolean
  bookmarkLongPressLocked: boolean
  followed: boolean
  followRestrict: FollowRestrict | null
  followLoading: boolean
  downloading: boolean
  ugoiraExportFormat: string
  pageCount: number
  resolvedSeriesID: number | null
  resolvedSeriesTitle: string | null
  onToggleBookmark: () => void
  onBookmarkLongPress: () => void
  onSetBookmarkLongPressLocked: (locked: boolean) => void
  onToggleFollow: () => void
  onFollowWithVisibility: (restrict: "public" | "private") => void
  onShareIllust: () => void
  onDownloadUgoira: () => void
  onDownloadUgoiraZip: () => void
  onDownloadIllustToAlbum: () => void
  onDownloadIllustToZip: () => void
  onDownloadManga: (format: "cbz" | "epub") => void
  onShowComments: () => void
  onOpenAI: (mode: IllustAIMode) => void
}

export function renderIllustToolbarActions(props: IllustToolbarActionsProps): VirtualNode[] {
  const {
    illust,
    isAppleMusic,
    isFullScreenPad = false,
    quickActionEnabled = false,
    quickActionType = "bookmark",
    bookmarked,
    bookmarkLoading,
    bookmarkLongPressLocked,
    followed,
    followRestrict,
    followLoading,
    downloading,
    ugoiraExportFormat,
    pageCount,
    resolvedSeriesID,
    resolvedSeriesTitle,
    onToggleBookmark,
    onBookmarkLongPress,
    onSetBookmarkLongPressLocked,
    onToggleFollow,
    onFollowWithVisibility,
    onShareIllust,
    onDownloadUgoira,
    onDownloadUgoiraZip,
    onDownloadIllustToAlbum,
    onDownloadIllustToZip,
    onDownloadManga,
    onShowComments,
    onOpenAI,
  } = props

  const hideToolbarBookmark = !isAppleMusic && quickActionEnabled && quickActionType === "bookmark"
  const hideToolbarFollow = !isAppleMusic && quickActionEnabled && quickActionType === "follow"
  const hasFreedSlot = hideToolbarBookmark || hideToolbarFollow

  // 「信息」组的数据源：行内显示 label：text，单行复制时取裸值 copy；
  // 末尾的「复制全部信息」复用同一份数据，避免两处文案各自漂移。
  const infoEntries: { label: string; text: string; copy: string }[] = [
    {
      label: "作者",
      text: illust.user?.name ?? "未知",
      copy: illust.user?.name ?? "",
    },
    {
      label: "UID",
      text: String(illust.user?.id ?? 0),
      copy: String(illust.user?.id ?? ""),
    },
    { label: "标题", text: illust.title ?? "未命名", copy: illust.title ?? "" },
    { label: "PID", text: String(illust.id), copy: String(illust.id) },
  ]
  if (resolvedSeriesID) {
    infoEntries.push({
      label: "系列",
      text: resolvedSeriesTitle || "未命名系列",
      copy: resolvedSeriesTitle ?? "",
    })
    infoEntries.push({
      label: "SID",
      text: String(resolvedSeriesID),
      copy: String(resolvedSeriesID),
    })
  }
  if (pageCount > 1) {
    infoEntries.push({
      label: "页数",
      text: `${pageCount}页`,
      copy: `${pageCount}页`,
    })
  }
  if (illust.width && illust.height) {
    infoEntries.push({
      label: "分辨率",
      text: `${illust.width}×${illust.height}`,
      copy: `${illust.width}×${illust.height}`,
    })
  }

  return [
    ...(isAppleMusic
      ? [
          <Button action={onShowComments}>
            <Image systemName="bubble.left" />
          </Button>,
        ]
      : [
          ...(!hideToolbarBookmark
            ? [
                <Button
                  disabled={bookmarkLoading || bookmarkLongPressLocked}
                  action={onToggleBookmark}
                  simultaneousGesture={
                    LongPressGesture({ minDuration: 500 }).onEnded(() => {
                      onSetBookmarkLongPressLocked(true)
                      onBookmarkLongPress()
                      setTimeout(() => onSetBookmarkLongPressLocked(false), 1500)
                    })
                  }
                >
                  <Image
                    systemName={bookmarked ? "heart.fill" : "heart"}
                    foregroundStyle={bookmarked ? "systemPink" : undefined}
                  />
                </Button>,
              ]
            : []),
          ...(!hideToolbarFollow
            ? [
                <Button
                  disabled={followLoading}
                  action={onToggleFollow}
                  contextMenu={{
                    menuItems: (
                      <Group>
                        {followed ? (
                          followRestrict === "private" ? (
                            <Button
                              title="设为公开关注"
                              systemImage="globe"
                              disabled={followLoading}
                              action={() => void onFollowWithVisibility("public")}
                            />
                          ) : (
                            <Button
                              title="设为私密关注"
                              systemImage="lock"
                              disabled={followLoading}
                              action={() => void onFollowWithVisibility("private")}
                            />
                          )
                        ) : (
                          <Button
                            title="私密关注"
                            systemImage="lock"
                            disabled={followLoading}
                            action={() => void onFollowWithVisibility("private")}
                          />
                        )}
                      </Group>
                    ),
                  }}
                >
                  <Image
                    systemName={
                      followed
                        ? (followRestrict === "private"
                            ? "person.badge.shield.checkmark"
                            : "person.fill.checkmark")
                        : "person.badge.plus"
                    }
                  />
                </Button>,
              ]
            : []),
        ]),
    <Menu label={<Image systemName="ellipsis.circle" />}>
      {!isAppleMusic && isFullScreenPad && !hasFreedSlot ? (
        <Button
          title="主页"
          systemImage="person.crop.circle"
          action={() => {
            if (illust.user?.id) {
              void requestPixivRoute(`user:${illust.user.id}`)
            }
          }}
        />
      ) : null}
      {!isAppleMusic ? (
        <Button
          title="评论"
          systemImage="bubble.left"
          action={onShowComments}
        />
      ) : null}
      <Menu title="助手" systemImage="sparkles">
        {Boolean(illust?.caption && cleanHtmlCaption(illust.caption)) && (
          <Button
            title="翻译简介"
            systemImage="text.quote"
            action={() => onOpenAI("caption")}
          />
        )}
        <Button
          title="翻译图片（OCR）"
          systemImage="text.viewfinder"
          action={() => onOpenAI("ocr")}
        />
        <Button
          title="翻译图片（生图）"
          systemImage="wand.and.stars"
          action={() => onOpenAI("vision")}
        />
      </Menu>
      {Boolean(resolvedSeriesID) && (
        <Button
          title="系列"
          systemImage="books.vertical"
          action={() => void requestPixivRoute(`mangaSeries:${resolvedSeriesID}`)}
        />
      )}
      <Button
        title="分享"
        systemImage="square.and.arrow.up"
        action={onShareIllust}
      />
      {illust.type === "ugoira" ? (
        <Menu title={downloading ? "下载中…" : "下载"} systemImage={downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"}>
          <Button
            title={`下载动图 (${ugoiraExportFormat.toUpperCase()})`}
            systemImage={ugoiraExportFormat === "gif" ? "photo.stack" : "film"}
            disabled={downloading}
            action={onDownloadUgoira}
          />
          <Button
            title="下载原始 ZIP 帧包"
            systemImage="doc.zipper"
            disabled={downloading}
            action={onDownloadUgoiraZip}
          />
        </Menu>
      ) : illust.type === "manga" ? (
        <Menu title={downloading ? "下载中…" : "下载"} systemImage={downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"}>
          {pageCount > 1 ? (
            <Button
              title="下载全部至相簿"
              systemImage="photo.on.rectangle.angled"
              disabled={downloading}
              action={onDownloadIllustToAlbum}
            />
          ) : (
            <Button
              title="下载至相簿"
              systemImage="photo"
              disabled={downloading}
              action={onDownloadIllustToAlbum}
            />
          )}
          {pageCount > 1 && (
            <Button
              title="打包为 ZIP 归档"
              systemImage="doc.zipper"
              disabled={downloading}
              action={onDownloadIllustToZip}
            />
          )}
          <Button
            title="下载为 CBZ 漫画包"
            systemImage="doc.zipper"
            disabled={downloading}
            action={() => void onDownloadManga("cbz")}
          />
          <Button
            title="下载为 EPUB 电子书"
            systemImage="book"
            disabled={downloading}
            action={() => void onDownloadManga("epub")}
          />
        </Menu>
      ) : pageCount > 1 ? (
        <Menu title={downloading ? "下载中…" : "下载"} systemImage={downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"}>
          <Button
            title="下载全部至相簿"
            systemImage="photo.on.rectangle.angled"
            disabled={downloading}
            action={onDownloadIllustToAlbum}
          />
          <Button
            title="打包为 ZIP 归档"
            systemImage="doc.zipper"
            disabled={downloading}
            action={onDownloadIllustToZip}
          />
        </Menu>
      ) : (
        <Button
          title={downloading ? "下载中…" : "下载"}
          systemImage={downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"}
          disabled={downloading}
          action={onDownloadIllustToAlbum}
        />
      )}
      <Divider />
      <Menu title="信息" systemImage="info.circle">
        {infoEntries.map((entry) => (
          <Button
            title={`${entry.label}：${entry.text}`}
            action={() => Pasteboard.setString(entry.copy)}
          />
        ))}
        <Divider />
        <Button
          title="复制全部信息"
          systemImage="doc.on.doc"
          action={() =>
            Pasteboard.setString(
              infoEntries.map((entry) => `${entry.label}：${entry.text}`).join("\n")
            )
          }
        />
      </Menu>
    </Menu>,
    ...(isFullScreenPad && !isAppleMusic && !hasFreedSlot
      ? []
      : [
          <AppNavigationLink value={`user:${illust.user?.id ?? 0}`}>
            <ZStack
              matchedTransitionSource={
                illust.user?.id && getActiveZoomNamespace()
                  ? { id: `user:${illust.user.id}`, namespace: getActiveZoomNamespace()! }
                  : undefined
              }
            >
              <AvatarImage
                url={illust.user?.profile_image_urls?.medium ?? null}
                size={28}
              />
            </ZStack>
          </AppNavigationLink>,
        ]),
  ]
}
