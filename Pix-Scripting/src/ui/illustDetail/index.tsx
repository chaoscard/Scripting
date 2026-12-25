import {
  Device,
  HStack,
  ScrollView,
  Spacer,
  VStack,
  ZStack,
} from "scripting"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "../components/pageChrome"
import { useDualRoute } from "../DualRouteContext"
import { useLayoutMetrics } from "../Hooks"
import { useFloatingCapsuleHeight } from "../bottomAccessory"
import { addBookmark, bookmarkDetail, bookmarkTags } from "../../api/pixiv"
import { session } from "../../api/session"
import { updateHistoryBookmark } from "../../store/history"
import {
  BookmarkDetailSheet,
  ErrorView,
  LoadingView,
  RelatedUsersSheet,
} from "../components"
import { CommentsSheet } from "../comments"
import { loadSettings } from "../../store/settings"
import { useIllustDetailState } from "./useIllustDetailState"
import { IllustMediaViewport } from "./IllustMediaViewport"
import { IllustMetaSection } from "./IllustMetaSection"
import { IllustToolbarActionsProps, renderIllustToolbarActions } from "./IllustToolbarActions"
import {
  IllustQuickActionButton,
  IllustTranslateActionButton,
} from "./IllustQuickActionButton"
import { IllustRelatedSection } from "./IllustRelatedSection"
import { IllustAuthorCard } from "./IllustAuthorCard"

export function IllustDetailView(props: { illustID: number }) {
  const { state, actions } = useIllustDetailState(props.illustID)
  // 分栏外壳的右栏：作品标题交给导航栏（左栏 / iPhone 保持空标题，维持原样）
  const layout = useLayoutMetrics()
  const capsuleHeight = useFloatingCapsuleHeight()
  const { isDetailPane, isSplitViewActive } = useDualRoute()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layout.width >= Device.screen.width - 20
  const {
    illust,
    loading,
    error,
    ambientBackgroundNode,
    quickActionPos,
    isAppleMusic,
    pageCount,
    pageURLs,
    pageAspect,
    quality,
    bookmarked,
    bookmarkLoading,
    bookmarkLongPressLocked,
    followed,
    followRestrict,
    followLoading,
    downloading,
    ugoiraExportFormat,
    resolvedSeriesID,
    resolvedSeriesTitle,
    resolvedEpisodeNumber,
    quickActionEnabled,
    quickActionType,
    showComments,
    translateActive,
    translatePages,
    translateOverlayVisible,
    translateFontScale,
    savingTranslated,
    showBookmarkDetail,
    showRelatedUsers,
    mediaReady,
  } = state

  if (loading && !illust) {
    return (
      <ZStack
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      >
        {ambientBackgroundNode}
        <ScrollView
          navigationTitle=""
          navigationBarTitleDisplayMode="inline"
          toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
          toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
          scrollContentBackground="hidden"
        >
          <LoadingView />
        </ScrollView>
      </ZStack>
    )
  }

  if (error && !illust) {
    return (
      <ZStack
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      >
        {ambientBackgroundNode}
        <ScrollView
          navigationTitle=""
          navigationBarTitleDisplayMode="inline"
          toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
          toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
          scrollContentBackground="hidden"
        >
          <ErrorView message={error} onRetry={() => actions.load(true)} />
        </ScrollView>
      </ZStack>
    )
  }

  if (!illust) {
    return (
      <ZStack
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      >
        {ambientBackgroundNode}
        <ScrollView
          navigationTitle=""
          navigationBarTitleDisplayMode="inline"
          toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
          toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
          scrollContentBackground="hidden"
        >
          <ErrorView message="作品不存在" onRetry={() => actions.load(true)} />
        </ScrollView>
      </ZStack>
    )
  }

  const current = illust

  const hasTranslatedPages = Object.values(translatePages).some(
    (p) => Boolean(p?.bubbles && p.bubbles.length > 0)
  )
  const isTranslating = Object.values(translatePages).some((p) => Boolean(p?.loading))
  const hasUntranslatedPages = (() => {
    for (let i = 0; i < pageCount; i++) {
      const p = translatePages[i]
      if (!p?.done || p.error) return true
    }
    return false
  })()

  const toolbarProps: IllustToolbarActionsProps = {
    illust: current,
    isAppleMusic,
    isFullScreenPad,
    quickActionEnabled,
    quickActionType,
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
    onToggleBookmark: actions.toggleBookmark,
    onBookmarkLongPress: actions.handleBookmarkLongPress,
    onSetBookmarkLongPressLocked: actions.setBookmarkLongPressLocked,
    onToggleFollow: () => void actions.toggleFollow(),
    onFollowWithVisibility: (restrict) => void actions.followWithVisibility(restrict),
    onShareIllust: () => void actions.shareIllust(),
    onDownloadUgoira: () => void actions.handleDownloadUgoira(),
    onDownloadUgoiraZip: () => void actions.handleDownloadUgoiraZip(),
    onDownloadIllustToAlbum: () => void actions.handleDownloadIllustToAlbum(),
    onDownloadIllustToZip: () => void actions.handleDownloadIllustToZip(),
    onDownloadManga: (format) => void actions.handleDownloadManga(format),
    onShowComments: () => actions.setShowComments(true),
    translateActive,
    translateOverlayVisible,
    hasTranslatedPages,
    hasUntranslatedPages,
    savingTranslated,
    onStartTranslation: actions.startTranslation,
    onExitTranslation: actions.exitTranslation,
    onToggleTranslateOverlay: actions.toggleTranslateOverlay,
    onTranslateAllPages: () => void actions.translateAllPages(),
    onAdjustTranslateFontScale: actions.adjustTranslateFontScale,
    onSaveTranslatedImages: () => void actions.saveTranslatedImagesToAlbum(),
  }

  const showQuickButton = !isAppleMusic && quickActionEnabled
  const showTranslateButton = translateActive && current.type !== "ugoira"
  const quickButtonNode = showQuickButton ? (
    <IllustQuickActionButton
      illust={current}
      isAppleMusic={isAppleMusic}
      quickActionEnabled={quickActionEnabled}
      quickActionType={quickActionType}
      quickActionPos={quickActionPos}
      bookmarked={bookmarked}
      bookmarkLoading={bookmarkLoading}
      bookmarkLongPressLocked={bookmarkLongPressLocked}
      followed={followed}
      followRestrict={followRestrict}
      followLoading={followLoading}
      downloading={downloading}
      pageCount={pageCount}
      onToggleBookmark={() => void actions.toggleBookmark()}
      onBookmarkLongPress={actions.handleBookmarkLongPress}
      onSetBookmarkLongPressLocked={actions.setBookmarkLongPressLocked}
      onToggleFollow={() => void actions.toggleFollow()}
      onFollowWithVisibility={(restrict) => void actions.followWithVisibility(restrict)}
      onDownloadUgoira={() => void actions.handleDownloadUgoira()}
      onDownloadUgoiraZip={() => void actions.handleDownloadUgoiraZip()}
      onDownloadIllustToAlbum={() => void actions.handleDownloadIllustToAlbum()}
      onDownloadIllustToZip={() => void actions.handleDownloadIllustToZip()}
      onDownloadManga={(format) => void actions.handleDownloadManga(format)}
    />
  ) : null
  const translateButtonNode = showTranslateButton ? (
    <IllustTranslateActionButton
      illust={current}
      translateActive={translateActive}
      translateOverlayVisible={translateOverlayVisible}
      isTranslating={isTranslating}
      hasTranslatedPages={hasTranslatedPages}
      hasUntranslatedPages={hasUntranslatedPages}
      savingTranslated={savingTranslated}
      pageCount={pageCount}
      onToggleTranslateOverlay={actions.toggleTranslateOverlay}
      onTranslateAllPages={() => void actions.translateAllPages()}
      onAdjustTranslateFontScale={actions.adjustTranslateFontScale}
      onSaveTranslatedImages={() => void actions.saveTranslatedImagesToAlbum()}
      onExitTranslation={actions.exitTranslation}
    />
  ) : null
  const leadingFloatNode = quickActionPos === "leading" ? quickButtonNode : translateButtonNode
  const trailingFloatNode = quickActionPos === "leading" ? translateButtonNode : quickButtonNode
  const floatingBottomPadding = 24 + (isAppleMusic ? capsuleHeight : 0)

  return (
    <ZStack
      alignment="bottom"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
    >
      {/* 1. 独立全屏底层：铺满屏幕（含顶部状态栏与灵动岛背后），实现状态栏追色沉浸 */}
      {ambientBackgroundNode}

      {/* 2. 滚动内容层：受顶部安全区保护，插画图片与主要内容从安全区下方正常排版，绝不被灵动岛遮挡 */}
      <ScrollView
        navigationTitle={isDetailPane ? current.title : ""}
        navigationBarTitleDisplayMode="inline"
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
        scrollContentBackground="hidden"
        toolbar={{
          topBarTrailing: renderIllustToolbarActions(toolbarProps),
        }}
      >
        <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {/* 大图区：动图走播放器；图片无限向下滚动展示全部页，支持原位翻译 */}
          <IllustMediaViewport
            illust={current}
            quality={quality}
            pageCount={pageCount}
            pageURLs={pageURLs}
            pageAspect={pageAspect}
            translateActive={translateActive}
            translatePages={translatePages}
            translateOverlayVisible={translateOverlayVisible}
            translateFontScale={translateFontScale}
            onMediaReady={() => actions.handleMainImageLoaded()}
            onMainImageLoaded={actions.handleMainImageLoaded}
            onOpenGallery={actions.openGallery}
            onTranslatePage={(idx, force) => void actions.translatePage(idx, force)}
            onToggleBubbleVisibility={actions.toggleBubbleVisibility}
          />

          {/* 元数据区：标题、指标、简介、标签、漫画话数翻页器 */}
          <IllustMetaSection
            illust={current}
            pageCount={pageCount}
            resolvedSeriesID={resolvedSeriesID}
            resolvedSeriesTitle={resolvedSeriesTitle}
            resolvedEpisodeNumber={resolvedEpisodeNumber}
            onOpenComments={() => actions.setShowComments(true)}
          />

          {/* 作者名片与作品橱窗 */}
          <IllustAuthorCard
            user={current.user}
            illustType={current.type}
            onFollowSuccess={() => {
              if (loadSettings().showRelatedUsersOnFollow) {
                actions.setShowRelatedUsers(true)
              }
            }}
          />

          {/* 关联推荐作品流 */}
          <IllustRelatedSection
            illustID={current.id}
            enabled={mediaReady}
          />
        </VStack>

        {/* 评论半屏弹窗 */}
        <VStack
          sheet={{
            content: (
              <CommentsSheet
                illustID={current.id}
                totalComments={current.total_comments}
                onClose={() => actions.setShowComments(false)}
                onCommentAdded={actions.incrementCommentCount}
              />
            ),
            isPresented: showComments,
            onChanged: actions.setShowComments,
          }}
        />

        {/* 收藏详情面板 */}
        <VStack
          sheet={{
            content: (
              <BookmarkDetailSheet
                item={current}
                bookmarked={bookmarked}
                loadDetail={(token) => bookmarkDetail(current.id, token)}
                loadTags={(restrict, token) =>
                  bookmarkTags(session.userID ?? 0, restrict, token)
                }
                save={(restrict, tags, token) =>
                  addBookmark(current.id, restrict, tags, token)
                }
                onSaved={() => {
                  actions.setBookmarked(true)
                  updateHistoryBookmark(current.id, true)
                }}
                onClose={() => actions.setShowBookmarkDetail(false)}
              />
            ),
            isPresented: showBookmarkDetail,
            onChanged: actions.setShowBookmarkDetail,
          }}
        />

        {/* 相关用户面板 */}
        <VStack
          sheet={{
            content: (
              <RelatedUsersSheet
                seedUserID={current.user.id}
                seedUserName={current.user.name}
                onClose={() => actions.setShowRelatedUsers(false)}
              />
            ),
            isPresented: showRelatedUsers,
            onChanged: actions.setShowRelatedUsers,
          }}
        />
      </ScrollView>

      {/* 3. 悬浮快捷球与对侧翻译球 */}
      {leadingFloatNode || trailingFloatNode ? (
        <HStack
          alignment="center"
          frame={{ maxWidth: "infinity" }}
          padding={{ bottom: floatingBottomPadding, horizontal: 30 }}
        >
          {leadingFloatNode}
          <Spacer />
          {trailingFloatNode}
        </HStack>
      ) : null}
    </ZStack>
  )
}

export * from "./types"
export * from "./useIllustDetailState"
export * from "./IllustMediaViewport"
export * from "./IllustMetaSection"
export * from "./IllustToolbarActions"
export * from "./IllustQuickActionButton"
export * from "./IllustRelatedSection"
