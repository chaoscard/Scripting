import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  WebView,
} from "scripting"
import { useEffectiveIsDark } from "./Hooks"
import { generateAmbientBackgroundCss } from "./ambient"
import {
  calculateLineSpacing,
  loadNovelReaderSettings,
  onNovelReaderSettingsChanged,
  resolveFontName,
  type NovelReaderSettings,
} from "../store/novelReaderSettings"
import {
  getNovelChapters,
  groupChunksByPage,
  parseNovelToChunks,
  type NovelChapterEntry,
  type NovelChunkItem,
} from "./NovelReader"
import type { TextEmbeddedImage } from "../types"
import type { IllustAmbientPalette } from "../image/colorExtractor"
import type { AmbientAlgorithm } from "../store/settings"
import { imageUrlOf, loadImage } from "../image/imageLoader"
import { session } from "../api/session"
import { illustrationDetail } from "../api/pixiv"
import { requestPixivRoute } from "../store/routeNavigation"
import { presentExternalURL, routeForDescriptionLink } from "./components"
import { appCustomTintHex } from "./components/glass"
import { recordNovelProgress } from "../store/novelProgress"
import { useSeriesEpisodeNav } from "./SeriesEpisodePager"
import {
  buildHorizontalImmersiveHtml,
  buildVerticalImmersiveHtml,
} from "./NovelImmersiveReader"

/**
 * 纯正文 WebView 引擎：只负责「把小说正文渲染成可自滚的 HTML + 消息桥」。
 *
 * 与 NovelImmersiveReaderView 同源，但刻意不含：浮球、顶栏、换章管线、书签。
 * 这些由调用方（小说详情页 / 沉浸外壳）自己组织，避免两份 UI 逻辑纠缠。
 *
 * 坐标体系：chunk 是 DOM 节点，跳转一律走 scrollIntoView，没有任何像素反查。
 */

export interface NovelReaderEngineProps {
  novelId: number
  title: string
  text: string
  textEmbeddedImages?: Record<string, TextEmbeddedImage>
  /** 首帧落位：HTML 渲染时就定位到该 chunk，不做二次滚动 */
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
  /** 内容区上内边距（顶栏避让） */
  topPadding?: number
  /** 内容区下内边距（浮球 / 底部配件栏避让） */
  bottomPadding?: number
  /** 是否在 HTML 内渲染 H1 标题（详情页传 false，标题已在信息卡片里） */
  showHeader?: boolean
  onToggleChrome?: () => void
  onProgressChange?: (page: number, chunkId?: string) => void
  onReady?: (totalPages: number, chapters: NovelChapterEntry[]) => void
  onOpenSeries?: (seriesID: number) => void
}

function resolveFontFamily(settings: NovelReaderSettings): string {
  if (settings.fontId === "songti") {
    return "ui-serif, 'Songti SC', 'Source Han Serif SC', serif"
  }
  if (settings.fontId === "kaiti") {
    return "'Kaiti SC', 'STKaiti', serif"
  }
  if (settings.fontId === "yuanti") {
    return "'Yuanti SC', 'STYuan', sans-serif"
  }
  if (settings.fontId === "hiragino_mincho") {
    return "'Hiragino Mincho ProN', 'HiraMinProN-W3', serif"
  }
  if (settings.fontId === "hiragino_maru") {
    return "'Hiragino Maru Gothic ProN', 'HiraMaruProN-W4', sans-serif"
  }
  if (settings.fontId === "hiragino_sans") {
    return "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', sans-serif"
  }
  const fontName = resolveFontName(
    settings.fontId,
    settings.customFontPostscriptName
  )
  if (fontName) {
    return `"${fontName}", -apple-system, BlinkMacSystemFont, sans-serif`
  }
  return "-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif"
}

function getLocalImageDataUrl(filePath: string): string | null {
  try {
    if (!FileManager.existsSync(filePath)) return null
    const data = FileManager.readAsDataSync(filePath)
    if (!data) return null
    const lower = filePath.toLowerCase()
    const mime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg"
    return `data:${mime};base64,${data.toBase64String()}`
  } catch {
    return null
  }
}

function getUploadedImageUrl(info?: TextEmbeddedImage): string | null {
  if (!info) return null
  return (
    info.urls?.["1200x1200"] ||
    info.urls?.original ||
    info.urls?.["480mw"] ||
    (info as any)?.urls?.large ||
    (info as any)?.urls?.medium ||
    (info as any)?.url ||
    null
  )
}

function resolveUploadedImageUrl(
  chunk: NovelChunkItem,
  imagesMap?: Record<string, TextEmbeddedImage>
): string | null {
  const directUrl = getUploadedImageUrl(chunk.info)
  if (directUrl) return directUrl

  if (!chunk.imageId || !imagesMap) return null
  const id = chunk.imageId
  const imgObj =
    imagesMap[id] ||
    (imagesMap as any)[Number(id)] ||
    Object.values(imagesMap).find(
      (img: any) =>
        img?.novelImageId === id ||
        img?.id === id ||
        String(img?.novelImageId) === String(id) ||
        String(img?.id) === String(id)
    )
  return getUploadedImageUrl(imgObj)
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
    topPadding,
    bottomPadding,
    showHeader = true,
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
  const ambientBgCss = generateAmbientBackgroundCss(
    ambientPalette,
    ambientAlgorithm ?? "geminiA",
    isDark
  )
  const ambientActive = ambientEnabled && (!!ambientBgCss || !!ambientPalette)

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
    controllerRef.current = new WebViewController()
  }
  const controller = controllerRef.current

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
  const ambientSnapshotRef = useRef({ bgCss: ambientBgCss, enabled: ambientActive })
  ambientSnapshotRef.current = { bgCss: ambientBgCss, enabled: ambientActive }
  const appliedAmbientRef = useRef<{
    generation: number
    bgCss: string
    enabled: boolean | undefined
  } | null>(null)
  const ambientTailRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    readerAliveRef.current = true
    return () => {
      readerAliveRef.current = false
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

  const applyContentPadding = useCallback(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const script = `
      var el = document.querySelector('.immersive-content-wrapper');
      if (el) {
        el.style.paddingTop = ${JSON.stringify(`${topPaddingRef.current ?? 0}px`)};
        el.style.paddingBottom = ${JSON.stringify(`${bottomPaddingRef.current ?? 0}px`)};
      }
    `
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [])

  // 目录跳转：等待文档就绪后再落位，避免跳进空文档
  const pendingJumpRef = useRef<string | null>(null)
  const lastJumpNonceRef = useRef<number | null>(null)

  const runJump = useCallback((chunkId: string) => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const script = `
      var el = document.getElementById(${JSON.stringify(chunkId)});
      if (el) el.scrollIntoView({ inline: 'start', block: 'start', behavior: 'smooth' });
    `
    void ctrl.evaluateJavaScript(script).catch(() => {})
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
        if (chunkId) currentChunkIdRef.current = chunkId
        currentPageRef.current = page
        if (chunkId) recordNovelProgress(novelId, page, chunkId)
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
        syncAmbient()
        replayLoadedImagesRef.current()
        applyContentPadding()
        const pending = pendingJumpRef.current
        if (pending) {
          pendingJumpRef.current = null
          runJump(pending)
        }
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
        if (url.startsWith("http://") || url.startsWith("https://")) {
          void presentExternalURL(url)
        } else {
          requestPixivRoute(routeForDescriptionLink(url) ?? url)
        }
      })
      .catch(() => {})
  }, [novelId, syncAmbient, applyContentPadding, runJump])

  // 载入 HTML：只在正文分块或横竖排方向变化时重建
  useEffect(() => {
    const generation = ++htmlGenerationRef.current
    readyGenerationRef.current = 0
    const ctrl = controllerRef.current
    if (!ctrl || chunks.length === 0) return

    const html = (
      settings.layoutDirection === "vertical"
        ? buildVerticalImmersiveHtml
        : buildHorizontalImmersiveHtml
    )({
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
      extraCss:
        bottomPadding && bottomPadding > 0
          ? `.immersive-content-wrapper { padding-bottom: ${bottomPadding}px; }`
          : undefined,
      seriesNavTint: appCustomTintHex(),
    })

    void (async () => {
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
    })().catch(() => {})
  }, [chunks, settings.layoutDirection, title])

  // 分页 / 章节信息就绪回调
  useEffect(() => {
    if (chunks.length === 0) return
    const total = Math.max(1, groupChunksByPage(chunks).length)
    onReadyRef.current?.(total, getNovelChapters(chunks))
  }, [chunks])

  // 版式热更新（字体、字号、字重、行高），不重载文档
  useEffect(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return

    const fontFamily = resolveFontFamily(settings)
    const weightMap: Record<string, string> = {
      ultraLight: "100",
      thin: "200",
      light: "300",
      regular: "400",
      medium: "500",
      semibold: "600",
      bold: "700",
      heavy: "800",
      black: "900",
    }
    const fontWeight = weightMap[settings.fontWeight] || "400"
    const lineSpacing = calculateLineSpacing(
      settings.fontSize,
      settings.lineSpacingLevel
    )
    const lineHeight = (
      (settings.fontSize + lineSpacing) /
      settings.fontSize
    ).toFixed(2)

    const script = `if (window.applyTypography) { window.applyTypography(${JSON.stringify({
      fontFamily,
      fontSize: settings.fontSize,
      fontWeight,
      lineHeight,
    })}); }`
    void ctrl.evaluateJavaScript(script).catch(() => {})
  }, [settings])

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
  }, [topPadding, bottomPadding, settings.layoutDirection, applyContentPadding])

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
    <WebView
      controller={controller}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    />
  )
}
