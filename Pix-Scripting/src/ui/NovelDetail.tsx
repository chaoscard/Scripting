import {
  Button,
  Device,
  Divider,
  GeometryReader,
  Group,
  HStack,
  Image,
  LongPressGesture,
  Menu,
  ProgressView,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  AppEvents,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Color,
  type ScenePhase,
  type VirtualNode,
} from "scripting"
import { appInteractiveGlass } from "./components/glass"
import { shadowFloat } from "./components/shadow"
import {
  addNovelBookmark,
  addNovelMarker,
  deleteNovelMarker,
  followDetail,
  followUser,
  novelBookmarkDetail,
  novelBookmarkTags,
  novelDetail,
  novelViewerData,
  removeNovelBookmark,
  unfollowUser,
} from "../api/pixiv"
import { session } from "../api/session"
import { triggerHaptic } from "../platform/haptics"
import { exportNovelToEpub } from "../downloader"
import {
  useAsyncGuard,
  useLatest,
  useNovelBookmark,
  useNovelMarker,
  useLayoutMetrics,
  useOpenBookmarkDetailListener,
  useOpenRelatedUsersListener,
} from "./Hooks"
import { useNovelExperimentalAmbientPalette } from "./ambient"
import { useFloatingCapsuleHeight } from "./bottomAccessory"
import {
  recordNovelHistory,
  updateNovelHistoryBookmark,
} from "../store/history"
import {
  flushNovelProgress,
  getNovelProgress,
} from "../store/novelProgress"
import { getSeriesByWorkID, recordWorkSeriesAssociation } from "../store/seriesCache"
import {
  getEffectiveFollowState,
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
import type { PixivNovel, PixivNovelDetail, TextEmbeddedImage } from "../types"
import {
  loadSettings,
  onSettingsChanged,
} from "../store/settings"
import {
  getNovelContentBlockReason,
} from "../store/contentFilter"
import {
  AvatarImage,
  BookmarkDetailSheet,
  ErrorView,
  LoadingView,
  RelatedUsersSheet,
} from "./components"
import { formatPixivRubyText, parseNovelToChunks } from "./NovelReader"
import type { NovelChapterEntry } from "./NovelReader"
import { NovelReaderEngine } from "./NovelReaderEngine"
import { NovelInfoSheet } from "./NovelInfoSheet"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import { CommentsSheet } from "./comments"
import {
  detectLikelySourceLanguage,
  isSystemTranslationAvailable,
  stripPixivNovelMarkup,
  translateTextsLocally,
  type NovelChunkTranslationMap,
  type NovelTranslationMode,
} from "../translation/localTranslator"
import { NovelTypographySheet } from "./NovelTypographySheet"
import {
  isPaperThemeDisablingAmbient,
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  resolvePaperBackdropHex,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import {
  getActiveTabKind,
  onActiveTabChanged,
  requestPixivRoute,
  type PixivTabKind,
} from "../store/routeNavigation"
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
  // 缓存直出（与插画详情页同构）：有缓存时首帧就是完整主分支，顶栏与内容立刻在，
  // 不再先走「加载页」再切回来。
  const [novel, setNovel] = useState<PixivNovelDetail | null>(
    () => (cachedNovel as PixivNovelDetail | undefined) ?? null
  )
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
  const [translationMode, setTranslationMode] = useState<NovelTranslationMode>("original")
  const [translatedChunks, setTranslatedChunks] = useState<NovelChunkTranslationMap>({})
  const translatedChunksRef = useRef<NovelChunkTranslationMap>({})
  translatedChunksRef.current = translatedChunks
  const [translatingNovel, setTranslatingNovel] = useState(false)
  const [translationCompleted, setTranslationCompleted] = useState(false)
  const translateSeqRef = useRef(0)
  const translateAliveRef = useRef(true)

  useEffect(() => {
    translateAliveRef.current = true
    return () => {
      translateAliveRef.current = false
      translateSeqRef.current++
    }
  }, [])

  useEffect(() => {
    translateSeqRef.current++
    setTranslationMode("original")
    setTranslatedChunks({})
    setTranslatingNovel(false)
    setTranslationCompleted(false)
    setReaderHubExpanded(false)
  }, [novelID])

  const stopNovelTranslation = useCallback(() => {
    translateSeqRef.current++
    setTranslatingNovel(false)
  }, [])

  const startNovelTranslation = useCallback(async (targetMode: NovelTranslationMode = "translated") => {
    if (!text) return
    if (!isSystemTranslationAvailable()) {
      void Dialog.alert({
        title: "系统翻译不可用",
        message: "本地离线翻译需要 iOS 18 或更高版本；您仍可长按选中正文调用系统翻译。",
      })
      return
    }
    if (translatingNovel) {
      stopNovelTranslation()
      return
    }

    const runSeq = ++translateSeqRef.current
    const isCancelled = () => !translateAliveRef.current || translateSeqRef.current !== runSeq

    setTranslationMode(targetMode)
    setTranslatingNovel(true)
    triggerHaptic("light")

    try {
      const parsedChunks = parseNovelToChunks(text, textEmbeddedImages)
      const existing = translatedChunksRef.current
      type Unit =
        | { chunkId: string; kind: "chapter"; text: string }
        | { chunkId: string; kind: "text"; paraIndex: number; paraCount: number; text: string }

      const units: Unit[] = []
      for (const chunk of parsedChunks) {
        if (existing[chunk.id]) continue
        if (chunk.type === "chapter" && chunk.title) {
          const cleanTitle = stripPixivNovelMarkup(chunk.title)
          if (cleanTitle) {
            units.push({ chunkId: chunk.id, kind: "chapter", text: cleanTitle })
          }
        } else if (chunk.type === "text" && chunk.text) {
          const nonEmptyParas = chunk.text
            .split("\n")
            .filter((p) => p.replace(/[\s\u3000\uFEFF\u200B]/g, "").length > 0)
          for (let pIdx = 0; pIdx < nonEmptyParas.length; pIdx++) {
            const cleaned = stripPixivNovelMarkup(nonEmptyParas[pIdx])
            units.push({
              chunkId: chunk.id,
              kind: "text",
              paraIndex: pIdx,
              paraCount: nonEmptyParas.length,
              text: cleaned || nonEmptyParas[pIdx],
            })
          }
        }
      }

      if (units.length === 0) {
        setTranslationCompleted(true)
        return
      }

      const working: NovelChunkTranslationMap = { ...existing }
      const batchSize = 45
      const sharedSource = detectLikelySourceLanguage(
        units.slice(0, 60).map((u) => u.text).join("\n").slice(0, 6000)
      )
      for (let start = 0; start < units.length; start += batchSize) {
        if (isCancelled()) return
        if (start > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(() => resolve(), 150)
          })
          if (isCancelled()) return
        }
        const slice = units.slice(start, start + batchSize)
        const translatedSlice = await translateTextsLocally(
          slice.map((u) => u.text),
          { source: sharedSource, batchSize, isCancelled }
        )
        if (isCancelled()) return

        for (let i = 0; i < slice.length; i++) {
          const u = slice[i]
          const tr = translatedSlice[i] || u.text
          if (u.kind === "chapter") {
            working[u.chunkId] = { kind: "chapter", title: tr }
          } else {
            const prevEntry = working[u.chunkId]
            const arr =
              prevEntry && prevEntry.kind === "text"
                ? [...prevEntry.paragraphs]
                : new Array<string>(u.paraCount).fill("")
            arr[u.paraIndex] = tr
            working[u.chunkId] = { kind: "text", paragraphs: arr }
          }
        }
        setTranslatedChunks({ ...working })
      }

      if (!isCancelled()) {
        setTranslationCompleted(true)
        triggerHaptic("success")
      }
    } catch (e: any) {
      if (!isCancelled()) {
        void Dialog.alert({
          title: "翻译未完成",
          message: e?.message || "本地翻译出现异常，请稍后重试。",
        })
      }
    } finally {
      if (!isCancelled()) {
        setTranslatingNovel(false)
      }
    }
  }, [text, textEmbeddedImages, translatingNovel, stopNovelTranslation])

  const hasTranslatedNovel = Object.keys(translatedChunks).length > 0
  const [showTypographySheet, setShowTypographySheet] = useState(false)
  const [readerSettings, setReaderSettings] = useState<NovelReaderSettings>(() =>
    loadNovelReaderSettings()
  )
  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => {
      setReaderSettings(updated)
    })
  }, [])
  const paperDisablesAmbient = isPaperThemeDisablingAmbient(readerSettings)
  const paperBackdropHex = resolvePaperBackdropHex(readerSettings)
  const [markerPage, setMarkerPage] = useNovelMarker(novelID, null)
  const [currentPage, setCurrentPage] = useState<number>(
    () => getNovelProgress(novelID)?.page ?? getCachedNovelMarker(novelID) ?? 1
  )
  const [totalPages, setTotalPages] = useState(1)
  const [chapters, setChapters] = useState<NovelChapterEntry[]>([])
  // 目录条目：有 [chapter:] 就按章节（包含不含 [newpage] 的单页分章小说）；
  // 只有 [newpage] 的多页小说退化为按页（标题直接用「第 N 页」）。
  // 必须放在任何提前 return（loading / error）之前，否则 hook 顺序会变。
  const tocItems = useMemo(() => {
    if (chapters.length > 0) {
      return chapters.map((chapter, index) => ({
        id: chapter.id,
        label: `${index + 1}. ${formatPixivRubyText(chapter.title)}`,
      }))
    }
    if (totalPages <= 1) return []
    return Array.from({ length: totalPages }, (_, index) => ({
      id: `page-${index + 1}`,
      label: `第 ${index + 1} 页`,
    }))
  }, [chapters, totalPages])
  // Scripting 的 Menu 会把子项按「最后一项在最上面」渲染（实测：第 12 页在顶部、第 1 页在底部），
  // 所以这里翻转一次，菜单里才是从小到大的顺序。
  const tocMenuItems = useMemo(() => [...tocItems].reverse(), [tocItems])
  // 浮动控件（快捷球 + 阅读工具展开球）显隐：滚动时淡出，轻点正文切换
  const [chromeVisible, setChromeVisible] = useState(true)
  const [readerHubExpanded, setReaderHubExpanded] = useState(false)
  const [showInfoCard, setShowInfoCard] = useState(false)
  // 竖排正文的跳转指令：竖排跑在 WebView 里，SwiftUI 滚不到，只能下发给它
  const [jumpTarget, setJumpTarget] = useState<{ id: string; nonce: number } | null>(null)
  // 可见性恢复信号：通知正文引擎按锚点回位一次（不写进度）。
  // 页面被隐藏（切 tab / 转场）期间滚动位置可能被浏览器 clamp 到文末，
  // 而宽度没变不会触发 resize，需要显式通知一次。
  const [resumeNonce, setResumeNonce] = useState(0)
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
  const [pageLayout, setPageLayout] = useState(() => loadSettings().pageLayout)
  // 作品流底垫高度（设置项「作品流底垫高度」）：横排文末在避让区之上再留它的一半。
  // 与搜索结果页 / 足迹看板 / RefreshableScrollView 同口径（feedBottomInset / 2），
  // 按单流计（不按列数缩放）；随设置实时生效，写法对齐 quickAction 那组 state。
  const [feedBottomInset, setFeedBottomInset] = useState(
    () => loadSettings().feedBottomInset
  )
  const isAppleMusic = pageLayout === "appleMusic"


  // 分栏外壳的右栏：小说标题交给导航栏（左栏 / iPhone 保持空标题，维持原样）
  const layout = useLayoutMetrics()
  const { isDetailPane, isSplitViewActive } = useDualRoute()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layout.width >= Device.screen.width - 20
  // 大屏版心仅在 iPad 非分栏（全屏）模式生效，分栏模式右栏本身占不满全屏
  const allowContentWidth = Device.isiPad && !isSplitViewActive

  // 底部自绘覆盖层（苹果音乐浮动胶囊）的**实测**高度；未出现为 0。
  // 避让值跟随胶囊内容自适应，不写死常量。
  const capsuleHeight = useFloatingCapsuleHeight()
  const bottomOverlayInset = isAppleMusic ? capsuleHeight : 0

  // 横排正文的底部保留区**只增不减**（见 GeometryReader 内的取 max）。
  // 顶栏、底栏都是浮在正文之上的覆盖层，正文不该被它们的显隐牵着走：
  // 配件栏收起会让安全区底边 / 胶囊高度变小，正文若跟着回缩，文档高度就变短，
  // 浏览器会把 scrollTop 裁到边界，阅读位置当场跳走。取历史最大值后这条路径不存在。
  const bottomReserveRef = useRef(0)
  // 顶栏/底栏安全区在切底栏 Tab 或转场瞬间可能瞬态跌回 0，保留最近一次有效正值，
  // 防止 paddingTop / verticalBottomPadding 被刷成 0px 再恢复引起正文闪跳。
  const lastValidTopInsetRef = useRef(0)
  const lastValidBottomInsetRef = useRef(0)
  // 记录当前详情页所属的底栏 Tab：仅在切回本 Tab 时恢复锚点，离开到其他 Tab 不触发无谓重渲染。
  const ownerTabRef = useRef<PixivTabKind>(getActiveTabKind())
  const lastResumeAtRef = useRef(0)
  const triggerResume = useCallback(() => {
    const now = Date.now()
    if (now - lastResumeAtRef.current < 150) return
    lastResumeAtRef.current = now
    setResumeNonce(now)
  }, [])

  const guard = useAsyncGuard()
  const novelRef = useLatest(novel)
  const errorRef = useLatest(error)
  const currentPageRef = useLatest(currentPage)
  // 是否已经出现过一次：用来区分「首次进入」与「从其他页面返回」
  const readerAppearedRef = useRef(false)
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
  // 正文引擎首帧落位用的分块 id：初始化读一次存档，之后由引擎的进度回调维护。
  const lastRecordedChunkRef = useRef<string | null>(
    getNovelProgress(novelID)?.chunkId ?? null
  )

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
  // ambientPalette / ambientAlgorithm / ambientEnabled 仍要给 WebView 正文生成环境光 CSS，
  // 信息面板则改为自己走足迹看板那套 hook（不再从这里透传）。
  const {
    ambientBackground,
    ambientPalette,
    ambientAlgorithm,
    ambientEnabled,
  } = useNovelExperimentalAmbientPalette(coverUrl)


  async function load() {
    const g = guard()
    setLoading(true)
    setReaderReady(false)
    setError(null)
    setTextError(null)

    let blocked = false

    // 1. 元数据通道（对齐图片详情页 useIllustDetailState）：
    //    独立先行拉取 novelDetail，一回来立即就位导航栏（收藏 / 关注 / 更多 / 头像），不被正文下载阻塞。
    const detailTask = session
      .call((token) => novelDetail(novelID, token))
      .then((detail) => {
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
          blocked = true
          setNovel(null)
          setText("")
          setTextEmbeddedImages(undefined)
          setError(
            blockReason === "blocklist"
              ? BLOCKED_BY_BLOCKLIST_MESSAGE
              : BLOCKED_BY_RESTRICTION_MESSAGE
          )
          setLoading(false)
          setReaderReady(true)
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
        if (detail.user?.id && (effectiveFollow.followed || detail.user.is_followed == null)) {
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
        session
          .call((token) => novelBookmarkDetail(novelID, token))
          .then((d) => {
            if (g.isCurrent()) setBookmarked(d.is_bookmarked)
          })
          .catch(() => {})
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
          if (savedProgress.chunkId) {
            lastRecordedChunkRef.current = savedProgress.chunkId
          }
        } else if (targetMarker && targetMarker > 1) {
          setCurrentPage(targetMarker)
        }
        if (recordedIDRef.current !== detail.id) {
          recordedIDRef.current = detail.id
          recordNovelHistory(historyNovelFromDetail(detail))
        }
      })
      .catch((err: any) => {
        if (g.isCurrent() && !novelRef.current) {
          setError(err?.message ?? "加载失败")
        }
      })

    // 2. 正文通道：与元数据并行拉取，就绪后直接交给正文引擎
    const viewerTask = session
      .call((token) => novelViewerData(novelID, token))
      .then((viewer) => {
        if (!g.isCurrent() || blocked) return
        const resolvedEmbeddedImages =
          viewer.textEmbeddedImages ??
          (novelRef.current as any)?.textEmbeddedImages ??
          (novelRef.current as any)?.text_embedded_images ??
          undefined
        setText(viewer.text)
        setTextEmbeddedImages(resolvedEmbeddedImages)
        setTextError(null)
        if (!viewer.text) {
          setReaderReady(true)
        }
      })
      .catch((err: any) => {
        if (!g.isCurrent() || blocked) return
        setTextError(err?.message ?? "正文加载失败")
        setReaderReady(true)
      })
      .finally(() => {
        if (g.isCurrent()) setLoading(false)
      })

    await Promise.all([detailTask, viewerTask])
  }

  useEffect(() => {
    const saved = getNovelProgress(novelID)
    const cachedMarker = getCachedNovelMarker(novelID)
    setCurrentPage(saved?.page ?? cachedMarker ?? 1)
    lastRecordedChunkRef.current = saved?.chunkId ?? null
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novelID])

  useEffect(() => {
    return () => {
      flushNovelProgress()
    }
  }, [])

  // 切回本 Tab / 应用回到前台：通知正文按锚点回位。
  // onAppear 在 Tab 容器内不可靠，所以用 tab 订阅 + scenePhase 双路；
  // 仅在切回本详情页所属 Tab 时触发，避免切去其他 Tab 时触发重渲染与离屏落位。
  useEffect(() => {
    const unsubTab = onActiveTabChanged((nextTab) => {
      if (nextTab === ownerTabRef.current) {
        triggerResume()
      }
    })
    const onPhase = (phase: ScenePhase) => {
      if (phase === "active" && getActiveTabKind() === ownerTabRef.current) {
        triggerResume()
      }
    }
    AppEvents.scenePhase.addListener(onPhase)
    return () => {
      unsubTab()
      AppEvents.scenePhase.removeListener(onPhase)
    }
  }, [triggerResume])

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
      setPageLayout(settings.pageLayout)
      setFeedBottomInset(settings.feedBottomInset)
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

  // 目录跳转：整篇渲染后章节节点一定存在，直接滚到对应节点
  const handleTOCJump = useCallback((chunkId: string) => {
    triggerHaptic("light")
    // 章节节点与页码节点都在 WebView 内部，统一交给引擎 scrollIntoView
    setJumpTarget({ id: chunkId, nonce: Date.now() })
  }, [])

  const handleReaderReady = useCallback((parsedTotalPages: number, parsedChapters: NovelChapterEntry[]) => {
    setTotalPages(parsedTotalPages)
    setChapters(parsedChapters)
    setReaderReady(true)
    setCurrentPage((prev) => {
      if (prev > parsedTotalPages) return parsedTotalPages
      return prev
    })
    // 首帧落位由引擎的 initialChunkId 直接写进 HTML，无需二次滚动
  }, [])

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

  // 缓存直出：有缓存时 novel 从首帧就不为空，直接走主分支（顶栏 / 内容都在）；
  // 只有完全没有数据时才落到这个占位页，与插画详情页同一口径。
  if (!novel) {
    return (
      <ZStack
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      >
        {paperDisablesAmbient ? (
          <Rectangle fill={(paperBackdropHex ?? "systemBackground") as Color} ignoresSafeArea={true} />
        ) : isVirtualNode(ambientBackground) ? (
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
          {error ? (
            <ErrorView message={error} onRetry={load} />
          ) : (
            <LoadingView />
          )}
        </ScrollView>
      </ZStack>
    )
  }

  const current = novel


  if (resolvedSeriesID) {
    recordWorkSeriesAssociation(current.id, "novel", resolvedSeriesID, resolvedSeriesTitle, resolvedEpisodeNumber)
  }

  // 「信息」组的数据源：行内显示 label：text，单行复制取 copy；
  // 末尾的「复制全部信息」复用同一份数据，避免两处文案各自漂移。
  // 页数与字数的单行复制沿用既有语义（连标签一起复制），与仅复制裸值的其他行不同。
  const infoEntries: { label: string; text: string; copy: string }[] = [
    { label: "作者", text: current.user.name, copy: current.user.name },
    { label: "UID", text: String(current.user.id), copy: String(current.user.id) },
    { label: "标题", text: current.title, copy: current.title },
    { label: "NID", text: String(current.id), copy: String(current.id) },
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
  if (current.page_count && current.page_count > 1) {
    infoEntries.push({
      label: "页数",
      text: `${current.page_count}页`,
      copy: `页数：${current.page_count}页`,
    })
  }
  const textLength = current.text_length || text.length
  if (textLength) {
    infoEntries.push({ label: "字数", text: `${textLength}字`, copy: `字数：${textLength}字` })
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

  // 展开项①：作品信息按钮
  function renderHubInfoButton() {
    return (
      <Button
        buttonStyle="plain"
        action={() => {
          triggerHaptic("light")
          setReaderHubExpanded(false)
          setShowInfoCard(true)
        }}
      >
        <ZStack
          alignment="center"
          frame={{ width: 46, height: 46 }}
          glassEffect={appInteractiveGlass("circle")}
          contentShape="circle"
          shadow={shadowFloat}
        >
          <Image
            systemName="text.book.closed"
            font="headline"
            fontWeight="semibold"
            foregroundStyle="label"
          />
        </ZStack>
      </Button>
    )
  }

  // 展开项②：翻译按钮（未译时直接选「仅译文」或「双语对照」；翻译中/已译支持实时切换或停止）
  function renderHubTranslateButton() {
    const isTranslatedView = translationMode !== "original"
    const labelNode = (
      <ZStack
        alignment="center"
        frame={{ width: 46, height: 46 }}
        glassEffect={appInteractiveGlass("circle")}
        contentShape="circle"
        shadow={shadowFloat}
      >
        {translatingNovel ? (
          <ProgressView progressViewStyle="circular" />
        ) : (
          <Image
            systemName="translate"
            font="headline"
            fontWeight="semibold"
            foregroundStyle={isTranslatedView ? "tintColor" : "label"}
          />
        )}
      </ZStack>
    )

    if (translatingNovel) {
      return (
        <Menu label={labelNode}>
          <Button
            title={translationMode === "translated" ? "仅译文 ✓" : "仅译文"}
            systemImage="doc.plaintext"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("translated")
              setReaderHubExpanded(false)
            }}
          />
          <Button
            title={translationMode === "bilingual" ? "双语对照 ✓" : "双语对照"}
            systemImage="rectangle.split.1x2"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("bilingual")
              setReaderHubExpanded(false)
            }}
          />
          <Button
            title={translationMode === "original" ? "仅原文 ✓" : "仅原文"}
            systemImage="text.alignleft"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("original")
              setReaderHubExpanded(false)
            }}
          />
          <Divider />
          <Button
            title="停止翻译"
            systemImage="stop.circle"
            role="destructive"
            action={() => {
              stopNovelTranslation()
              setReaderHubExpanded(false)
            }}
          />
        </Menu>
      )
    }

    if (hasTranslatedNovel) {
      return (
        <Menu label={labelNode}>
          <Button
            title={translationMode === "translated" ? "仅译文 ✓" : "仅译文"}
            systemImage="doc.plaintext"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("translated")
              setReaderHubExpanded(false)
            }}
          />
          <Button
            title={translationMode === "bilingual" ? "双语对照 ✓" : "双语对照"}
            systemImage="rectangle.split.1x2"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("bilingual")
              setReaderHubExpanded(false)
            }}
          />
          <Button
            title={translationMode === "original" ? "仅原文 ✓" : "仅原文"}
            systemImage="text.alignleft"
            action={() => {
              triggerHaptic("selection")
              setTranslationMode("original")
              setReaderHubExpanded(false)
            }}
          />
          {!translationCompleted ? (
            <Button
              title="继续翻译剩余内容"
              systemImage="translate"
              action={() => {
                setReaderHubExpanded(false)
                void startNovelTranslation(
                  translationMode === "original" ? "translated" : translationMode
                )
              }}
            />
          ) : null}
        </Menu>
      )
    }

    return (
      <Menu label={labelNode}>
        <Button
          title="仅译文"
          systemImage="doc.plaintext"
          action={() => {
            setReaderHubExpanded(false)
            void startNovelTranslation("translated")
          }}
        />
        <Button
          title="双语对照"
          systemImage="rectangle.split.1x2"
          action={() => {
            setReaderHubExpanded(false)
            void startNovelTranslation("bilingual")
          }}
        />
      </Menu>
    )
  }

  // 展开项③：目录按钮（有章节或分页时弹出跳转菜单；单页无章时保持三按钮结构并呈置灰禁用态）
  function renderHubTOCButton() {
    const iconNode = (
      <ZStack
        alignment="center"
        frame={{ width: 46, height: 46 }}
        glassEffect={appInteractiveGlass("circle")}
        contentShape="circle"
        shadow={shadowFloat}
        opacity={tocItems.length > 0 ? 1 : 0.45}
      >
        <Image
          systemName="list.bullet"
          font="headline"
          fontWeight="semibold"
          foregroundStyle={tocItems.length > 0 ? "label" : "tertiaryLabel"}
        />
      </ZStack>
    )

    if (tocItems.length === 0) {
      return (
        <Button buttonStyle="plain" disabled={true} action={() => {}}>
          {iconNode}
        </Button>
      )
    }

    return (
      <Menu label={iconNode}>
        {tocMenuItems.map((item) => (
          <Button
            key={item.id}
            title={item.label}
            action={() => {
              setReaderHubExpanded(false)
              handleTOCJump(item.id)
            }}
          />
        ))}
      </Menu>
    )
  }

  // 阅读工具合并展开球：点击主球沿四分之一圆弧扇形展开「信息 / 翻译 / 目录」三个独立圆钮
  function renderReaderHubButton(hubSlot: "leading" | "trailing") {
    const hasActiveIndicator = translatingNovel || translationMode !== "original"
    const dir = hubSlot === "leading" ? 1 : -1
    const arcRadius = 78
    const arcDiag = Math.round(arcRadius * Math.SQRT1_2) // ≈ 55
    // 容器尺寸恒定包络完整弧线区域，避免展开/收起触发布局尺寸变化导致主球偏移；
    // 无 background/contentShape 时空白区域透传触摸，不影响正文滚动与选字。
    const boxSize = 46 + arcRadius
    const springAnim = Animation.spring({ duration: 0.32, bounce: 0.22 })

    const wrapArcItem = (node: VirtualNode, targetX: number, targetY: number) => (
      <ZStack
        alignment="center"
        frame={{ width: 46, height: 46 }}
        offset={readerHubExpanded ? { x: targetX, y: targetY } : { x: 0, y: 0 }}
        scaleEffect={readerHubExpanded ? 1 : 0.35}
        opacity={readerHubExpanded ? 1 : 0}
        allowsHitTesting={readerHubExpanded}
        animation={{ animation: springAnim, value: readerHubExpanded }}
      >
        {node}
      </ZStack>
    )

    const anchorAlignment = hubSlot === "leading" ? "bottomLeading" : "bottomTrailing"

    return (
      <ZStack
        alignment={anchorAlignment}
        frame={{ width: boxSize, height: boxSize, alignment: anchorAlignment }}
      >
        {/* 三个子按钮沿 90° 弧线均匀分布：正上（信息）、斜 45°（翻译）、内侧水平（目录） */}
        {wrapArcItem(renderHubInfoButton(), 0, -arcRadius)}
        {wrapArcItem(renderHubTranslateButton(), dir * arcDiag, -arcDiag)}
        {wrapArcItem(renderHubTOCButton(), dir * arcRadius, 0)}

        {/* 主按钮置于最顶层，收起时三个子钮收纳至其圆心背后 */}
        <Button
          buttonStyle="plain"
          action={() => {
            triggerHaptic("light")
            setReaderHubExpanded((prev) => !prev)
          }}
        >
          <ZStack
            alignment="center"
            frame={{ width: 46, height: 46 }}
            glassEffect={appInteractiveGlass("circle")}
            contentShape="circle"
            shadow={shadowFloat}
          >
            {!readerHubExpanded && translatingNovel ? (
              <ProgressView progressViewStyle="circular" />
            ) : (
              <Image
                systemName={readerHubExpanded ? "xmark" : "square.grid.2x2"}
                font="headline"
                fontWeight="semibold"
                foregroundStyle={
                  readerHubExpanded
                    ? "label"
                    : hasActiveIndicator
                    ? "tintColor"
                    : "label"
                }
              />
            )}
          </ZStack>
        </Button>
      </ZStack>
    )
  }

  function renderFloatingActionLayer() {
    if (!current) return null

    const quickBtn = renderQuickButton()

    // 沿用旧版目录球槽位规则：无论是否开启苹果音乐样式或显示快捷球，
    // 阅读工具球始终固定在快捷操作按钮配置位置的对侧（左下或右下），保持肌肉记忆稳定。
    const quickSlot: "leading" | "trailing" | null =
      !isAppleMusic && quickActionEnabled ? quickActionPos : null
    const hubSlot: "leading" | "trailing" =
      quickActionPos === "leading" ? "trailing" : "leading"
    const hubBtn = renderReaderHubButton(hubSlot)

    const leadingView =
      quickSlot === "leading" ? quickBtn : hubSlot === "leading" ? hubBtn : null
    const trailingView =
      quickSlot === "trailing" ? quickBtn : hubSlot === "trailing" ? hubBtn : null

    const bottomPadding = 20 + bottomOverlayInset

    return (
      <HStack
        alignment="bottom"
        frame={{ maxWidth: "infinity" }}
        padding={{ bottom: bottomPadding, horizontal: 30 }}
        opacity={chromeVisible ? 1 : 0}
        animation={{ animation: Animation.smooth({ duration: 0.25 }), value: chromeVisible }}
        allowsHitTesting={chromeVisible}
      >
        {leadingView}
        <Spacer />
        {trailingView}
      </HStack>
    )
  }



  return (
    <GeometryReader>
      {(proxy) => {
        // 横排正文底部保留区：安全区底 + 胶囊实测高度 + 作品流底垫的一半，取历史最大值。
        // 正文不再为浮球写避让（照插画详情页：浮球是覆盖层，几何由它自己持有），
        // 文末的呼吸空间由正文自己的 footer 承担；只增不减 ⇒ 文档高度只会变长。
        // 竖排走自己的 verticalBottomPadding，不参与这里。
        if (proxy.safeAreaInsets.top > 0) {
          lastValidTopInsetRef.current = proxy.safeAreaInsets.top
        }
        if (proxy.safeAreaInsets.bottom > 0) {
          lastValidBottomInsetRef.current = proxy.safeAreaInsets.bottom
        }
        const stableTopInset =
          proxy.safeAreaInsets.top > 0
            ? proxy.safeAreaInsets.top
            : lastValidTopInsetRef.current
        const stableBottomInset =
          proxy.safeAreaInsets.bottom > 0
            ? proxy.safeAreaInsets.bottom
            : lastValidBottomInsetRef.current
        const bottomReserve = Math.max(
          bottomReserveRef.current,
          stableBottomInset + bottomOverlayInset + Math.round(feedBottomInset / 2)
        )
        bottomReserveRef.current = bottomReserve
        return (
    <ZStack
      alignment="bottom"
      background={(paperBackdropHex ?? "systemBackground") as Color}
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
    >
      {paperDisablesAmbient ? (
        <Rectangle fill={(paperBackdropHex ?? "systemBackground") as Color} ignoresSafeArea={true} />
      ) : isVirtualNode(ambientBackground) ? (
        ambientBackground
      ) : (
        <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
      )}
      <ZStack
        alignment="top"
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
        navigationTitle={isDetailPane ? current.title : ""}
        navigationBarTitleDisplayMode="inline"
        toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
        toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
            onAppear={() => {
              const saved = getNovelProgress(novelID)
              if (saved?.page && saved.page !== currentPageRef.current) {
                setCurrentPage(saved.page)
              }
              // 从其他页面返回：按锚点再落一次位。转场会改 WebView 布局，
              // 滚动位置可能被浏览器 clamp 到边界，这一次主动回位比等事件更可靠。
              // 走 resume（带块内偏移、不写进度）而不是 jumpTarget（块顶怼视口顶 + 落账）。
              if (readerAppearedRef.current) {
                triggerResume()
              } else {
                readerAppearedRef.current = true
              }
            }}
            onDisappear={() => {
              flushNovelProgress()
            }}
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
                <AppNavigationLink value={`user:${current.user?.id ?? 0}`}>
                  <ZStack
                    matchedTransitionSource={
                      current.user?.id && getActiveZoomNamespace()
                        ? { id: `user:${current.user.id}`, namespace: getActiveZoomNamespace()! }
                        : undefined
                    }
                  >
                    <AvatarImage
                      url={current.user?.profile_image_urls?.medium ?? null}
                      size={28}
                    />
                  </ZStack>
                </AppNavigationLink>,
              ]),
        ],
      }
    })()}
    >
        {/* 正文：纯 WebView 自滚，chunk 定位全部回到 DOM */}
        {text ? (
          <NovelReaderEngine
            novelId={current.id}
            title={current.title}
            text={text}
            textEmbeddedImages={textEmbeddedImages}
            initialChunkId={
              getNovelProgress(novelID)?.chunkId ?? undefined
            }
            initialPage={currentPage}
            seriesID={resolvedSeriesID}
            seriesTitle={resolvedSeriesTitle}
            seriesPrev={current.series_prev}
            seriesNext={current.series_next}
            episodeNumber={resolvedEpisodeNumber}
            ambientEnabled={ambientEnabled && !paperDisablesAmbient}
            ambientPalette={ambientPalette}
            ambientAlgorithm={ambientAlgorithm}
            jumpTarget={jumpTarget}
            resumeNonce={resumeNonce}
            topPadding={stableTopInset}
            bottomPadding={bottomReserve}
            verticalBottomPadding={stableBottomInset + bottomOverlayInset}
            showHeader={false}
            allowContentWidth={allowContentWidth}
            translationMode={translationMode}
            translatedChunks={translatedChunks}
            onToggleChrome={() => {
              setReaderHubExpanded(false)
              setChromeVisible((prev) => !prev)
            }}
            onProgressChange={(page, chunkId) => {
              if (page && page !== currentPageRef.current) {
                setCurrentPage(page)
              }
              if (chunkId) {
                lastRecordedChunkRef.current = chunkId
              } else {
                lastRecordedChunkRef.current = null
              }
            }}
            onReady={handleReaderReady}
            onOpenSeries={(id) => requestPixivRoute(`novelSeries:${id}`)}
          />
        ) : loading ? (
          <LoadingView />
        ) : (
          <VStack key="novel-text-empty" padding={{ horizontal: 8 }}>
            <Text font="footnote" foregroundStyle="secondaryLabel">
              {textError ?? "（正文为空）"}
            </Text>
          </VStack>
        )}

      <VStack
        sheet={{
          content: (
            <NovelTypographySheet
              allowContentWidth={allowContentWidth}
              onClose={() => setShowTypographySheet(false)}
            />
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
        sheet={{
          content: (
            <NovelInfoSheet
              novel={current}
              textLength={textLength}
              seriesID={resolvedSeriesID}
              seriesTitle={resolvedSeriesTitle}
              coverUrl={coverUrl}
              readerReady={readerReady}
              onClose={() => setShowInfoCard(false)}
              onNavigateAway={() => setShowInfoCard(false)}
              onOpenComments={() => {
                // 同时只能挂一个 sheet：先关本面板，稍后再开评论（与评论区自己跳用户主页的时序一致）
                setShowInfoCard(false)
                setTimeout(() => setShowComments(true), 320)
              }}
              onFollowSuccess={() => {
                if (!loadSettings().showRelatedUsersOnFollow) return
                setShowInfoCard(false)
                setTimeout(() => setShowRelatedUsers(true), 320)
              }}
            />
          ),
          isPresented: showInfoCard,
          onChanged: setShowInfoCard,
        }}
      />
      </ZStack>
      {renderFloatingActionLayer()}
    </ZStack>
        )
      }}
    </GeometryReader>
  )
}

