import {
  Button,
  Canvas,
  HStack,
  Image,
  LazyVStack,
  ProgressView,
  Text,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
  ZStack,
} from "scripting"
import type { PixivIllustration } from "../../types"
import {
  cachedFilePath,
  maxConcurrentDownloads,
  pageThumbUrlOf,
  prefetch,
} from "../../image/imageLoader"
import { getDetailImageQuality, getFeedImageQuality } from "../../store/settings"
import { drawOCROverlay } from "../../translation/ocrCanvas"
import { CachedImage } from "../components/CachedImage"
import { appGlass } from "../components/glass"
import { useLayoutMetrics } from "../Hooks"
import { UgoiraPlayerView } from "../UgoiraView"
import type { IllustPageTranslationState } from "./types"

export interface IllustMediaViewportProps {
  illust: PixivIllustration
  quality: "medium" | "large" | "original"
  pageCount: number
  pageURLs: (string | null)[]
  pageAspect: number
  translateActive: boolean
  translatePages: Record<number, IllustPageTranslationState>
  translateOverlayVisible: boolean
  translateFontScale: number
  onMediaReady: () => void
  onMainImageLoaded: () => void
  onOpenGallery: (pageIndex?: number) => void
  onTranslatePage: (pageIndex: number, force?: boolean) => void
  onToggleBubbleVisibility: (pageIndex: number, bubbleIndex: number) => void
}

function IllustPageItem(props: {
  illust: PixivIllustration
  pageIndex: number
  url: string | null
  previewUrl: string | null
  previewMode: "blur" | "sharp" | "none"
  defaultAspect: number
  containerWidth: number
  cornerRadius: number | { topLeading: number; topTrailing: number; bottomLeading: number; bottomTrailing: number }
  priority: number
  isSprint: boolean
  translateActive: boolean
  pageState?: IllustPageTranslationState
  showOverlay: boolean
  fontScale: number
  onOpenGallery: (pageIndex?: number) => void
  onTranslatePage: (pageIndex: number, force?: boolean) => void
  onToggleBubbleVisibility: (pageIndex: number, bubbleIndex: number) => void
  onMainLoaded?: () => void
}) {
  const {
    illust,
    pageIndex,
    url,
    previewUrl,
    previewMode,
    defaultAspect,
    containerWidth,
    cornerRadius,
    priority,
    isSprint,
    translateActive,
    pageState,
    showOverlay,
    fontScale,
    onOpenGallery,
    onTranslatePage,
    onToggleBubbleVisibility,
    onMainLoaded,
  } = props

  const translateActiveRef = useRef(translateActive)
  translateActiveRef.current = translateActive
  const canvasSizeRef = useRef<{ width: number; height: number } | null>(null)
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(() => {
    const p = pageState?.filePath || (url ? cachedFilePath(url) : null)
    if (!p) return null
    try {
      const img = UIImage.fromFile(p)
      if (img && img.width > 0 && img.height > 0) return img.width / img.height
    } catch {}
    return null
  })

  useEffect(() => {
    const p = pageState?.filePath
    if (!p) return
    try {
      const img = UIImage.fromFile(p)
      if (img && img.width > 0 && img.height > 0) {
        setMeasuredAspect(img.width / img.height)
      }
    } catch {}
  }, [pageState?.filePath])

  // 与 CachedImage.stableAspect 保持完全一致，确保叠加层与底图尺寸像素级对齐
  const effectiveAspect =
    measuredAspect && measuredAspect > 0
      ? defaultAspect > 0 && Math.abs(measuredAspect - defaultAspect) / defaultAspect < 0.02
        ? defaultAspect
        : measuredAspect
      : defaultAspect
  const renderWidth = Math.max(200, containerWidth)
  const renderHeight = renderWidth / Math.max(0.15, effectiveAspect)
  const bubbles = pageState?.bubbles
  const hasBubbles = Boolean(bubbles && bubbles.length > 0 && pageState?.filePath)
  const hiddenList = pageState?.hiddenBubbleIndices || []
  const hiddenKey = hiddenList.join(",")
  const hiddenSet = useMemo(() => new Set(hiddenList), [hiddenKey])

  const clipShape = useMemo(
    () =>
      typeof cornerRadius === "number"
        ? ({ type: "rect", cornerRadius } as const)
        : ({ type: "rect", cornerRadii: cornerRadius } as const),
    [cornerRadius]
  )

  const handleTapCanvas = (point?: { x?: number; y?: number }) => {
    if (!showOverlay || !bubbles?.length) return
    const size = canvasSizeRef.current
    if (!size || size.width <= 0 || size.height <= 0) return
    if (!point || typeof point.x !== "number" || typeof point.y !== "number") return

    const normX = (point.x / size.width) * 1000
    const normY = (point.y / size.height) * 1000

    let hitIdx = -1
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const [ymin, xmin, ymax, xmax] = bubbles[i].box_2d || [0, 0, 0, 0]
      const cX = (xmin + xmax) / 2
      const cY = (ymin + ymax) / 2
      const halfW = ((xmax - xmin) / 2) * fontScale + 20
      const halfH = ((ymax - ymin) / 2) * fontScale + 20
      if (
        normX >= cX - halfW &&
        normX <= cX + halfW &&
        normY >= cY - halfH &&
        normY <= cY + halfH
      ) {
        hitIdx = i
        break
      }
    }
    if (hitIdx >= 0) {
      onToggleBubbleVisibility(pageIndex, hitIdx)
    }
  }

  // 底图 CachedImage 永远常驻且修饰符结构不变（onTapGesture 恒定传入，内部按 ref 判断）；
  // 译文 Canvas 显式 opaque={false} 透明叠在底图上方，仅绘制气泡底板与文字，彻底消除闪烁与黑底。
  return (
    <ZStack alignment="center" frame={{ maxWidth: "infinity" }}>
      <CachedImage
        url={url}
        previewUrl={previewUrl}
        previewMode={previewMode}
        aspectRatioValue={defaultAspect}
        useIntrinsicAspectRatio={true}
        cornerRadius={cornerRadius}
        contentMode="fit"
        frame={{ maxWidth: "infinity" }}
        priority={priority}
        isSprint={isSprint}
        onLoaded={(ok) => {
          if (ok) {
            const p = url ? cachedFilePath(url) : null
            if (p) {
              try {
                const img = UIImage.fromFile(p)
                if (img && img.width > 0 && img.height > 0) {
                  setMeasuredAspect(img.width / img.height)
                }
              } catch {}
            }
            onMainLoaded?.()
          }
        }}
        onTapGesture={() => {
          if (!translateActiveRef.current) {
            onOpenGallery(pageIndex)
          }
        }}
      />

      {translateActive && hasBubbles && showOverlay ? (
        <ZStack
          alignment="topLeading"
          frame={{ width: renderWidth, height: renderHeight }}
          clipShape={clipShape}
        >
          <Canvas
            key={`inline-ocr-${illust.id}-${pageIndex}-${hiddenKey}-${fontScale.toFixed(2)}`}
            opaque={false}
            frame={{ width: renderWidth, height: renderHeight }}
            onTapGesture={{
              count: 1,
              coordinateSpace: "local",
              perform: (point?: any) => handleTapCanvas(point),
            }}
            draw={(ctx, size) => {
              canvasSizeRef.current = size
              drawOCROverlay(
                ctx,
                size,
                pageState!.filePath!,
                bubbles!,
                true,
                hiddenSet,
                fontScale,
                false
              )
            }}
          />

          {bubbles!.map((bubble, bIdx) => {
            const [ymin, xmin, ymax, xmax] = bubble.box_2d || [0, 0, 0, 0]
            const rawW =
              ((Math.max(0, Math.min(xmax, 1000)) - Math.max(0, Math.min(xmin, 1000))) / 1000) *
              renderWidth
            const rawH =
              ((Math.max(0, Math.min(ymax, 1000)) - Math.max(0, Math.min(ymin, 1000))) / 1000) *
              renderHeight
            const rawX = (Math.max(0, Math.min(xmin, 1000)) / 1000) * renderWidth
            const rawY = (Math.max(0, Math.min(ymin, 1000)) / 1000) * renderHeight

            const cX = rawX + rawW / 2
            const cY = rawY + rawH / 2
            const hitW = Math.max(30, rawW * fontScale)
            const hitH = Math.max(30, rawH * fontScale)
            const hitLeft = cX - hitW / 2
            const hitTop = cY - hitH / 2

            return (
              <Button
                key={String(bIdx)}
                buttonStyle="plain"
                offset={{ x: hitLeft, y: hitTop }}
                action={() => onToggleBubbleVisibility(pageIndex, bIdx)}
              >
                <VStack
                  frame={{ width: hitW, height: hitH }}
                  background="rgba(0, 0, 0, 0.001)"
                  contentShape="rect"
                />
              </Button>
            )
          })}
        </ZStack>
      ) : null}

      {translateActive && !hasBubbles ? (
        pageState?.loading ? (
          <HStack
            spacing={8}
            padding={{ horizontal: 14, vertical: 8 }}
            glassEffect={appGlass("capsule")}
            contentShape="capsule"
          >
            <ProgressView progressViewStyle="circular" />
            <Text font="footnote" fontWeight="medium">
              翻译中…
            </Text>
          </HStack>
        ) : pageState?.error ? (
          <Button
            buttonStyle="plain"
            action={() => onTranslatePage(pageIndex, true)}
          >
            <HStack
              spacing={6}
              padding={{ horizontal: 14, vertical: 8 }}
              glassEffect={appGlass("capsule")}
              contentShape="capsule"
            >
              <Image systemName="arrow.clockwise" font="footnote" foregroundStyle="systemOrange" />
              <Text font="footnote" fontWeight="medium" lineLimit={2}>
                {pageState.error}
              </Text>
            </HStack>
          </Button>
        ) : pageState?.done ? null : (
          <Button
            buttonStyle="plain"
            action={() => onTranslatePage(pageIndex, false)}
          >
            <HStack
              spacing={6}
              padding={{ horizontal: 14, vertical: 8 }}
              glassEffect={appGlass("capsule")}
              contentShape="capsule"
            >
              <Image systemName="translate" font="footnote" foregroundStyle="tintColor" />
              <Text font="footnote" fontWeight="semibold">
                翻译本页
              </Text>
            </HStack>
          </Button>
        )
      ) : null}
    </ZStack>
  )
}

export function IllustMediaViewport(props: IllustMediaViewportProps) {
  const {
    illust,
    pageCount,
    pageURLs,
    pageAspect,
    translateActive,
    translatePages,
    translateOverlayVisible,
    translateFontScale,
    onMediaReady,
    onMainImageLoaded,
    onOpenGallery,
    onTranslatePage,
    onToggleBubbleVisibility,
  } = props

  const layout = useLayoutMetrics()
  const containerWidth = Math.max(200, layout.width)
  const feedQuality = getFeedImageQuality()
  const detailQuality = getDetailImageQuality()
  const previewQuality: "medium" | "large" = feedQuality === "large" ? "large" : "medium"
  const previewMode: "blur" | "sharp" | "none" =
    feedQuality === "large" && detailQuality === "large"
      ? "none"
      : feedQuality === "large" && detailQuality === "original"
        ? "sharp"
        : "blur"

  useEffect(() => {
    if (!illust || pageCount <= 1) return
    const warmLimit = Math.min(pageCount, maxConcurrentDownloads())
    const urlsToPrefetch: string[] = []

    for (let idx = 0; idx < warmLimit; idx++) {
      const thumb = pageThumbUrlOf(illust, idx, idx === 0 ? previewQuality : "medium")
      if (thumb && !cachedFilePath(thumb)) {
        urlsToPrefetch.push(thumb)
      }
    }

    if (!urlsToPrefetch.length) return

    const handle = prefetch(urlsToPrefetch)
    return () => {
      handle.cancel()
    }
  }, [illust, pageCount, previewQuality])

  if (illust.type === "ugoira") {
    return (
      <VStack alignment="center" spacing={4} frame={{ maxWidth: "infinity" }}>
        <UgoiraPlayerView
          illustID={illust.id}
          previewUrl={pageThumbUrlOf(illust, 0, previewQuality)}
          aspectRatioValue={pageAspect}
          cornerRadius={8}
          onLoaded={onMediaReady}
        />
      </VStack>
    )
  }

  const renderPageNode = (idx: number) => {
    const isFirst = idx === 0
    const isLast = idx === pageCount - 1
    const url = pageURLs[idx] ?? null
    const preview = (isFirst ? illust.extra_preview_url : null) || pageThumbUrlOf(illust, idx, isFirst ? previewQuality : "medium")
    const itemPreviewMode = isFirst ? previewMode : "blur"
    const cornerRadii: number | { topLeading: number; topTrailing: number; bottomLeading: number; bottomTrailing: number } =
      pageCount <= 1
        ? 8
        : isFirst
          ? { topLeading: 8, topTrailing: 8, bottomLeading: 0, bottomTrailing: 0 }
          : isLast
            ? { topLeading: 0, topTrailing: 0, bottomLeading: 8, bottomTrailing: 8 }
            : 0

    return (
      <IllustPageItem
        key={`illust-page-${illust.id}-${idx}`}
        illust={illust}
        pageIndex={idx}
        url={url}
        previewUrl={preview}
        previewMode={itemPreviewMode}
        defaultAspect={pageAspect}
        containerWidth={containerWidth}
        cornerRadius={cornerRadii}
        priority={isFirst ? -5000 : idx}
        isSprint={isFirst}
        translateActive={translateActive}
        pageState={translatePages[idx]}
        showOverlay={translateOverlayVisible}
        fontScale={translateFontScale}
        onOpenGallery={onOpenGallery}
        onTranslatePage={onTranslatePage}
        onToggleBubbleVisibility={onToggleBubbleVisibility}
        onMainLoaded={isFirst ? onMainImageLoaded : undefined}
      />
    )
  }

  return (
    <VStack alignment="center" spacing={4} frame={{ maxWidth: "infinity" }}>
      {pageCount > 1 ? (
        <LazyVStack spacing={0} alignment="center">
          {Array.from({ length: pageCount }, (_, idx) => renderPageNode(idx))}
        </LazyVStack>
      ) : (
        renderPageNode(0)
      )}
    </VStack>
  )
}
