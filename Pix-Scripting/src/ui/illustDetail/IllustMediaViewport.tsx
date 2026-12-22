import {
  LazyVStack,
  useEffect,
  VStack,
} from "scripting"
import type { PixivIllustration } from "../../types"
import {
  cachedFilePath,
  maxConcurrentDownloads,
  pageThumbUrlOf,
  prefetch,
} from "../../image/imageLoader"
import { getDetailImageQuality, getFeedImageQuality } from "../../store/settings"
import { CachedImage } from "../components/CachedImage"
import { UgoiraPlayerView } from "../UgoiraView"

export interface IllustMediaViewportProps {
  illust: PixivIllustration
  quality: "medium" | "large" | "original"
  pageCount: number
  pageURLs: (string | null)[]
  pageAspect: number
  onMediaReady: () => void
  onMainImageLoaded: () => void
  onOpenGallery: (pageIndex?: number) => void
}

export function IllustMediaViewport(props: IllustMediaViewportProps) {
  const {
    illust,
    pageCount,
    pageURLs,
    pageAspect,
    onMediaReady,
    onMainImageLoaded,
    onOpenGallery,
  } = props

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
      <CachedImage
        key={`illust-page-${illust.id}-${idx}`}
        url={url}
        previewUrl={preview}
        previewMode={itemPreviewMode}
        aspectRatioValue={pageAspect}
        useIntrinsicAspectRatio={true}
        cornerRadius={cornerRadii}
        contentMode="fit"
        frame={{ maxWidth: "infinity" }}
        priority={isFirst ? -5000 : idx}
        isSprint={isFirst}
        onLoaded={isFirst ? onMainImageLoaded : undefined}
        onTapGesture={() => onOpenGallery(idx)}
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
