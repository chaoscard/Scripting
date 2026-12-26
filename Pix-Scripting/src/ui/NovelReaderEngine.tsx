import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  WebView,
  ZStack,
} from "scripting"
import { useEffectiveIsDark } from "./Hooks"
import {
  isPaperThemeDisablingAmbient,
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import {
  getNovelChapters,
  groupChunksByPage,
  parseNovelToChunks,
  type NovelChapterEntry,
} from "./NovelReader"
import type { TextEmbeddedImage } from "../types"
import type { IllustAmbientPalette } from "../image/colorExtractor"
import type { AmbientAlgorithm } from "../store/settings"
import { imageUrlOf, loadImage } from "../image/imageLoader"
import { session } from "../api/session"
import { illustrationDetail } from "../api/pixiv"
import { requestPixivRoute } from "../store/routeNavigation"
import { LoadingView, presentExternalURL, routeForDescriptionLink } from "./components"
import { appCustomTintHex } from "./components/glass"
import { recordNovelProgress } from "../store/novelProgress"
import { useSeriesEpisodeNav } from "./SeriesEpisodePager"
import { buildImmersiveHtml } from "./novelHtmlBuilder"
import type {
  NovelChunkTranslationMap,
  NovelTranslationMode,
} from "../translation/localTranslator"
import {
  buildTypographyPayload,
  disposeNovelWebViewController,
  getLocalImageDataUrl,
  resolvePaperBgKey,
  resolveUploadedImageUrl,
  runAfterNovelWebViewRelease,
} from "./novelReaderShared"

/**
 * 纯正文 WebView 引擎：只负责「把小说正文渲染成可自滚的 HTML + 消息桥」。
 *
 * 浮球、顶栏、书签等交互由调用方（小说详情页）组织。
 * 坐标体系：chunk 是 DOM 节点，跳转一律走锚点滚动，没有任何像素反查。
 */

export interface NovelReaderEngineProps {
  novelId: number
  title: string
  text: string
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
  /**
   * 首帧落位：HTML 渲染时就定位到该 chunk / 页码。
   * 只在挂载时读一次（存进 ref），后续变化不会重建文档；
   * 重定位一律走 `__novelJump` / `__novelAlign`。
   */
  initialChunkId?: string | null
  initialPage?: number
  seriesID?: number | null
  seriesTitle?: string | null
  seriesPrev?: { id: number; title?: string } | null
  seriesNext?: { id: number; title?: string } | null
  episodeNumber?: number | null
  ambientEnabled?: boolean
  ambientPalette?: IllustAmbientPalette | null
  ambientAlgorithm?: AmbientAlgorithm
  /** 目录跳转命令：nonce 变化即执行一次 scrollIntoView */
  jumpTarget?: { id: string; nonce: number } | null
  /**
   * 可见性恢复信号：nonce 变化即按锚点回位一次（不写进度）。
   * 页面被隐藏（切 tab / 转场）期间滚动位置可能被浏览器 clamp 到文末，
   * 而宽度没变不会触发 resize，需要显式通知一次。
   */
  resumeNonce?: number
  /** 内容区上内边距（顶栏避让） */
  topPadding?: number
  /** 内容区下内边距（浮球 / 底部配件栏避让） */
  bottomPadding?: number
  /** 竖排专用下内边距（不避让浮球时用它），未传则回退 bottomPadding */
  verticalBottomPadding?: number
  /** 是否在 HTML 内渲染 H1 标题（详情页传 false，标题已在信息卡片里） */
  showHeader?: boolean
  /** 是否允许应用「大屏版心」（仅 iPad 全屏生效，分栏模式不跟随） */
  allowContentWidth?: boolean
  translationMode?: NovelTranslationMode
  translatedChunks?: NovelChunkTranslationMap
  onToggleChrome?: () => void
  onProgressChange?: (page: number, chunkId?: string) => void
  onReady?: (totalPages: number, chapters: NovelChapterEntry[]) => void
  onOpenSeries?: (seriesID: number) => void
}

export function NovelReaderEngine(props: NovelReaderEngineProps) {
  const {
    novelId,
    title,
    text,
    textEmbeddedImages,
    initialChunkId,
    initialPage = 1,
    seriesID,
    seriesTitle,
    seriesPrev,
    seriesNext,
    episodeNumber,
    ambientEnabled = false,
    ambientPalette,
    ambientAlgorithm,
    jumpTarget,
    resumeNonce,
    topPadding,
    bottomPadding,
    verticalBottomPadding,
    showHeader = true,
    allowContentWidth = false,
    translationMode = "original",
    translatedChunks,
    onToggleChrome,
    onProgressChange,
    onReady,
    onOpenSeries,
  } = props

  const [settings, setSettings] = useState<NovelReaderSettings>(() =>
    loadNovelReaderSettings()
  )

  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => setSettings(updated))
  }, [])

  const chunks = useMemo(
    () => (text ? parseNovelToChunks(text, textEmbeddedImages) : []),
    [text, textEmbeddedImages]
  )

  const nav = useSeriesEpisodeNav({
    workID: novelId,
    seriesID,
    seriesTitleFallback: seriesTitle,
    kind: "novel",
    initialPrev: seriesPrev,
    initialNext: seriesNext,
    initialEpisodeNumber: episodeNumber,
  })

  const isDark = useEffectiveIsDark()
  const paperDisablesAmbient = isPaperThemeDisablingAmbient(settings)
  // WebView 已启用透明合成（isOpaque: false + 透明底色），开启环境光时直接透出底层
  // NovelDetail 的原生 SwiftUI 环境光，彻底消除「加载页原生环境光 → 正文静态 CSS 环境光」
  // 切换色差闪烁，且保留动态流光效果。
  const ambientActive = !paperDisablesAmbient && ambientEnabled && Boolean(ambientPalette)
  const ambientBgCss = ambientActive ? "transparent" : ""
  const sentCustomBgKeyRef = useRef<string>("")

  // 回调全部走 ref，避免消息处理器随渲染重建
  const onProgressChangeRef = useRef(onProgressChange)
  onProgressChangeRef.current = onProgressChange
  const onToggleChromeRef = useRef(onToggleChrome)
  onToggleChromeRef.current = onToggleChrome
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onOpenSeriesRef = useRef(onOpenSeries)
  onOpenSeriesRef.current = onOpenSeries

  const currentChunkIdRef = useRef<string | null>(initialChunkId ?? null)
  const currentPageRef = useRef(initialPage)

  const controllerRef = useRef<any>(null)
  if (!controllerRef.current) {
    controllerRef.current = new WebViewController({
      suppressesIncrementalRendering: true,
      settings: {
        isOpaque: false,
        backgroundColor: "rgba(0,0,0,0)",
        underPageBackgroundColor: "rgba(0,0,0,0)",
      },
    })
  }
  const controller = controllerRef.current

  // 首帧就绪门控：仅在首次装载完成并落位到目标阅读进度后揭开 WebView，
  // 避免首帧出现空白 / 白板或先闪现文首再跳到历史进度；就绪后永久保持可见（切 Tab 不回退）。
  const [firstFrameReady, setFirstFrameReady] = useState(false)
  const firstFrameReadyRef = useRef(false)
  const firstFrameFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const markFirstFrameReady = useCallback(() => {
    if (firstFrameFallbackTimerRef.current != null) {
      clearTimeout(firstFrameFallbackTimerRef.current)
      firstFrameFallbackTimerRef.current = null
    }
    if (!firstFrameReadyRef.current) {
      firstFrameReadyRef.current = true
      setFirstFrameReady(true)
    }
  }, [])

  // 图片缓存
  const [imageCache, setImageCache] = useState<
    Record<string, { dataUrl: string; title?: string; author?: string; illustId?: number }>
  >({})
  const imageCacheRef = useRef(imageCache)
  imageCacheRef.current = imageCache

  // 环境光 / 文档代次
  const readerAliveRef = useRef(true)
  const htmlGenerationRef = useRef(0)
  const readyGenerationRef = useRef(0)
  // 本实例是否已经装载过一次：首次要排队等旧实例释放，之后换文档直接换
  const hasLoadedRef = useRef(false)
  const ambientSnapshotRef = useRef({ bgCss: ambientBgCss, enabled: ambientActive })
  ambientSnapshotRef.current = { bgCss: ambientBgCss, enabled: ambientActive }
  const appliedAmbientRef = useRef<{
    generation: number
    bgCss: string
    enabled: boolean | undefined
  } | null>(null)
  const ambientTailRef = useRef<Promise<void>>(Promise.resolve())

  // 卸载要显式 dispose，并登记到释放闸门：整篇长文文档（含布局树与光栅缓存）
  // 不释放的话，「进入 → 返回 → 再进入」会让两份文档同时驻留，
  // 渲染进程被回收后正文就是纯白。新实例的首帧装载会等这次释放结束。
  useEffect(() => {
    readerAliveRef.current = true
    return () => {
      readerAliveRef.current = false
      if (firstFrameFallbackTimerRef.current != null) {
        clearTimeout(firstFrameFallbackTimerRef.current)
        firstFrameFallbackTimerRef.current = null
      }
      disposeNovelWebViewController(controllerRef.current)
    }
  }, [])

  const syncAmbient = useCallback(() => {
    const generation = htmlGenerationRef.current
    ambientTailRef.current = ambientTailRef.current
      .then(async () => {
        if (
          !readerAliveRef.current ||
          !generation ||
          generation !== htmlGenerationRef.current ||
          generation !== readyGenerationRef.current
        ) {
          return
        }
        const ctrl = controllerRef.current
        if (!ctrl) return
        const snapshot = ambientSnapshotRef.current
        const applied = appliedAmbientRef.current
        if (
          applied?.generation === generation &&
          applied.bgCss === snapshot.bgCss &&
          applied.enabled === snapshot.enabled
        ) {
          return
        }
        const script = `if (window.updateAmbientBackground) { window.updateAmbientBackground(${JSON.stringify(
          snapshot.bgCss
        )}, ${JSON.stringify(snapshot.enabled)}); }`
        await ctrl.evaluateJavaScript(script)
        if (readerAliveRef.current && generation === htmlGenerationRef.current) {
          appliedAmbientRef.current = { generation, ...snapshot }
        }
      })
      .catch(() => {})
  }, [])

  const translationSnapshotRef = useRef<{
    mode: NovelTranslationMode
    chunks?: NovelChunkTranslationMap
  }>({ mode: translationMode, chunks: translatedChunks })
  translationSnapshotRef.current = { mode: translationMode, chunks: translatedChunks }

  const applyTranslationsToWebView = useCallback(() => {
    const ctrl = controllerRef.current
    if (!ctrl || readyGenerationRef.current === 0) return
    const snap = translationSnapshotRef.current
    const script = `if (window.applyNovelTranslations) { window.applyNovelTranslations(${JSON.stringify(
      snap.mode
    )}, ${JSON.stringify(snap.chunks || {})}); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [])
  const applyTranslationsRef = useRef(applyTranslationsToWebView)
  applyTranslationsRef.current = applyTranslationsToWebView

  const replayLoadedImages = useCallback(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const current = imageCacheRef.current
    for (const chunkId of Object.keys(current)) {
      const item = current[chunkId]
      if (!item?.dataUrl) continue
      const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(
        chunkId
      )}, ${JSON.stringify(item.dataUrl)}, ${JSON.stringify(item.title || "")}, ${JSON.stringify(
        item.author || ""
      )}, ${item.illustId ?? "null"}); }`
      void ctrl.evaluateJavaScript(script).catch(() => {})
    }
  }, [])
  const replayLoadedImagesRef = useRef(replayLoadedImages)
  replayLoadedImagesRef.current = replayLoadedImages

  const topPaddingRef = useRef(topPadding)
  topPaddingRef.current = topPadding
  const bottomPaddingRef = useRef(bottomPadding)
  bottomPaddingRef.current = bottomPadding
  const verticalBottomPaddingRef = useRef(verticalBottomPadding)
  verticalBottomPaddingRef.current = verticalBottomPadding
  const layoutDirectionRef = useRef(settings.layoutDirection)
  layoutDirectionRef.current = settings.layoutDirection

  const lastAppliedPaddingRef = useRef<{
    generation: number
    top?: number
    bottom?: number
  } | null>(null)

  const applyContentPadding = useCallback(() => {
    const ctrl = controllerRef.current
    const generation = htmlGenerationRef.current
    if (!ctrl || !generation || generation !== readyGenerationRef.current) return
    const top = typeof topPaddingRef.current === "number" ? Math.round(topPaddingRef.current) : undefined
    const rawBottom =
      layoutDirectionRef.current === "vertical"
        ? verticalBottomPaddingRef.current ?? bottomPaddingRef.current
        : bottomPaddingRef.current
    const bottom = typeof rawBottom === "number" ? Math.round(rawBottom) : undefined
    const prev = lastAppliedPaddingRef.current
    if (prev && prev.generation === generation && prev.top === top && prev.bottom === bottom) {
      return
    }
    lastAppliedPaddingRef.current = { generation, top, bottom }
    // 横排写 .immersive-content-wrapper，竖排写 .vertical-container（两者只需命中一个）
    // 这里只写内边距，**不重定位**：chrome（顶栏 / 配件栏）的收放属于浮层变化，
    // 不该让正文按陈旧锚点跳一次；真正需要重排的场合（字号 / 宽度 / 插图回填）各自会调。
    const script = `
      var el = document.querySelector('.immersive-content-wrapper') || document.querySelector('.vertical-container');
      if (el) {
        ${typeof top === "number" ? `el.style.paddingTop = "${top}px";` : ""}
        ${typeof bottom === "number" ? `el.style.paddingBottom = "${bottom}px";` : ""}
      }
    `
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [])

  // 目录跳转：等待文档就绪后再落位，避免跳进空文档
  const pendingJumpRef = useRef<string | null>(null)
  const lastJumpNonceRef = useRef<number | null>(null)

  const runJump = useCallback(async (chunkId: string) => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const ok = await ctrl
      .evaluateJavaScript(
        `!!(window.__novelJump && window.__novelJump(${JSON.stringify(chunkId)}))`
      )
      .catch(() => false)
    // 节点还没渲染出来：排队等到 readerReady 再跳
    if (!ok) pendingJumpRef.current = chunkId
  }, [])

  // 消息桥：只注册一次
  const handlersRegisteredRef = useRef(false)
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl || handlersRegisteredRef.current) return
    handlersRegisteredRef.current = true

    void ctrl
      .addScriptMessageHandler("onProgressChange", (data: any) => {
        if (!data) return
        const page = typeof data.page === "number" ? data.page : 1
        const chunkId =
          typeof data.chunkId === "string" ? data.chunkId : undefined
        currentChunkIdRef.current = chunkId ?? null
        currentPageRef.current = page
        recordNovelProgress(novelId, page, chunkId)
        onProgressChangeRef.current?.(page, chunkId)
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("toggleControls", () => {
        onToggleChromeRef.current?.()
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("readerReady", () => {
        if (readyGenerationRef.current === 0 && htmlGenerationRef.current > 0) {
          readyGenerationRef.current = htmlGenerationRef.current
        }
        syncAmbient()
        replayLoadedImagesRef.current()
        applyTranslationsRef.current()
        applyContentPadding()
        const pending = pendingJumpRef.current
        if (pending) {
          pendingJumpRef.current = null
          runJump(pending)
        }
        markFirstFrameReady()
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("openIllust", (data: any) => {
        const illustId =
          typeof data?.illustId === "number"
            ? data.illustId
            : parseInt(data?.illustId, 10)
        if (illustId && !isNaN(illustId)) {
          requestPixivRoute(`illust:${illustId}`)
        }
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("jumpToPage", (data: any) => {
        const page =
          typeof data?.page === "number" ? data.page : parseInt(data?.page, 10)
        if (page && !isNaN(page)) {
          currentPageRef.current = page
          runJump(`page-${page}`)
        }
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("onSeriesNav", (data: any) => {
        const action = data?.action
        const id =
          typeof data?.id === "number" ? data.id : parseInt(data?.id, 10)
        if (!id || isNaN(id)) return
        if (action === "series") {
          if (onOpenSeriesRef.current) onOpenSeriesRef.current(id)
          else requestPixivRoute(`novelSeries:${id}`)
        } else if (action === "prev" || action === "next") {
          requestPixivRoute(`novel:${id}`)
        }
      })
      .catch(() => {})

    void ctrl
      .addScriptMessageHandler("openLink", (data: any) => {
        const url = typeof data?.url === "string" ? data.url : ""
        if (!url) return
        const target = routeForDescriptionLink(url)
        if (target) {
          if (target.startsWith("http://") || target.startsWith("https://")) {
            void presentExternalURL(target)
          } else {
            requestPixivRoute(target)
          }
          return
        }
        if (url.startsWith("http://") || url.startsWith("https://")) {
          void presentExternalURL(url)
        } else {
          requestPixivRoute(url)
        }
      })
      .catch(() => {})
  }, [novelId, syncAmbient, applyContentPadding, runJump, markFirstFrameReady])

  // 载入 HTML：只在正文分块或横竖排方向变化时重建
  useEffect(() => {
    const generation = ++htmlGenerationRef.current
    readyGenerationRef.current = 0
    const ctrl = controllerRef.current
    if (!ctrl || chunks.length === 0) return

    const html = buildImmersiveHtml({
      chunks,
      settings,
      initialChunkId: currentChunkIdRef.current,
      initialPage: currentPageRef.current,
      title,
      seriesNav: nav,
      imageCache: imageCacheRef.current,
      ambientActive,
      ambientBgCss,
      headerHtml: showHeader ? undefined : "",
      topPadding,
      bottomPadding,
      verticalBottomPadding: verticalBottomPadding ?? bottomPadding,
      allowContentWidth,
      seriesNavTint: appCustomTintHex(),
    })
    const initialTop = typeof topPadding === "number" ? Math.round(topPadding) : undefined
    const rawInitialBottom =
      settings.layoutDirection === "vertical"
        ? verticalBottomPadding ?? bottomPadding
        : bottomPadding
    const initialBottom = typeof rawInitialBottom === "number" ? Math.round(rawInitialBottom) : undefined
    lastAppliedPaddingRef.current = { generation, top: initialTop, bottom: initialBottom }
    sentCustomBgKeyRef.current = resolvePaperBgKey(settings)

    const load = () => {
      void (async () => {
        if (!readerAliveRef.current || generation !== htmlGenerationRef.current) return
        if (ctrl.isDisposed) return
        const loaded = await ctrl.loadHTML(html)
        if (
          !loaded ||
          !readerAliveRef.current ||
          generation !== htmlGenerationRef.current
        ) {
          return
        }
        readyGenerationRef.current = generation
        syncAmbient()
        applyContentPadding()
        if (!firstFrameReadyRef.current) {
          if (firstFrameFallbackTimerRef.current != null) {
            clearTimeout(firstFrameFallbackTimerRef.current)
          }
          // 兜底：若页面在后台 Tab 导致 requestAnimationFrame 暂停，loadHTML 完成后仍及时揭开
          firstFrameFallbackTimerRef.current = setTimeout(() => {
            if (readerAliveRef.current) markFirstFrameReady()
          }, 220)
        }
      })().catch(() => {})
    }

    // 首帧装载等上一个实例彻底释放；同一实例内换文档（横竖排 / 换章）直接换
    if (hasLoadedRef.current) {
      load()
    } else {
      runAfterNovelWebViewRelease(load)
      hasLoadedRef.current = true
    }
  }, [chunks, settings.layoutDirection, title])

  // 分页 / 章节信息就绪回调
  useEffect(() => {
    if (chunks.length === 0) return
    const total = Math.max(1, groupChunksByPage(chunks).length)
    onReadyRef.current?.(total, getNovelChapters(chunks))
  }, [chunks])

  // 版式热更新（字体、字号、字重、行高、段落、纸面主题与自定义背景图），不重载文档
  const typographyMountedRef = useRef(false)
  useEffect(() => {
    if (!typographyMountedRef.current) {
      typographyMountedRef.current = true
      return
    }
    const ctrl = controllerRef.current
    if (!ctrl || readyGenerationRef.current === 0) return

    const desiredKey = resolvePaperBgKey(settings)
    const needBgDataUrl = desiredKey !== sentCustomBgKeyRef.current
    const payload = buildTypographyPayload(settings, {
      includeCustomBgDataUrl: needBgDataUrl,
      allowContentWidth,
    })
    if (needBgDataUrl) {
      sentCustomBgKeyRef.current = desiredKey
    }

    const script = `
      if (window.applyTypography) {
        window.applyTypography(${JSON.stringify(payload)});
      }
      if (window.__novelAlign) window.__novelAlign();
    `
    void ctrl.evaluateJavaScript(script).catch(() => {})
    syncAmbient()
  }, [settings, allowContentWidth, syncAmbient])

  // 环境光热更新
  useEffect(() => {
    syncAmbient()
  }, [ambientPalette, ambientAlgorithm, isDark, ambientActive, syncAmbient])

  // 系列导航数据异步就绪后热更新页脚
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl || !seriesID || nav.loading) return
    const payload = {
      seriesID: nav.seriesID,
      seriesTitle: nav.seriesTitle,
      episodeNumber: nav.episodeNumber,
      hasPrev: nav.hasPrev,
      prevID: nav.prevID,
      hasNext: nav.hasNext,
      nextID: nav.nextID,
    }
    const script = `if (window.updateSeriesNav) { window.updateSeriesNav(${JSON.stringify(
      payload
    )}); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [nav, seriesID])

  // 内外边距热更新（胶囊高度 / 浮球区变化）
  useEffect(() => {
    applyContentPadding()
  }, [topPadding, bottomPadding, verticalBottomPadding, settings.layoutDirection, applyContentPadding])

  // 译文热更新（原文 / 纯译文 / 双语对照）
  useEffect(() => {
    applyTranslationsToWebView()
  }, [translationMode, translatedChunks, applyTranslationsToWebView])

  // 目录跳转命令
  useEffect(() => {
    if (!jumpTarget) return
    if (lastJumpNonceRef.current === jumpTarget.nonce) return
    lastJumpNonceRef.current = jumpTarget.nonce
    if (readyGenerationRef.current === 0) {
      pendingJumpRef.current = jumpTarget.id
      return
    }
    runJump(jumpTarget.id)
  }, [jumpTarget, runJump])

  // 可见性恢复：按锚点回位一次（文档侧会自行校验视口就绪并按帧重试）
  useEffect(() => {
    if (!resumeNonce) return
    if (readyGenerationRef.current === 0) return
    const ctrl = controllerRef.current
    if (!ctrl) return
    const script = `if (window.__novelResume) { window.__novelResume(); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [resumeNonce])

  // 正文插图异步加载
  useEffect(() => {
    let active = true

    for (const chunk of chunks) {
      if (chunk.type === "uploadedimage") {
        const url = resolveUploadedImageUrl(chunk, textEmbeddedImages)
        if (!url || imageCacheRef.current[chunk.id]?.dataUrl) continue

        void (async () => {
          try {
            const path = await loadImage(url, -1000)
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            setImageCache((prev) => ({ ...prev, [chunk.id]: { dataUrl } }))
            const ctrl = controllerRef.current
            if (ctrl) {
              const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(
                chunk.id
              )}, ${JSON.stringify(dataUrl)}); }`
              void ctrl.evaluateJavaScript(script).catch(() => {})
            }
          } catch {}
        })()
      } else if (chunk.type === "pixivimage" && chunk.illustId) {
        const illustId = chunk.illustId
        if (imageCacheRef.current[chunk.id]?.dataUrl) continue

        void (async () => {
          try {
            const illust = await session.call((token) =>
              illustrationDetail(illustId, token)
            )
            if (!active || !illust) return
            const pageIdx = Math.max(0, (chunk.page || 1) - 1)
            const url = imageUrlOf(illust, pageIdx, "large")
            if (!url) return
            const path = await loadImage(url, -1000)
            if (!active || !path) return
            const dataUrl = getLocalImageDataUrl(path)
            if (!dataUrl) return
            const illustTitle = illust.title || `Pixiv 插画 #${illustId}`
            const author = illust.user?.name || ""
            setImageCache((prev) => ({
              ...prev,
              [chunk.id]: { dataUrl, title: illustTitle, author, illustId },
            }))
            const ctrl = controllerRef.current
            if (ctrl) {
              const script = `if (window.updateNovelImage) { window.updateNovelImage(${JSON.stringify(
                chunk.id
              )}, ${JSON.stringify(dataUrl)}, ${JSON.stringify(
                illustTitle
              )}, ${JSON.stringify(author)}, ${illustId}); }`
              void ctrl.evaluateJavaScript(script).catch(() => {})
            }
          } catch {}
        })()
      }
    }

    return () => {
      active = false
    }
  }, [chunks, textEmbeddedImages])

  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <WebView
        controller={controller}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        opacity={firstFrameReady ? 1 : 0}
      />
      {!firstFrameReady ? <LoadingView /> : null}
    </ZStack>
  )
}
