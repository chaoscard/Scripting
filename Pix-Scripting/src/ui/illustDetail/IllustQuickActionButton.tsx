import {
  Button,
  Group,
  Image,
  LongPressGesture,
  Menu,
  ProgressView,
  ZStack,
} from "scripting"
import type { PixivIllustration } from "../../types"
import type { FollowRestrict } from "../../store/userFollow"
import { requestPixivRoute } from "../../store/routeNavigation"
import { appInteractiveGlass } from "../components/glass"
import { shadowFloat } from "../components/shadow"

export interface IllustQuickActionButtonProps {
  illust: PixivIllustration | null
  isAppleMusic: boolean
  quickActionEnabled: boolean
  quickActionType: string
  quickActionPos: string
  bookmarked: boolean
  bookmarkLoading: boolean
  bookmarkLongPressLocked: boolean
  followed: boolean
  followRestrict: FollowRestrict | null
  followLoading: boolean
  downloading: boolean
  pageCount: number
  onToggleBookmark: () => void
  onBookmarkLongPress: () => void
  onSetBookmarkLongPressLocked: (locked: boolean) => void
  onToggleFollow: () => void
  onFollowWithVisibility: (restrict: "public" | "private") => void
  onDownloadUgoira: () => void
  onDownloadUgoiraZip: () => void
  onDownloadIllustToAlbum: () => void
  onDownloadIllustToZip: () => void
  onDownloadManga: (format: "cbz" | "epub") => void
}

export function IllustQuickActionButton(props: IllustQuickActionButtonProps) {
  const {
    illust,
    isAppleMusic,
    quickActionEnabled,
    quickActionType,
    quickActionPos,
    bookmarked,
    bookmarkLoading,
    bookmarkLongPressLocked,
    followed,
    followRestrict,
    followLoading,
    downloading,
    pageCount,
    onToggleBookmark,
    onBookmarkLongPress,
    onSetBookmarkLongPressLocked,
    onToggleFollow,
    onFollowWithVisibility,
    onDownloadUgoira,
    onDownloadUgoiraZip,
    onDownloadIllustToAlbum,
    onDownloadIllustToZip,
    onDownloadManga,
  } = props

  if (isAppleMusic || !quickActionEnabled || !illust) return null

  let iconName = "heart"
  let iconColor: any = "label"
  let disabled = false
  let action = () => {}
  let contextMenu: any = undefined
  let gesture: any = undefined

  if (quickActionType === "bookmark") {
    iconName = bookmarked ? "heart.fill" : "heart"
    iconColor = bookmarked ? "systemPink" : "label"
    disabled = bookmarkLoading || bookmarkLongPressLocked
    action = onToggleBookmark
    gesture = LongPressGesture({ minDuration: 500 }).onEnded(() => {
      onSetBookmarkLongPressLocked(true)
      onBookmarkLongPress()
      setTimeout(() => onSetBookmarkLongPressLocked(false), 1500)
    })
  } else if (quickActionType === "follow") {
    iconName = followed
      ? followRestrict === "private"
        ? "person.badge.shield.checkmark"
        : "person.fill.checkmark"
      : "person.badge.plus"
    iconColor = followed ? "tintColor" : "label"
    disabled = followLoading
    action = () => void onToggleFollow()
    contextMenu = {
      menuItems: (
        <Group>
          {illust.user?.id ? (
            <Button
              title="查看主页"
              systemImage="person.crop.circle"
              action={() => void requestPixivRoute(`user:${illust.user?.id}`)}
            />
          ) : null}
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
    }
  } else if (quickActionType === "download") {
    iconName = downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"
    iconColor = downloading ? "secondaryLabel" : "label"
    disabled = downloading
    action = () => {
      if (illust.type === "ugoira") {
        void onDownloadUgoira()
      } else {
        void onDownloadIllustToAlbum()
      }
    }
    if (illust.type === "ugoira") {
      contextMenu = {
        menuItems: (
          <Group>
            <Button
              title="下载原始 ZIP 帧包"
              systemImage="doc.zipper"
              disabled={downloading}
              action={onDownloadUgoiraZip}
            />
          </Group>
        ),
      }
    } else if (illust.type === "manga") {
      contextMenu = {
        menuItems: (
          <Group>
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
          </Group>
        ),
      }
    } else if (pageCount > 1) {
      contextMenu = {
        menuItems: (
          <Group>
            <Button
              title="打包为 ZIP 归档"
              systemImage="doc.zipper"
              disabled={downloading}
              action={onDownloadIllustToZip}
            />
          </Group>
        ),
      }
    } else {
      contextMenu = undefined
    }
  }

  return (
    <Button
      buttonStyle="plain"
      disabled={disabled}
      action={action}
      contextMenu={contextMenu}
      simultaneousGesture={gesture}
    >
      <ZStack
        alignment="center"
        frame={{ width: 46, height: 46 }}
        glassEffect={appInteractiveGlass("circle")}
        contentShape="circle"
        shadow={shadowFloat}
      >
        <Image
          systemName={iconName}
          font="title2"
          fontWeight="medium"
          foregroundStyle={iconColor}
        />
      </ZStack>
    </Button>
  )
}

export interface IllustTranslateActionButtonProps {
  illust: PixivIllustration | null
  translateActive: boolean
  translateOverlayVisible: boolean
  isTranslating: boolean
  hasTranslatedPages: boolean
  hasUntranslatedPages: boolean
  savingTranslated: boolean
  pageCount: number
  onToggleTranslateOverlay: () => void
  onTranslateAllPages: () => void
  onAdjustTranslateFontScale: (delta: number) => void
  onSaveTranslatedImages: () => void
  onExitTranslation: () => void
}

/**
 * 导航栏开启翻译后在快捷操作按钮对侧出现的悬浮翻译操作球。
 */
export function IllustTranslateActionButton(props: IllustTranslateActionButtonProps) {
  const {
    illust,
    translateActive,
    translateOverlayVisible,
    isTranslating,
    hasTranslatedPages,
    hasUntranslatedPages,
    savingTranslated,
    pageCount,
    onToggleTranslateOverlay,
    onTranslateAllPages,
    onAdjustTranslateFontScale,
    onSaveTranslatedImages,
    onExitTranslation,
  } = props

  if (!translateActive || !illust || illust.type === "ugoira") return null

  const busy = isTranslating || savingTranslated

  return (
    <Menu
      label={
        <ZStack
          alignment="center"
          frame={{ width: 46, height: 46 }}
          glassEffect={appInteractiveGlass("circle")}
          contentShape="circle"
          shadow={shadowFloat}
        >
          {busy ? (
            <ProgressView progressViewStyle="circular" />
          ) : (
            <Image
              systemName="translate"
              font="headline"
              fontWeight="semibold"
              foregroundStyle={translateOverlayVisible ? "tintColor" : "label"}
            />
          )}
        </ZStack>
      }
    >
      {hasTranslatedPages ? (
        <Button
          title={translateOverlayVisible ? "隐藏译文" : "显示译文"}
          systemImage={translateOverlayVisible ? "eye.slash" : "eye"}
          action={onToggleTranslateOverlay}
        />
      ) : null}
      {pageCount > 1 && hasUntranslatedPages ? (
        <Button
          title="翻译全部"
          systemImage="wand.and.stars"
          action={onTranslateAllPages}
        />
      ) : null}
      {hasTranslatedPages ? (
        <Button
          title="放大字号"
          systemImage="textformat.size.larger"
          action={() => onAdjustTranslateFontScale(0.1)}
        />
      ) : null}
      {hasTranslatedPages ? (
        <Button
          title="缩小字号"
          systemImage="textformat.size.smaller"
          action={() => onAdjustTranslateFontScale(-0.1)}
        />
      ) : null}
      {hasTranslatedPages ? (
        <Button
          title={savingTranslated ? "保存中…" : "保存译图"}
          systemImage="square.and.arrow.down"
          disabled={savingTranslated}
          action={onSaveTranslatedImages}
        />
      ) : null}
      <Button
        title="退出翻译"
        systemImage="xmark.circle"
        action={onExitTranslation}
      />
    </Menu>
  )
}
