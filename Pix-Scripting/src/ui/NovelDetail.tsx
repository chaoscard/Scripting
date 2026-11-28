import {
  Button,
  Device,
  Divider,
  DragGesture,
  FlowLayout,
  GlassEffectContainer,
  Group,
  HStack,
  Image,
  LazyVStack,
  LongPressGesture,
  Menu,
  NavigationLink,
  Picker,
  ProgressView,
  Rectangle,
  ScrollView,
  ScrollViewReader,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
  VStack,
  ZStack,
  VirtualNode,
  type Color,
  type ScrollViewProxy,
} from "scripting"
import { appGlass, appInteractiveGlass, appThemeColor } from "./components/glass"
import {
  addNovelBookmark,
  addNovelMarker,
  deleteNovelMarker,
  followDetail,
  followUser,
  nextNovels,
  novelBookmarkDetail,
  novelBookmarkTags,
  novelDetail,
  novelViewerData,
  relatedNovels,
  removeNovelBookmark,
  unfollowUser,
  userNovels,
} from "../api/pixiv"
import { session } from "../api/session"
import { triggerHaptic } from "../platform/haptics"
import { exportNovelToEpub } from "../downloader"
import {
  currentBatchSize,
  useAsyncGuard,
  useLatest,
  useNovelBookmark,
  useNovelMarker,
  useLayoutMetrics,
  useOpenBookmarkDetailListener,
  useOpenRelatedUsersListener,
  usePagedList,
  waitForNovelLoadingFeedback,
} from "./Hooks"
import { useNovelExperimentalAmbientPalette } from "./ambient"
import { useFloatingCapsuleHeight } from "./bottomAccessory"
import { novelThumbUrlOf, prefetch } from "../image/imageLoader"
import {
  recordNovelHistory,
  updateNovelHistoryBookmark,
} from "../store/history"
import {
  flushNovelProgress,
  getNovelProgress,
  recordNovelProgress,
} from "../store/novelProgress"
import { getSeriesByWorkID, recordWorkSeriesAssociation } from "../store/seriesCache"
import {
  getEffectiveFollowState,
  getUserFollowRestrict,
  isUserFollowed,
  notifyUserFollowChanged,
  onUserFollowChanged,
  recordUserFollowed,
  type FollowRestrict,
} from "../store/userFollow"
import {
  getCachedNovelBookmark,
  getCachedNovelMarker,
  recordNovelMarker,
} from "../store/bookmarkSync"
import { cacheNovel, getCachedNovel } from "../store/novelCache"
import type { PixivNovel, PixivNovelDetail, PixivUser, PixivUserPreview, TextEmbeddedImage } from "../types"
import {
  loadSettings,
  onSettingsChanged,
} from "../store/settings"
import {
  getNovelContentBlockReason,
  isNovelContentVisible,
} from "../store/contentFilter"
import {
  AvatarImage,
  BookmarkDetailSheet,
  ErrorView,
  ExpandableIntroduction,
  formatDate,
  formatNumber,
  formatWordCount,
  LoadingView,
  LoadMoreTrigger,
  NovelCard,
  RelatedSection,
  RelatedUsersSheet,
  TagChip,
} from "./components"
import { SeriesEpisodePager } from "./SeriesEpisodePager"
import { NovelReaderView, NovelReaderWebView } from "./NovelReader"
import { ConnectionRow } from "./components/ConnectionRow"
import { NovelImmersiveReaderView } from "./NovelImmersiveReader"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import { CommentsSheet } from "./comments"
import { NovelAISheet, type NovelAIMode } from "./aiSheet"
import { NovelTypographySheet } from "./NovelTypographySheet"
import {
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import { cleanHtmlCaption } from "../api/aiService"
import { renderDestination, requestPixivRoute } from "../store/routeNavigation"
import { AppNavigationLink, useDualRoute } from "./DualRouteContext"
import { getActiveZoomNamespace } from "./NavigationZoomContext"

const BLOCKED_BY_BLOCKLIST_MESSAGE = "该小说已被屏蔽（标签或作者在黑名单中）"
const BLOCKED_BY_RESTRICTION_MESSAGE = "该小说被内容显示设置过滤，暂时无法显示"

function isNovelChunkId(id: string): boolean {
  return (
    id.startsWith("chunk-") ||
    id.startsWith("chapter-") ||
    id.startsWith("ch-") ||
    id.startsWith("page-") ||
    id.startsWith("jump-") ||
    id.startsWith("up-") ||
    id.startsWith("px-")
  )
}

function historyNovelFromDetail(detail: PixivNovelDetail): PixivNovel {
  return { ...detail, is_muted: false, visible: true }
}

function isVirtualNode(v: unknown): v is VirtualNode {
  return !!v && typeof v === "object" && ("render" in v || "isInternal" in v || "props" in v)
}

export function NovelDetailView(props: { novelID: number }) {
  const { novelID } = props
  const cachedNovel = useMemo(() => getCachedNovel(novelID), [novelID])
  const [novel, setNovel] = useState<PixivNovelDetail | null>(null)
  const [text, setText] = useState("")
  const [textEmbeddedImages, setTextEmbeddedImages] = useState<Record<string, TextEmbeddedImage> | undefined>(undefined)
  const [textError, setTextError] = useState<string | null>(null)
  const [readerReady, setReaderReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bookmarked, setBookmarked] = useNovelBookmark(
    novelID,
    cachedNovel?.is_bookmarked ?? false
  )
  const [bookmarkLoading, setBookmarkLoading] = useState(false)
  const [bookmarkLongPressLocked, setBookmarkLongPressLocked] = useState(false)
  const [showBookmarkDetail, setShowBookmarkDetail] = useState(false)
  useOpenBookmarkDetailListener("novel", novelID, () => {
    setShowBookmarkDetail(true)
  })
  const [followed, setFollowed] = useState(() => {
    if (cachedNovel?.user?.id) {
      return getEffectiveFollowState(
        cachedNovel.user.id,
        cachedNovel.user.is_followed ?? false
      ).followed
    }
    return false
  })
  const [followRestrict, setFollowRestrict] = useState<FollowRestrict | null>(() => {
    if (cachedNovel?.user?.id) {
      return getEffectiveFollowState(
        cachedNovel.user.id,
        cachedNovel.user.is_followed ?? false
      ).restrict
    }
    return null
  })
  const [followLoading, setFollowLoading] = useState(false)
  const [showRelatedUsers, setShowRelatedUsers] = useState(false)
  useOpenRelatedUsersListener(novel?.user?.id ?? cachedNovel?.user?.id, () => {
    setShowRelatedUsers(true)
  })
  const [showComments, setShowComments] = useState(false)
  const [showAISheet, setShowAISheet] = useState(false)
  const [showTypographySheet, setShowTypographySheet] = useState(false)
  const [showImmersiveReader, setShowImmersiveReader] = useState(false)
  const [readerSettings, setReaderSettings] = useState<NovelReaderSettings>(() => loadNovelReaderSettings())
  const [aiMode, setAIMode] = useState<NovelAIMode>("caption")
  const [markerPage, setMarkerPage] = useNovelMarker(novelID, null)
  const initialProgress = useMemo(() => getNovelProgress(novelID), [novelID])
  const scrollPos = useObservable<string | null>(initialProgress?.chunkId ?? null)
  const [currentPage, setCurrentPage] = useState<number>(
    () => initialProgress?.page ?? getCachedNovelMarker(novelID) ?? 1
  )
  const [totalPages, setTotalPages] = useState(1)
  const [pagerVisible, setPagerVisible] = useState(true)
  const [markerBusy, setMarkerBusy] = useState(false)
  const [quickActionEnabled, setQuickActionEnabled] = useState(
    () => loadSettings().quickActionButtonEnabled
  )
  const [quickActionType, setQuickActionType] = useState(
    () => loadSettings().quickActionButtonAction
  )
  const [quickActionPos, setQuickActionPos] = useState(
    () => loadSettings().quickActionButtonPosition
  )
  const [immersiveReaderEnabled, setImmersiveReaderEnabled] = useState(
    () => loadSettings().novelImmersiveReaderEnabled
  )
  const [pageLayout, setPageLayout] = useState(() => loadSettings().pageLayout)
  const isAppleMusic = pageLayout === "appleMusic"


  // 分栏外壳的右栏：小说标题交给导航栏（左栏 / iPhone 保持空标题，维持原样）
  const layout = useLayoutMetrics()
  const { isDetailPane, isSplitViewActive } = useDualRoute()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layout.width >= Device.screen.width - 20

  // 底部自绘覆盖层（苹果音乐浮动胶囊）的**实测**高度；未出现为 0。
  // 避让值跟随胶囊内容自适应，不写死常量。
  const capsuleHeight = useFloatingCapsuleHeight()
  const bottomOverlayInset = isAppleMusic ? capsuleHeight : 0

  const guard = useAsyncGuard()
  const novelRef = useLatest(novel)
  const errorRef = useLatest(error)
  const readerSettingsRef = useLatest(readerSettings)
  const currentPageRef = useLatest(currentPage)
  const recordedIDRef = useRef<number | null>(null)

  useEffect(() => {
    const cached = getCachedNovel(novelID)
    if (cached && recordedIDRef.current !== cached.id) {
      recordedIDRef.current = cached.id
      const n: PixivNovel =
        "is_muted" in cached
          ? (cached as PixivNovel)
          : historyNovelFromDetail(cached as PixivNovelDetail)
      recordNovelHistory(n)
    }
  }, [novelID])
  const proxyRef = useRef<ScrollViewProxy | null>(null)
  const initialScrollChunkIdRef = useRef<string | null>(initialProgress?.chunkId ?? null)
  const lastRecordedChunkRef = useRef<string | null>(initialProgress?.chunkId ?? null)
  const isRestoringScrollRef = useRef<boolean>(
    Boolean(
      initialProgress?.chunkId &&
        initialProgress.chunkId !== "novel-top-anchor" &&
        initialProgress.chunkId !== "novel-header-content"
    )
  )
  const hasRestoredScrollRef = useRef(false)
  const isUnmountingRef = useRef(false)
  const isDisappearedRef = useRef(false)
  const lastDeviceLandscapeRef = useRef(Device.isLandscape)
  const lastScreenWidthRef = useRef(Device.screen.width)
  const lastLayoutWidthRef = useRef(layout.width)
  const isLayoutResizingRef = useRef(false)
  const isUserDraggingRef = useRef(false)
  const resizeDebounceTimerRef = useRef<any>(null)

  // 1. Render 阶段同步探测物理转屏与栏宽剧烈突变（不等异步 useEffect，消灭毫秒级真空期）
  const currentLandscape = Device.isLandscape
  const currentScreenWidth = Device.screen.width
  const currentLayoutWidth = layout.width

  const hasOrientationChanged = currentLandscape !== lastDeviceLandscapeRef.current
  const hasScreenWidthChanged = Math.abs(currentScreenWidth - lastScreenWidthRef.current) > 20
  const hasLayoutWidthChanged = Math.abs(currentLayoutWidth - lastLayoutWidthRef.current) > 25

  if (hasOrientationChanged || hasScreenWidthChanged || hasLayoutWidthChanged) {
    isLayoutResizingRef.current = true
    isRestoringScrollRef.current = true
  }

  const rawSeries = novel?.series ?? (novel as any)?.novel_series
  const rawSeriesObj = Array.isArray(rawSeries) ? rawSeries[0] : rawSeries
  const associatedRef = getSeriesByWorkID(novelID, "novel")
  const resolvedSeriesID = rawSeriesObj?.id ?? associatedRef?.seriesID ?? null
  const resolvedSeriesTitle = rawSeriesObj?.title ?? associatedRef?.seriesTitle ?? null
  const resolvedEpisodeNumber = novel?.episode_number ?? associatedRef?.episodeNumber ?? null

  const coverUrl =
    novel?.image_urls?.large ||
    novel?.image_urls?.medium ||
    (novel?.series as any)?.cover_image_urls?.medium ||
    null
  const {
    ambientBackground,
    ambientPalette,
    ambientAlgorithm,
    ambientEnabled,
  } = useNovelExperimentalAmbientPalette(coverUrl)

  const performScrollRestoration = useCallback(
    (targetChunk?: string, forceDirect = false) => {
      if (!forceDirect && readerSettingsRef.current.layoutDirection === "vertical") {
        isRestoringScrollRef.current = false
        hasRestoredScrollRef.current = true
        scrollPos.setValue("novel-top-anchor")
        try {
          proxyRef.current?.scrollTo("novel-top-anchor", "top")
        } catch {}
        return
      }

      const saved = getNovelProgress(novelID)
      const target =
        targetChunk ??
        saved?.chunkId ??
        (saved?.page && saved.page > 1 ? `page-${saved.page}` : undefined)

      if (
        !target ||
        target === "novel-top-anchor" ||
        target === "novel-header-content"
      ) {
        isRestoringScrollRef.current = false
        hasRestoredScrollRef.current = true
        return
      }

      initialScrollChunkIdRef.current = target
      lastRecordedChunkRef.current = target
      isRestoringScrollRef.current = true
      scrollPos.setValue(target)

      const attempts = [30, 80, 160, 300, 550, 900, 1400]
      attempts.forEach((delay) => {
        setTimeout(() => {
          if (isDisappearedRef.current || isUnmountingRef.current) return
          try {
            scrollPos.setValue(target)
            proxyRef.current?.scrollTo(target, "top")
          } catch {}
        }, delay)
      })

      setTimeout(() => {
        isRestoringScrollRef.current = false
        hasRestoredScrollRef.current = true
      }, 1600)
    },
    [novelID, scrollPos]
  )

  // 监听屏幕旋转与栏宽剧烈变化（尤其是平行视界）：加锁防误报 + 稳定后自动重锚定恢复
  useEffect(() => {
    const orientationChanged = Device.isLandscape !== lastDeviceLandscapeRef.current
    const screenWidthChanged = Math.abs(Device.screen.width - lastScreenWidthRef.current) > 20
    const layoutWidthChanged = Math.abs(layout.width - lastLayoutWidthRef.current) > 25

    lastDeviceLandscapeRef.current = Device.isLandscape
    lastScreenWidthRef.current = Device.screen.width
    lastLayoutWidthRef.current = layout.width

    if (!orientationChanged && !screenWidthChanged && !layoutWidthChanged) {
      return
    }

    isLayoutResizingRef.current = true
    isRestoringScrollRef.current = true

    if (resizeDebounceTimerRef.current) {
      clearTimeout(resizeDebounceTimerRef.current)
    }

    resizeDebounceTimerRef.current = setTimeout(() => {
      if (isDisappearedRef.current || isUnmountingRef.current) return

      // 横排模式下：主动将 ScrollView 精准重新锚定回当前阅读的分块
      if (readerSettingsRef.current.layoutDirection === "horizontal") {
        const saved = getNovelProgress(novelID)
        const target =
          lastRecordedChunkRef.current ??
          saved?.chunkId ??
          (saved?.page && saved.page > 1 ? `page-${saved.page}` : undefined)

        if (
          target &&
          target !== "novel-top-anchor" &&
          target !== "novel-header-content"
        ) {
          performScrollRestoration(target, true)
        } else {
          isRestoringScrollRef.current = false
        }
      }

      // 稍后解开布局重排保护锁
      setTimeout(() => {
        isLayoutResizingRef.current = false
      }, 350)
    }, 200)

    return () => {
      if (resizeDebounceTimerRef.current) {
        clearTimeout(resizeDebounceTimerRef.current)
      }
    }
  }, [layout.width, novelID, performScrollRestoration])

  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => {
      const prevDirection = readerSettingsRef.current.layoutDirection
      const newDirection = updated.layoutDirection
      readerSettingsRef.current = updated
      setReaderSettings(updated)

      if (prevDirection !== newDirection) {
        flushNovelProgress()
        const saved = getNovelProgress(novelID)
        const targetPage = saved?.page ?? 1
        const targetChunk = saved?.chunkId ?? (targetPage > 1 ? `page-${targetPage}` : undefined)

        if (targetPage !== currentPageRef.current) {
          setCurrentPage(targetPage)
        }

        if (newDirection === "horizontal") {
          // 切换回横排模式：必须立即重置恢复锁，并精确执行目标分块定位
          if (
            targetChunk &&
            targetChunk !== "novel-top-anchor" &&
            targetChunk !== "novel-header-content"
          ) {
            performScrollRestoration(targetChunk, true)
          }
        } else if (newDirection === "vertical") {
          // 切换到竖排模式：重置外层整体 ScrollView 至顶部小说区域，绝不跌落到相关推荐区
          isRestoringScrollRef.current = false
          hasRestoredScrollRef.current = true
          scrollPos.setValue("novel-top-anchor")
          try {
            proxyRef.current?.scrollTo("novel-top-anchor", "top")
          } catch {}
          const delays = [20, 60, 120, 250, 450]
          delays.forEach((d) => {
            setTimeout(() => {
              if (isDisappearedRef.current || isUnmountingRef.current) return
              try {
                scrollPos.setValue("novel-top-anchor")
                proxyRef.current?.scrollTo("novel-top-anchor", "top")
              } catch {}
            }, d)
          })
        }
      }
    })
  }, [novelID, performScrollRestoration])

  async function load() {
    const g = guard()
    setLoading(true)
    setReaderReady(false)
    setError(null)
    try {
      const [detail, viewer] = await Promise.all([
        session.call((token) => novelDetail(novelID, token)),
        session.call((token) => novelViewerData(novelID, token)),
      ])
      if (!g.isCurrent()) return
      if (detail) {
        cacheNovel(detail)
      }
      if (detail.user?.id) {
        recordUserFollowed(detail.user.id, detail.user.is_followed ?? false)
      }
      const settings = loadSettings()
      const isExempt =
        settings.exemptFilterForPersonal &&
        (detail.user?.is_followed === true ||
          (detail.user?.id != null && isUserFollowed(detail.user.id) === true) ||
          detail.is_bookmarked === true ||
          getCachedNovelBookmark(detail.id) === true ||
          followed ||
          bookmarked)
      const blockReason = getNovelContentBlockReason(detail, settings, undefined, {
        exemptRestrictions: isExempt,
      })
      if (blockReason !== null) {
        setNovel(null)
        setText("")
        setError(
          blockReason === "blocklist"
            ? BLOCKED_BY_BLOCKLIST_MESSAGE
            : BLOCKED_BY_RESTRICTION_MESSAGE
        )
        return
      }

      setNovel(detail)
      setBookmarked(detail.is_bookmarked)
      const effectiveFollow = detail.user?.id
        ? getEffectiveFollowState(detail.user.id, detail.user.is_followed ?? false)
        : { followed: detail.user?.is_followed ?? false, restrict: null }
      setFollowed(effectiveFollow.followed)
      if (effectiveFollow.restrict) {
        setFollowRestrict(effectiveFollow.restrict)
      } else if (!effectiveFollow.followed) {
        setFollowRestrict(null)
      }
      if (effectiveFollow.followed && detail.user?.id) {
        session
          .call((token) => followDetail(detail.user.id, token))
          .then((d) => {
            if (g.isCurrent()) {
              setFollowed(d.is_followed)
              setFollowRestrict(d.is_followed ? (d.restrict ?? "public") : null)
            }
          })
          .catch(() => {})
      }
      if (detail.series?.id) {
        recordWorkSeriesAssociation(
          detail.id,
          "novel",
          detail.series.id,
          detail.series.title,
          detail.episode_number
        )
      }
      const detailMarker = (detail as any)?.novel_marker?.page ?? (detail as any)?.marker?.page ?? null
      const existingCached = getCachedNovelMarker(detail.id)
      const savedProgress = getNovelProgress(detail.id)
      let targetMarker = existingCached
      if (detailMarker !== null && detailMarker > 0) {
        if (existingCached == null || existingCached <= 1 || detailMarker > 1) {
          targetMarker = detailMarker
          setMarkerPage(detailMarker)
          recordNovelMarker(detail.id, detailMarker)
        }
      }
      if (savedProgress?.page && savedProgress.page > 0) {
        setCurrentPage(savedProgress.page)
        if (
          savedProgress.chunkId &&
          savedProgress.chunkId !== "novel-top-anchor" &&
          savedProgress.chunkId !== "novel-header-content"
        ) {
          initialScrollChunkIdRef.current = savedProgress.chunkId
          lastRecordedChunkRef.current = savedProgress.chunkId
          isRestoringScrollRef.current = true
          scrollPos.setValue(savedProgress.chunkId)
        }
      } else if (targetMarker && targetMarker > 1) {
        setCurrentPage(targetMarker)
      }
      if (recordedIDRef.current !== detail.id) {
        recordedIDRef.current = detail.id
        recordNovelHistory(historyNovelFromDetail(detail))
      }
      const resolvedEmbeddedImages =
        viewer.textEmbeddedImages ??
        (detail as any)?.textEmbeddedImages ??
        (detail as any)?.text_embedded_images ??
        undefined
      setText(viewer.text)
      setTextEmbeddedImages(resolvedEmbeddedImages)
      setTextError(null)
      if (!viewer.text) {
        setReaderReady(true)
      }
    } catch (err: any) {
      if (g.isCurrent()) {
        setError(err?.message ?? "加载失败")
        setReaderReady(true)
      }
    } finally {
      if (g.isCurrent()) setLoading(false)
    }
  }

  useEffect(() => {
    const saved = getNovelProgress(novelID)
    const cachedMarker = getCachedNovelMarker(novelID)
    const targetPage = saved?.page ?? cachedMarker ?? 1
    setCurrentPage(targetPage)
    initialScrollChunkIdRef.current = saved?.chunkId ?? null
    lastRecordedChunkRef.current = saved?.chunkId ?? null
    isRestoringScrollRef.current = Boolean(
      saved?.chunkId &&
        saved.chunkId !== "novel-top-anchor" &&
        saved.chunkId !== "novel-header-content"
    )
    hasRestoredScrollRef.current = false
    if (saved?.chunkId && saved.chunkId !== "novel-top-anchor") {
      scrollPos.setValue(saved.chunkId)
    }
    setPagerVisible(true)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novelID])

  useEffect(() => {
    isUnmountingRef.current = false
    return () => {
      isUnmountingRef.current = true
      flushNovelProgress()
    }
  }, [])

  useEffect(() => {
    return onUserFollowChanged((changedUserID, nextFollowed, nextRestrict) => {
      if (changedUserID === novelRef.current?.user?.id) {
        setFollowed(nextFollowed)
        setFollowRestrict(nextFollowed ? (nextRestrict ?? "public") : null)
      }
    })
  }, [])

  // 屏蔽黑名单变化时撤下或恢复已打开的内容，并同步快捷操作设置。
  useEffect(() => {
    return onSettingsChanged(() => {
      const settings = loadSettings()
      setQuickActionEnabled(settings.quickActionButtonEnabled)
      setQuickActionType(settings.quickActionButtonAction)
      setQuickActionPos(settings.quickActionButtonPosition)
      setImmersiveReaderEnabled(settings.novelImmersiveReaderEnabled)
      setPageLayout(settings.pageLayout)
      const current = novelRef.current
      if (current) {
        const isExempt =
          settings.exemptFilterForPersonal &&
          (current.user?.is_followed === true ||
            (current.user?.id != null && isUserFollowed(current.user.id) === true) ||
            current.is_bookmarked === true ||
            getCachedNovelBookmark(current.id) === true ||
            followed ||
            bookmarked)
        const blockReason = getNovelContentBlockReason(current, settings, undefined, {
          exemptRestrictions: isExempt,
        })
        if (blockReason !== null) {
          guard()
          setNovel(null)
          setText("")
          setTextEmbeddedImages(undefined)
          setError(
            blockReason === "blocklist"
              ? BLOCKED_BY_BLOCKLIST_MESSAGE
              : BLOCKED_BY_RESTRICTION_MESSAGE
          )
          setLoading(false)
        }
      } else if (
        !current &&
        (errorRef.current === BLOCKED_BY_BLOCKLIST_MESSAGE ||
          errorRef.current === BLOCKED_BY_RESTRICTION_MESSAGE)
      ) {
        load()
      }
    })
  }, [bookmarked, followed])

  async function toggleBookmark() {
    if (!novel || bookmarkLoading) return
    triggerHaptic("medium")
    setBookmarkLoading(true)
    try {
      if (bookmarked) {
        await session.call((token) => removeNovelBookmark(novel.id, token))
        setBookmarked(false)
      } else {
        await session.call((token) =>
          addNovelBookmark(novel.id, "public", token)
        )
        setBookmarked(true)
      }
      updateNovelHistoryBookmark(novel.id, !bookmarked)
    } catch {
      // ignore
    } finally {
      setBookmarkLoading(false)
    }
  }

  async function bookmarkAndFollow() {
    if (!novel || bookmarkLoading || followLoading) return
    setBookmarkLoading(true)
    try {
      if (!bookmarked) {
        await session.call((token) => addNovelBookmark(novel.id, "public", token))
        setBookmarked(true)
        updateNovelHistoryBookmark(novel.id, true)
      }
      if (!followed) {
        await session.call((token) => followUser(novel.user.id, "public", token))
        setFollowed(true)
        if (loadSettings().showRelatedUsersOnFollow) {
          setShowRelatedUsers(true)
        }
      }
    } catch {
      // ignore
    } finally {
      setBookmarkLoading(false)
    }
  }

  function handleBookmarkLongPress() {
    const action = loadSettings().longPressBookmarkAction
    if (action === "off") return
    triggerHaptic("medium")
    if (action === "follow") {
      void bookmarkAndFollow()
    } else {
      setShowBookmarkDetail(true)
    }
  }

  async function followWithVisibility(restrict: "public" | "private") {
    if (!novel || followLoading) return
    triggerHaptic("medium")
    setFollowLoading(true)
    try {
      await session.call((token) => followUser(novel.user.id, restrict, token))
      setFollowed(true)
      setFollowRestrict(restrict)
      notifyUserFollowChanged(novel.user.id, true, restrict)
      if (loadSettings().showRelatedUsersOnFollow) {
        setShowRelatedUsers(true)
      }
    } catch {
      // ignore
    } finally {
      setFollowLoading(false)
    }
  }

  async function toggleFollow() {
    if (!novel || followLoading) return
    if (!followed) {
      triggerHaptic("light")
      setFollowLoading(true)
      try {
        await session.call((token) => followUser(novel.user.id, "public", token))
        setFollowed(true)
        setFollowRestrict("public")
        notifyUserFollowChanged(novel.user.id, true, "public")
        if (loadSettings().showRelatedUsersOnFollow) {
          setShowRelatedUsers(true)
        }
      } catch {
        // ignore
      } finally {
        setFollowLoading(false)
      }
      return
    }
    triggerHaptic("light")
    setFollowLoading(true)
    try {
      await session.call((token) => unfollowUser(novel.user.id, token))
      setFollowed(false)
      setFollowRestrict(null)
      notifyUserFollowChanged(novel.user.id, false)
    } catch {
      // ignore
    } finally {
      setFollowLoading(false)
    }
  }

  const handlePageChange = useCallback((newPage: number) => {
    if (newPage < 1) return
    setCurrentPage(newPage)
    setPagerVisible(true)
    initialScrollChunkIdRef.current = null
    lastRecordedChunkRef.current = null
    isRestoringScrollRef.current = false
    hasRestoredScrollRef.current = true
    scrollPos.setValue("novel-top-anchor")
    recordNovelProgress(novelID, newPage, undefined, true)
    try {
      proxyRef.current?.scrollTo("novel-top-anchor", "top")
    } catch {
      // ignore
    }
  }, [novelID, scrollPos])

  const handleReaderReady = useCallback((parsedTotalPages: number) => {
    setTotalPages(parsedTotalPages)
    setReaderReady(true)
    setCurrentPage((prev) => {
      if (prev > parsedTotalPages) return parsedTotalPages
      return prev
    })
    if (readerSettingsRef.current.layoutDirection === "horizontal") {
      const saved = getNovelProgress(novelID)
      const target = saved?.chunkId
      if (target && target !== "novel-top-anchor" && target !== "novel-header-content") {
        performScrollRestoration(target)
      }
    }
  }, [novelID, performScrollRestoration, readerSettingsRef])

  useEffect(() => {
    if (readerReady && !loading) {
      if (readerSettingsRef.current.layoutDirection === "vertical") {
        isRestoringScrollRef.current = false
        hasRestoredScrollRef.current = true
        scrollPos.setValue("novel-top-anchor")
        try {
          proxyRef.current?.scrollTo("novel-top-anchor", "top")
        } catch {}
        return
      }

      const target = initialScrollChunkIdRef.current
      if (
        target &&
        target !== "novel-top-anchor" &&
        target !== "novel-header-content" &&
        !hasRestoredScrollRef.current
      ) {
        hasRestoredScrollRef.current = true
        performScrollRestoration(target)
      } else {
        const t = setTimeout(() => {
          isRestoringScrollRef.current = false
          hasRestoredScrollRef.current = true
        }, 200)
        return () => clearTimeout(t)
      }
    }
  }, [readerReady, loading, performScrollRestoration, readerSettingsRef])

  async function handleToggleSpecificPageMarker(targetPage: number) {
    if (!novel || markerBusy) return
    triggerHaptic("light")
    setMarkerBusy(true)
    try {
      if (markerPage === targetPage) {
        await session.call((token) => deleteNovelMarker(novel.id, token))
        setMarkerPage(null)
      } else {
        await session.call((token) => addNovelMarker(novel.id, targetPage, token))
        setMarkerPage(targetPage)
      }
    } catch (e: any) {
      console.warn("Toggle novel marker failed:", e)
    } finally {
      setMarkerBusy(false)
    }
  }

  async function handleToggleMarker() {
    const target = currentPage || markerPage || 1
    await handleToggleSpecificPageMarker(target)
  }

  const [downloadingEpub, setDownloadingEpub] = useState(false)

  async function handleDownloadNovelEpub() {
    if (downloadingEpub) return
    triggerHaptic("light")
    setDownloadingEpub(true)
    try {
      let fullText = text
      const imagesMap: Record<string, string> = {}
      if (textEmbeddedImages) {
        Object.entries(textEmbeddedImages).forEach(([key, imgObj]) => {
          const url =
            imgObj?.urls?.original ||
            imgObj?.urls?.["1200x1200"] ||
            imgObj?.urls?.["480mw"] ||
            (imgObj as any)?.urls?.large ||
            (imgObj as any)?.urls?.medium ||
            (imgObj as any)?.url
          if (url) {
            imagesMap[key] = url
            if (imgObj.novelImageId && imgObj.novelImageId !== key) {
              imagesMap[imgObj.novelImageId] = url
            }
          }
        })
      }

      let cover = current.image_urls?.large || current.image_urls?.medium

      if (!fullText) {
        const viewer = await session.call((token) => novelViewerData(current.id, token))
        if (viewer && viewer.text) {
          fullText = viewer.text
          if (viewer.coverUrl) cover = viewer.coverUrl
          if (viewer.textEmbeddedImages) {
            Object.entries(viewer.textEmbeddedImages).forEach(([key, imgObj]) => {
              const url =
                imgObj?.urls?.original ||
                imgObj?.urls?.["1200x1200"] ||
                imgObj?.urls?.["480mw"] ||
                (imgObj as any)?.urls?.large ||
                (imgObj as any)?.urls?.medium ||
                (imgObj as any)?.url
              if (url) {
                imagesMap[key] = url
                if (imgObj.novelImageId && imgObj.novelImageId !== key) {
                  imagesMap[imgObj.novelImageId] = url
                }
              }
            })
          }
        }
      }

      if (!fullText) {
        return
      }

      const isR18 = (current.x_restrict ?? 0) > 0 || current.tags?.some((t) => /r-?18/i.test(t.name))
      const filePath = await exportNovelToEpub({
        id: current.id,
        title: current.title,
        author: current.user?.name || "Unknown",
        authorId: current.user?.id,
        seriesTitle: resolvedSeriesTitle ?? undefined,
        description: current.caption,
        tags: current.tags?.map((t) => t.name),
        createdDate: current.create_date,
        isR18,
        coverUrl: cover,
        chapters: [
          {
            id: current.id,
            title: current.title,
            text: fullText,
            images: imagesMap,
            caption: current.caption,
          },
        ],
      })

      if (filePath) {
        triggerHaptic("success")
        await ShareSheet.present([filePath])
      }
    } catch (e: any) {
      console.log("handleDownloadNovelEpub error:", e?.message ?? e)
    } finally {
      setDownloadingEpub(false)
    }
  }

  async function shareNovel() {
    if (!novel) return
    triggerHaptic("selection")
    await ShareSheet.present([`https://www.pixiv.net/novel/show.php?id=${novel.id}`])
  }

  if (loading) {
    return (
      <ZStack>
        {isVirtualNode(ambientBackground) ? (
          ambientBackground
        ) : (
          <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
        )}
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
  if (error || !novel) {
    return (
      <ZStack>
        {isVirtualNode(ambientBackground) ? (
          ambientBackground
        ) : (
          <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
        )}
        <ScrollView
          navigationTitle=""
          navigationBarTitleDisplayMode="inline"
          toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
          toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
          scrollContentBackground="hidden"
        >
          <ErrorView message={error ?? "小说不存在"} onRetry={load} />
        </ScrollView>
      </ZStack>
    )
  }

  const current = novel

  if (resolvedSeriesID) {
    recordWorkSeriesAssociation(current.id, "novel", resolvedSeriesID, resolvedSeriesTitle, resolvedEpisodeNumber)
  }

  function renderQuickButton() {
    if (isAppleMusic || !quickActionEnabled || !current) return null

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
      action = toggleBookmark
      gesture = LongPressGesture({ minDuration: 500 }).onEnded(() => {
        setBookmarkLongPressLocked(true)
        handleBookmarkLongPress()
        setTimeout(() => setBookmarkLongPressLocked(false), 1500)
      })
    } else if (quickActionType === "follow") {
      iconName = followed
        ? followRestrict === "private"
          ? "person.badge.shield.checkmark"
          : "person.fill.checkmark"
        : "person.badge.plus"
      iconColor = followed ? "tintColor" : "label"
      disabled = followLoading
      action = () => void toggleFollow()
      contextMenu = {
        menuItems: (
          <Group>
            {current.user?.id ? (
              <Button
                title="查看主页"
                systemImage="person.crop.circle"
                action={() => void requestPixivRoute(`user:${current.user?.id}`)}
              />
            ) : null}
            {followed ? (
              followRestrict === "private" ? (
                <Button
                  title="设为公开关注"
                  systemImage="globe"
                  disabled={followLoading}
                  action={() => void followWithVisibility("public")}
                />
              ) : (
                <Button
                  title="设为私密关注"
                  systemImage="lock"
                  disabled={followLoading}
                  action={() => void followWithVisibility("private")}
                />
              )
            ) : (
              <Button
                title="私密关注"
                systemImage="lock"
                disabled={followLoading}
                action={() => void followWithVisibility("private")}
              />
            )}
          </Group>
        ),
      }
    } else if (quickActionType === "download") {
      iconName = downloadingEpub ? "square.and.arrow.down.fill" : "square.and.arrow.down"
      iconColor = downloadingEpub ? "secondaryLabel" : "label"
      disabled = downloadingEpub
      action = () => {
        void handleDownloadNovelEpub()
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
          shadow={{ color: "#0000002E", radius: 8, y: 2 }}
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

  function renderImmersiveButton() {
    if (!current || !immersiveReaderEnabled) return null

    return (
      <Button
        buttonStyle="plain"
        disabled={!text}
        action={() => setShowImmersiveReader(true)}
      >
        <ZStack
          alignment="center"
          frame={{ width: 46, height: 46 }}
          glassEffect={appInteractiveGlass("circle")}
          contentShape="circle"
          shadow={{ color: "#0000002E", radius: 8, y: 2 }}
        >
          <Image
            systemName="arrow.up.left.and.arrow.down.right"
            font="headline"
            fontWeight="semibold"
            foregroundStyle={text ? "label" : "secondaryLabel"}
          />
        </ZStack>
      </Button>
    )
  }

  function renderFloatingActionLayer() {
    if (!current) return null

    const immersivePos = quickActionPos === "leading" ? "trailing" : "leading"
    const quickBtn = renderQuickButton()
    const immersiveBtn = renderImmersiveButton()

    const isPagerShown = totalPages > 1 && pagerVisible
    const bottomPadding = (isPagerShown ? 56 : 20) + bottomOverlayInset

    return (
      <HStack
        alignment="center"
        frame={{ maxWidth: "infinity" }}
        padding={{ bottom: bottomPadding, horizontal: 30 }}
        animation={{ animation: Animation.smooth({ duration: 0.25 }), value: isPagerShown }}
      >
        {/* 左侧区域 */}
        {immersivePos === "leading" ? immersiveBtn : quickBtn}

        <Spacer />

        {/* 右侧区域 */}
        {immersivePos === "trailing" ? immersiveBtn : quickBtn}
      </HStack>
    )
  }


  return (
    <ZStack
      alignment="bottom"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
    >
      {isVirtualNode(ambientBackground) ? (
        ambientBackground
      ) : (
        <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
      )}
      <ScrollViewReader>
        {(proxy) => {
          proxyRef.current = proxy
          return (
            <ScrollView
              scrollContentBackground="hidden"
              navigationTitle={isDetailPane ? current.title : ""}
              navigationBarTitleDisplayMode="inline"
            onAppear={() => {
              isDisappearedRef.current = false
              const saved = getNovelProgress(novelID)
              if (saved?.page && saved.page !== currentPageRef.current) {
                setCurrentPage(saved.page)
              }
              if (readerSettingsRef.current.layoutDirection === "horizontal") {
                const target = saved?.chunkId
                if (target && target !== "novel-top-anchor" && target !== "novel-header-content") {
                  performScrollRestoration(target)
                }
              }
            }}
            onDisappear={() => {
              isDisappearedRef.current = true
              flushNovelProgress()
            }}
            onScrollTargetVisibilityChange={{
              idType: "string",
              threshold: 0.15,
              onChanged: (rawIds) => {
                if (
                  isUnmountingRef.current ||
                  isDisappearedRef.current ||
                  isLayoutResizingRef.current ||
                  loading ||
                  !readerReady ||
                  isRestoringScrollRef.current ||
                  !hasRestoredScrollRef.current
                ) {
                  return
                }
                // 竖排模式下，正文阅读进度由 WebView 内部直书引擎独立上报
                if (readerSettingsRef.current.layoutDirection === "vertical") {
                  return
                }
                const ids = (rawIds as string[]).filter(Boolean)
                if (!ids || ids.length === 0) return

                // 优先查找正文分块
                const visibleChunkId = ids.find((id) => isNovelChunkId(id))
                const isHeaderVisible =
                  ids.includes("novel-header-content") || ids.includes("novel-top-anchor")

                if (isHeaderVisible && !visibleChunkId) {
                  // 保护性门禁：
                  // 1. 若当前页 > 1，绝不覆写为顶部 undefined；
                  // 2. 若当前已读到正文分块且用户未主动拖拽（非手势交互），绝不抹杀已记录的 chunk。
                  if (currentPageRef.current > 1) {
                    return
                  }
                  if (lastRecordedChunkRef.current && !isUserDraggingRef.current) {
                    return
                  }
                  lastRecordedChunkRef.current = null
                  recordNovelProgress(novelID, currentPageRef.current, undefined)
                  return
                }

                if (visibleChunkId) {
                  // 单调防倒退保护：如果用户已读到后面的正文 chunk（如 chunk-10 以上），
                  // 而新进入的 visibleChunkId 是最开头的分块（如 chunk-0/chunk-1），且用户未发生主动向上拖拽，
                  // 坚决判定为尺寸突变排版重流的瞬态露顶，拒绝写入！
                  const prevChunk = lastRecordedChunkRef.current
                  if (
                    prevChunk &&
                    !isUserDraggingRef.current &&
                    (visibleChunkId === "chunk-0" || visibleChunkId === "chunk-1") &&
                    prevChunk !== "chunk-0" &&
                    prevChunk !== "chunk-1"
                  ) {
                    return
                  }

                  lastRecordedChunkRef.current = visibleChunkId
                  recordNovelProgress(novelID, currentPageRef.current, visibleChunkId)
                }
              },
            }}
            simultaneousGesture={
              DragGesture({ minDistance: 20, coordinateSpace: "global" })
                .onChanged((e) => {
                  isUserDraggingRef.current = true
                  if (e.translation.height < -15) {
                    if (pagerVisible) setPagerVisible(false)
                  } else if (e.translation.height > 15) {
                    if (!pagerVisible) setPagerVisible(true)
                  }
                })
                .onEnded(() => {
                  setTimeout(() => {
                    isUserDraggingRef.current = false
                  }, 200)
                })
            }
            overlay={
              totalPages > 1 && pagerVisible
                ? {
                    alignment: "bottom",
                    content: (
                      <VStack padding={{ horizontal: 20, bottom: 8 + bottomOverlayInset }} frame={{ maxWidth: "infinity" }}>
                        <GlassEffectContainer>
                          <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
                            {/* 左侧区域（固定宽 80，上一页按钮靠左，第一页时隐藏） */}
                            <HStack alignment="center" frame={{ width: 80, alignment: "leading" }}>
                              {currentPage > 1 ? (
                                <Button
                                  buttonStyle="plain"
                                  action={() => handlePageChange(currentPage - 1)}
                                >
                                  <ZStack
                                    alignment="center"
                                    frame={{ width: 36, height: 36 }}
                                    glassEffect={appInteractiveGlass("circle")}
                                    contentShape="circle"
                                    shadow={{ color: "#0000002E", radius: 8, y: 2 }}
                                  >
                                    <Image
                                      systemName="chevron.left"
                                      font="subheadline"
                                      fontWeight="semibold"
                                      foregroundStyle="tintColor"
                                    />
                                  </ZStack>
                                </Button>
                              ) : null}
                            </HStack>

                            <Spacer />

                            {/* 中间区域（独立页码毛玻璃胶囊选择器，始终严格居中） */}
                            <Menu
                              menuStyle="borderlessButton"
                              label={
                                <HStack
                                  spacing={6}
                                  alignment="center"
                                  padding={{ horizontal: 14, vertical: 8 }}
                                  glassEffect={appInteractiveGlass("capsule")}
                                  contentShape="capsule"
                                  shadow={{ color: "#0000002E", radius: 8, y: 2 }}
                                >
                                  <Text font="body" foregroundStyle="label">
                                    {currentPage} / {totalPages}
                                  </Text>
                                  <Image
                                    systemName="chevron.up.chevron.down"
                                    font="caption"
                                    foregroundStyle="secondaryLabel"
                                  />
                                </HStack>
                              }
                            >
                              <Picker
                                title=""
                                value={currentPage}
                                onChanged={(val: number) => handlePageChange(Number(val))}
                              >
                                {Array.from({ length: totalPages }, (_, i) => totalPages - i).map((p) => (
                                  <Text key={p} tag={p}>
                                    {`第 ${p} 页${p === markerPage ? "（书签）" : ""}`}
                                  </Text>
                                ))}
                              </Picker>
                            </Menu>

                            <Spacer />

                            {/* 右侧区域（固定宽 80，书签和下一页按钮靠右，最后一页隐藏下一页按钮） */}
                            <HStack spacing={8} alignment="center" frame={{ width: 80, alignment: "trailing" }}>
                              <Button
                                buttonStyle="plain"
                                disabled={markerBusy}
                                action={() => {
                                  void handleToggleMarker()
                                }}
                              >
                                <ZStack
                                  alignment="center"
                                  frame={{ width: 36, height: 36 }}
                                  glassEffect={appInteractiveGlass("circle")}
                                  contentShape="circle"
                                  shadow={{ color: "#0000002E", radius: 8, y: 2 }}
                                >
                                  <Image
                                    systemName={markerPage === currentPage ? "book.pages.fill" : "book.pages"}
                                    font="subheadline"
                                    fontWeight="semibold"
                                    foregroundStyle={markerPage === currentPage ? "tintColor" : "secondaryLabel"}
                                  />
                                </ZStack>
                              </Button>

                              {currentPage < totalPages ? (
                                <Button
                                  buttonStyle="plain"
                                  action={() => handlePageChange(currentPage + 1)}
                                >
                                  <ZStack
                                    alignment="center"
                                    frame={{ width: 36, height: 36 }}
                                    glassEffect={appInteractiveGlass("circle")}
                                    contentShape="circle"
                                    shadow={{ color: "#0000002E", radius: 8, y: 2 }}
                                  >
                                    <Image
                                      systemName="chevron.right"
                                      font="subheadline"
                                      fontWeight="semibold"
                                      foregroundStyle="tintColor"
                                    />
                                  </ZStack>
                                </Button>
                              ) : null}
                            </HStack>
                          </HStack>
                        </GlassEffectContainer>
                      </VStack>
                    ),
                  }
                : undefined
            }
            toolbar={(() => {
              const hideToolbarBookmark = !isAppleMusic && quickActionEnabled && quickActionType === "bookmark"
              const hideToolbarFollow = !isAppleMusic && quickActionEnabled && quickActionType === "follow"
              const hasFreedSlot = hideToolbarBookmark || hideToolbarFollow

              return {
                topBarTrailing: [
                  ...(isAppleMusic
                    ? [
                        <Button
                          action={() => setShowComments(true)}
                        >
                          <Image systemName="bubble.left" />
                        </Button>,
                      ]
                    : [
                        ...(!hideToolbarBookmark
                          ? [
                              <Button
                                disabled={bookmarkLoading || bookmarkLongPressLocked}
                                action={toggleBookmark}
                                simultaneousGesture={
                                  LongPressGesture({ minDuration: 500 }).onEnded(() => {
                                    setBookmarkLongPressLocked(true)
                                    handleBookmarkLongPress()
                                    setTimeout(() => setBookmarkLongPressLocked(false), 1500)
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
                                action={toggleFollow}
                                contextMenu={{
                                  menuItems: (
                                    <Group>
                                      {followed ? (
                                        followRestrict === "private" ? (
                                          <Button
                                            title="设为公开关注"
                                            systemImage="globe"
                                            disabled={followLoading}
                                            action={() => void followWithVisibility("public")}
                                          />
                                        ) : (
                                          <Button
                                            title="设为私密关注"
                                            systemImage="lock"
                                            disabled={followLoading}
                                            action={() => void followWithVisibility("private")}
                                          />
                                        )
                                      ) : (
                                        <Button
                                          title="私密关注"
                                          systemImage="lock"
                                          disabled={followLoading}
                                          action={() => void followWithVisibility("private")}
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
                          if (current.user?.id) {
                            void requestPixivRoute(`user:${current.user.id}`)
                          }
                        }}
                      />
                    ) : null}
                  {!isAppleMusic ? (
                    <Button
                      title="评论"
                      systemImage="bubble.left"
                      action={() => setShowComments(true)}
                    />
                  ) : null}
                  <Button
                    title="版式"
                    systemImage="a.square"
                    action={() => setShowTypographySheet(true)}
                  />
                  <Menu title="助手" systemImage="sparkles">
                    {Boolean(current?.caption && cleanHtmlCaption(current.caption)) && (
                      <Button
                        title="翻译简介"
                        systemImage="text.quote"
                        action={() => {
                          setAIMode("caption")
                          setShowAISheet(true)
                        }}
                      />
                    )}
                    <Button
                      title="翻译小说"
                      systemImage="character.book.closed"
                      action={() => {
                        setAIMode("translate")
                        setShowAISheet(true)
                      }}
                    />
                    <Button
                      title="总结小说"
                      systemImage="doc.text.magnifyingglass"
                      action={() => {
                        setAIMode("summary")
                        setShowAISheet(true)
                      }}
                    />
                    <Button
                      title="续写小说"
                      systemImage="wand.and.stars"
                      action={() => {
                        setAIMode("continue")
                        setShowAISheet(true)
                      }}
                    />
                  </Menu>
                  <Button
                    title="书签"
                    systemImage={markerPage !== null ? "book.pages.fill" : "book.pages"}
                    disabled={markerBusy}
                    action={handleToggleMarker}
                  />
            {Boolean(resolvedSeriesID) && (
              <Button
                title="系列"
                systemImage="books.vertical"
                action={() => requestPixivRoute(`novelSeries:${resolvedSeriesID}`)}
              />
            )}
            <Button
              title="分享"
              systemImage="square.and.arrow.up"
              action={shareNovel}
            />
            <Button
              title={downloadingEpub ? "下载中…" : "下载"}
              systemImage={downloadingEpub ? "square.and.arrow.down.fill" : "square.and.arrow.down"}
              disabled={downloadingEpub}
              action={handleDownloadNovelEpub}
            />
            <Divider />
            <Menu title="信息" systemImage="info.circle">
              <Button
                title={`作者：${current.user.name}`}
                action={() => Pasteboard.setString(current.user.name)}
              />
              <Button
                title={`UID：${current.user.id}`}
                action={() => Pasteboard.setString(String(current.user.id))}
              />
              <Button
                title={`标题：${current.title}`}
                action={() => Pasteboard.setString(current.title)}
              />
              <Button
                title={`NID：${current.id}`}
                action={() => Pasteboard.setString(String(current.id))}
              />
              {Boolean(resolvedSeriesID) && (
                <Button
                  title={`系列：${resolvedSeriesTitle || "未命名系列"}`}
                  action={() => Pasteboard.setString(resolvedSeriesTitle ?? "")}
                />
              )}
              {Boolean(resolvedSeriesID) && (
                <Button
                  title={`SID：${resolvedSeriesID}`}
                  action={() => Pasteboard.setString(String(resolvedSeriesID))}
                />
              )}
              {Boolean(current.page_count && current.page_count > 1) && (
                <Button
                  title={`页数：${current.page_count}页`}
                  action={() => Pasteboard.setString(`页数：${current.page_count}页`)}
                />
              )}
              {Boolean(current.text_length || text.length) && (
                <Button
                  title={`字数：${current.text_length || text.length}字`}
                  action={() => Pasteboard.setString(`字数：${current.text_length || text.length}字`)}
                />
              )}
            </Menu>
          </Menu>,
          ...(isFullScreenPad && !isAppleMusic && !hasFreedSlot
            ? []
            : [
                <AppNavigationLink value={`user:${current.user.id}`}>
                  <ZStack
                    matchedTransitionSource={
                      current.user?.id && getActiveZoomNamespace()
                        ? { id: `user:${current.user.id}`, namespace: getActiveZoomNamespace()! }
                        : undefined
                    }
                  >
                    <AvatarImage
                      url={current.user.profile_image_urls?.medium ?? null}
                      size={28}
                    />
                  </ZStack>
                </AppNavigationLink>,
              ]),
        ],
      }
    })()}
    >
      <VStack
        alignment="leading"
        spacing={12}
        frame={{ maxWidth: "infinity" }}
        scrollTargetLayout={true}
      >
        <VStack key="novel-header-content" alignment="leading" spacing={12} padding={{ horizontal: 8, top: 12 }}>
          <VStack alignment="leading" spacing={8}>
            {/* 小说标题 */}
            <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">
              {current.title}
            </Text>

            {/* 统计指标 */}
            <HStack spacing={10}>
              <HStack spacing={3}>
                <Image systemName="eye" font="footnote" />
                <Text font="footnote">
                  {formatNumber(current.total_view)}
                </Text>
              </HStack>
              <HStack spacing={3}>
                <Image systemName="heart" font="footnote" />
                <Text font="footnote">
                  {formatNumber(current.total_bookmarks)}
                </Text>
              </HStack>
              <Button
                buttonStyle="plain"
                action={() => {
                  triggerHaptic("selection")
                  setShowComments(true)
                }}
              >
                <HStack spacing={3}>
                  <Image systemName="bubble.left" font="footnote" foregroundStyle={appThemeColor("systemBlue")} />
                  <Text font="footnote">
                    {formatNumber(current.total_comments)}
                  </Text>
                </HStack>
              </Button>
              {Boolean(current.text_length || text.length) && (
                <HStack spacing={3}>
                  <Image systemName="character.cursor.ibeam" font="footnote" />
                  <Text font="footnote">
                    {formatWordCount(current.text_length ?? text.length)}
                  </Text>
                </HStack>
              )}
              <Text font="footnote">
                {formatDate(current.create_date)}
              </Text>
            </HStack>
          </VStack>

          {/* 系列 */}
          {Boolean(resolvedSeriesID) || Boolean(current.series_prev?.id) || Boolean(current.series_next?.id) ? (
            <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
              <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">
                系列
              </Text>
              <VStack
                alignment="leading"
                spacing={10}
                padding={{ top: 12, horizontal: 12, bottom: 12 }}
                glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
                frame={{ maxWidth: "infinity" }}
                contentShape="rect"
              >
                {Boolean(resolvedSeriesID) ? (
                  <AppNavigationLink
                    value={`novelSeries:${resolvedSeriesID}`}
                    frame={{ maxWidth: "infinity" }}
                  >
                    <HStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
                      <Text
                        font="subheadline"
                        fontWeight="semibold"
                        foregroundStyle="tintColor"
                        lineLimit={2}
                      >
                        {resolvedSeriesTitle || "系列详情"}
                      </Text>
                      <Spacer />
                      <Image
                        systemName="chevron.right"
                        font="footnote"
                        fontWeight="semibold"
                        foregroundStyle="secondaryLabel"
                      />
                    </HStack>
                  </AppNavigationLink>
                ) : null}

                {(Boolean(current.series_prev?.id) || Boolean(current.series_next?.id)) &&
                Boolean(resolvedSeriesID) ? (
                  <Divider />
                ) : null}

                {Boolean(current.series_prev?.id) && current.series_prev ? (
                  <AppNavigationLink value={`novel:${current.series_prev.id}`}>
                    <Text font="subheadline" foregroundStyle="tintColor" lineLimit={1}>
                      ← 上一话：{current.series_prev.title || "上一话"}
                    </Text>
                  </AppNavigationLink>
                ) : null}

                {Boolean(current.series_next?.id) && current.series_next ? (
                  <AppNavigationLink value={`novel:${current.series_next.id}`}>
                    <Text font="subheadline" foregroundStyle="tintColor" lineLimit={1}>
                      下一话：{current.series_next.title || "下一话"} →
                    </Text>
                  </AppNavigationLink>
                ) : null}
              </VStack>
            </VStack>
          ) : null}

          {/* 简介 */}
          <ExpandableIntroduction
            title="简介"
            caption={current.caption}
            routeDestination={renderDestination}
          />

          {/* 标签 */}
          {current.tags.length > 0 ? (
            <VStack alignment="leading" spacing={6}>
              <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">
                标签
              </Text>
              <FlowLayout spacing={4}>
                {current.tags.map((tag) => (
                  <TagChip
                    key={tag.name}
                    name={tag.name}
                    tagName={tag.name}
                    translatedName={tag.translated_name ?? undefined}
                    value={`novelTag:${encodeURIComponent(tag.name)}`}
                    compact
                  />
                ))}
              </FlowLayout>
            </VStack>
          ) : null}
        </VStack>

        {/* 正文 */}
        {text ? (
          <NovelReaderView
            novelId={current.id}
            text={text}
            title={current.title}
            markerPage={markerPage}
            currentPage={currentPage}
            textEmbeddedImages={textEmbeddedImages}
            ambientEnabled={ambientEnabled}
            ambientPalette={ambientPalette}
            ambientAlgorithm={ambientAlgorithm}
            onJumpToPage={handlePageChange}
            onReady={handleReaderReady}
            onProgressChange={(page, chunkId) => {
              if (page && page !== currentPageRef.current) {
                setCurrentPage(page)
              }
              if (chunkId) {
                lastRecordedChunkRef.current = chunkId
              }
            }}
          />
        ) : (
          <VStack key="novel-text-empty" padding={{ horizontal: 8 }}>
            <Text font="footnote" foregroundStyle="secondaryLabel">
              {textError ?? "（正文为空）"}
            </Text>
          </VStack>
        )}

        {/* 话数翻页器 */}
        <VStack key="novel-series-pager">
          <SeriesEpisodePager
            workID={current.id}
            seriesID={resolvedSeriesID}
            seriesTitle={resolvedSeriesTitle}
            kind="novel"
            seriesPrev={current.series_prev}
            seriesNext={current.series_next}
            episodeNumber={resolvedEpisodeNumber}
          />
        </VStack>

        {/* 作者名片与作品橱窗 */}
        <NovelAuthorCard
          user={current.user}
          onFollowSuccess={() => {
            if (loadSettings().showRelatedUsersOnFollow) {
              setShowRelatedUsers(true)
            }
          }}
        />

        {/* 相关作品 */}
        <VStack key={`novel-related-${current.id}`}>
          <RelatedNovelsSection
            key={`related-novels-${current.id}`}
            novelID={current.id}
            ready={!loading && readerReady}
          />
        </VStack>
      </VStack>

      <VStack
        sheet={{
          content: (
            <NovelTypographySheet onClose={() => setShowTypographySheet(false)} />
          ),
          isPresented: showTypographySheet,
          onChanged: setShowTypographySheet,
        }}
      />
      <VStack
        sheet={{
          content: (
            <CommentsSheet
              novelID={current.id}
              totalComments={current.total_comments}
              onClose={() => setShowComments(false)}
              onCommentAdded={() => {
                setNovel((prev) =>
                  prev ? { ...prev, total_comments: (prev.total_comments ?? 0) + 1 } : prev
                )
              }}
            />
          ),
          isPresented: showComments,
          onChanged: setShowComments,
        }}
      />
      <VStack
        sheet={{
          content: (
            <NovelAISheet
              novel={current}
              fullText={text}
              currentPage={currentPage}
              totalPages={totalPages}
              mode={aiMode}
              isPresented={showAISheet}
              onChanged={setShowAISheet}
            />
          ),
          isPresented: showAISheet,
          onChanged: setShowAISheet,
        }}
      />
      <VStack
        sheet={{
          content: (
            <BookmarkDetailSheet
              item={current}
              bookmarked={bookmarked}
              loadDetail={(token) => novelBookmarkDetail(current.id, token)}
              loadTags={(restrict, token) =>
                novelBookmarkTags(restrict, token)
              }
              save={(restrict, tags, token) =>
                addNovelBookmark(current.id, restrict, token, tags)
              }
              onSaved={() => {
                setBookmarked(true)
                updateNovelHistoryBookmark(current.id, true)
              }}
              onClose={() => setShowBookmarkDetail(false)}
            />
          ),
          isPresented: showBookmarkDetail,
          onChanged: setShowBookmarkDetail,
        }}
      />
      <VStack
        sheet={{
          content: (
            <RelatedUsersSheet
              seedUserID={current.user.id}
              seedUserName={current.user.name}
              onClose={() => setShowRelatedUsers(false)}
            />
          ),
          isPresented: showRelatedUsers,
          onChanged: setShowRelatedUsers,
        }}
      />
      <VStack
        fullScreenCover={{
          content: (
            <NovelImmersiveReaderView
              novelId={current.id}
              title={current.title}
              coverUrl={coverUrl}
              text={text ?? ""}
              textEmbeddedImages={textEmbeddedImages}
              markerPage={markerPage}
              currentPage={currentPage}
              initialChunkId={lastRecordedChunkRef.current ?? undefined}
              seriesID={resolvedSeriesID}
              seriesTitle={resolvedSeriesTitle}
              seriesPrev={current.series_prev}
              seriesNext={current.series_next}
              episodeNumber={resolvedEpisodeNumber}
              onClose={(lastChunkId, page, finalNovelId) => {
                setShowImmersiveReader(false)
                if (finalNovelId && finalNovelId !== current.id) {
                  requestPixivRoute(`novel:${finalNovelId}`)
                  return
                }
                if (page && page !== currentPageRef.current) {
                  setCurrentPage(page)
                }
                if (lastChunkId) {
                  lastRecordedChunkRef.current = lastChunkId
                  performScrollRestoration(lastChunkId, true)
                }
              }}
              onToggleMarker={handleToggleMarker}
              onJumpToPage={handlePageChange}
              onNavigateNovel={(nextId) => {
                setShowImmersiveReader(false)
                requestPixivRoute(`novel:${nextId}`)
              }}
              onNavigateSeries={(seriesId) => {
                setShowImmersiveReader(false)
                requestPixivRoute(`novelSeries:${seriesId}`)
              }}
            />
          ),
          isPresented: immersiveReaderEnabled && showImmersiveReader && Boolean(text),
          onChanged: setShowImmersiveReader,
        }}
      />
    </ScrollView>
          )
        }}
      </ScrollViewReader>
      {renderFloatingActionLayer()}
    </ZStack>
  )
}

function NovelAuthorCard(props: {
  user: PixivUser
  onFollowSuccess?: (restrict: "public" | "private") => void
}) {
  const { user, onFollowSuccess } = props
  const [novels, setNovels] = useState<PixivNovel[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let ok = true
    setLoading(true)
    void session.call((t: string) => userNovels(user.id, t)).then((r) => {
      if (!ok) return
      const list = r.items ?? []
      setNovels(list)
      setLoading(false)
      if (list.length) prefetch(list.slice(0, 3).map(novelThumbUrlOf))
    }).catch(() => {
      if (ok) setLoading(false)
    })
    return () => { ok = false }
  }, [user.id])

  const preview: PixivUserPreview = { user, illusts: [], novels, is_muted: false }

  return (
    <VStack alignment="leading" spacing={6} padding={{ horizontal: 8 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">创作者</Text>
      <ConnectionRow preview={preview} loading={loading} onFollowSuccess={onFollowSuccess} />
    </VStack>
  )
}

function RelatedNovelsSection(props: {
  novelID: number
  ready?: boolean
}) {
  const { novelID, ready = true } = props

  // 1. 网络层：主正文就绪后后台请求相关作品，避免与正文抢占网络带宽和调度队列
  const paged = usePagedList<PixivNovel>({
    first: (token) => relatedNovels(novelID, token),
    more: (nextURL, token) => nextNovels(nextURL, token),
    filter: (items) => filterRelatedNovels(items, novelID),
    deps: [novelID],
    enabled: ready,
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(novelThumbUrlOf)).cancel,
  })
  const pagedRef = useLatest(paged)

  // 2. UI交互层：正文末尾触底后播放加载动画，人为提供缓冲防止手势滚过
  const [revealed, setRevealed] = useState(false)
  const [animating, setAnimating] = useState(false)
  const animatingTaskRef = useRef<number>(0)

  useEffect(() => {
    return onSettingsChanged(() => {
      pagedRef.current.reapplyFilter()
    })
  }, [])

  const handleBottomAppear = useCallback(() => {
    if (revealed || animating) return
    const taskId = ++animatingTaskRef.current
    setAnimating(true)
    void waitForNovelLoadingFeedback().then(() => {
      if (animatingTaskRef.current === taskId) {
        setAnimating(false)
        setRevealed(true)
      }
    })
  }, [revealed, animating])

  if (!ready) {
    return null
  }

  // 尚未触底：正文末尾放置 LazyVStack 触底哨兵，不提前渲染卡片列表，防止用户惯性滚过
  if (!revealed && !animating) {
    return (
      <LazyVStack alignment="leading" spacing={0} frame={{ maxWidth: "infinity" }}>
        <VStack
          key={`novel-related-trigger:${novelID}`}
          spacing={0}
          frame={{ height: 44, maxWidth: "infinity" }}
          onAppear={handleBottomAppear}
        />
      </LazyVStack>
    )
  }

  // 触底动画播放中（展示设置中的 novelLoadingDuration，默认 2000ms）或数据仍在后台加载中
  const showLoading = animating || paged.initialLoading

  return (
    <RelatedSection
      initialLoading={showLoading}
      error={paged.error}
      items={paged.items}
      onRetry={() => {
        handleBottomAppear()
        paged.refresh()
      }}
      renderContent={(items) => (
        <LazyVStack alignment="leading" spacing={8} padding={{ horizontal: 8 }}>
          {items.map((novel, index) => (
            <NovelCard key={novel.id} novel={novel} priority={index} />
          ))}
          <LoadMoreTrigger
            anchor={items[items.length - 1].id}
            onLoadMore={paged.loadMore}
            hasMore={paged.hasMore}
            isLoading={paged.loadingMore}
            loadMoreError={paged.loadMoreError}
            onRetry={paged.retryLoadMore}
            bottomInset={0}
          />
        </LazyVStack>
      )}
    />
  )
}

function filterRelatedNovels(
  items: PixivNovel[],
  currentNovelID?: number
): PixivNovel[] {
  const settings = loadSettings()
  return items.filter(
    (item) =>
      item.id !== currentNovelID &&
      isNovelContentVisible(item, settings)
  )
}
