import {
  Image,
  ProgressView,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useState,
  type CommonViewProps,
} from "scripting"
import {
  getImageCacheRevision,
  getImageResolver,
  onImageCacheChanged,
} from "../../platform/cache"

export interface SpriteCropRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RemoteCoverImageProps {
  url?: string | null
  localFilePath?: string | null
  /** width / height; defaults to 0.707 (standard manga cover ratio) */
  aspectRatioValue?: number
  cornerRadius?: number
  contentMode?: "fit" | "fill"
  frame?: CommonViewProps["frame"]
  priority?: number
  /** Optional sprite-sheet crop rectangle in pixels (for E-Hentai normal preview strips) */
  spriteCrop?: SpriteCropRect | null
  showLoadingSpinner?: boolean
  placeholderIcon?: string
  onTap?: () => void
  onLoaded?: (success: boolean) => void
}

function cropImageByRect(
  img: UIImage | null,
  rect: SpriteCropRect | null | undefined
): UIImage | null {
  if (!img || !rect || rect.width <= 0 || rect.height <= 0) return null
  if (img.width <= 0 || img.height <= 0) return null
  try {
    const clampedX = Math.max(0, Math.min(rect.x, img.width - 1))
    const clampedY = Math.max(0, Math.min(rect.y, img.height - 1))
    const clampedW = Math.min(rect.width, img.width - clampedX)
    const clampedH = Math.min(rect.height, img.height - clampedY)
    if (clampedW <= 0 || clampedH <= 0) return null
    return img.croppedTo({
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    })
  } catch {
    return null
  }
}

export function RemoteCoverImage(props: RemoteCoverImageProps) {
  const {
    url,
    localFilePath,
    aspectRatioValue = 0.707,
    cornerRadius = 10,
    contentMode = "fill",
    frame,
    priority,
    spriteCrop,
    showLoadingSpinner = false,
    placeholderIcon = "photo",
    onTap,
    onLoaded,
  } = props

  const [cacheRev, setCacheRev] = useState(() => getImageCacheRevision())
  const [resolvedPath, setResolvedPath] = useState<string | null>(null)
  const [resolvedUIImage, setResolvedUIImage] = useState<UIImage | null>(null)
  const [useDirectNetworkFallback, setUseDirectNetworkFallback] = useState(false)
  const [failed, setFailed] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    return onImageCacheChanged(() => setCacheRev(getImageCacheRevision()))
  }, [])

  const resolver = getImageResolver()

  const syncPath = useMemo(() => {
    if (localFilePath) {
      try {
        if (FileManager.existsSync(localFilePath)) return localFilePath
      } catch {}
    }
    if (url && resolver) {
      try {
        return resolver.getCachedPath(url)
      } catch {}
    }
    return null
  }, [localFilePath, url, resolver, cacheRev])

  const syncUIImage = useMemo(() => {
    if (syncPath || !url || !resolver?.getCachedUIImage) return null
    try {
      return resolver.getCachedUIImage(url)
    } catch {
      return null
    }
  }, [syncPath, url, resolver, cacheRev])

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    setUseDirectNetworkFallback(false)

    if (syncPath) {
      setResolvedPath(syncPath)
      setResolvedUIImage(null)
      setIsLoading(false)
      onLoaded?.(true)
      return
    }

    if (syncUIImage) {
      setResolvedPath(null)
      setResolvedUIImage(syncUIImage)
      setIsLoading(false)
      onLoaded?.(true)
      return
    }

    if (!url) {
      setResolvedPath(null)
      setResolvedUIImage(null)
      setIsLoading(false)
      return
    }

    if (!resolver) {
      setResolvedPath(null)
      setResolvedUIImage(null)
      setUseDirectNetworkFallback(!spriteCrop)
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    ;(async () => {
      try {
        let diskPath: string | null = null
        try {
          diskPath = await resolver.loadImage(url, { priority })
        } catch {
          diskPath = null
        }
        if (cancelled) return

        if (diskPath) {
          setResolvedPath(diskPath)
          setResolvedUIImage(null)
          setIsLoading(false)
          setFailed(false)
          onLoaded?.(true)
          return
        }

        if (resolver.loadUIImage) {
          let memImg: UIImage | null = null
          try {
            memImg = await resolver.loadUIImage(url, { priority })
          } catch {
            memImg = null
          }
          if (cancelled) return

          if (memImg) {
            setResolvedPath(null)
            setResolvedUIImage(memImg)
            setIsLoading(false)
            setFailed(false)
            onLoaded?.(true)
            return
          }
        }

        // Final fallback: direct SwiftUI network image for non-sprite URLs
        if (!spriteCrop) {
          setResolvedPath(null)
          setResolvedUIImage(null)
          setUseDirectNetworkFallback(true)
          setIsLoading(false)
          return
        }

        setResolvedPath(null)
        setResolvedUIImage(null)
        setIsLoading(false)
        setFailed(true)
        onLoaded?.(false)
      } catch {
        if (cancelled) return
        setIsLoading(false)
        if (!spriteCrop) {
          setUseDirectNetworkFallback(true)
        } else {
          setFailed(true)
          onLoaded?.(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [url, syncPath, syncUIImage, resolver, priority, Boolean(spriteCrop)])

  const activeFilePath = syncPath ?? resolvedPath
  const activeUIImage = syncUIImage ?? resolvedUIImage

  const croppedUIImage = useMemo(() => {
    if (!spriteCrop) return null
    if (activeUIImage) {
      return cropImageByRect(activeUIImage, spriteCrop)
    }
    if (activeFilePath) {
      try {
        const diskImg = UIImage.fromFile(activeFilePath)
        return cropImageByRect(diskImg, spriteCrop)
      } catch {
        return null
      }
    }
    return null
  }, [
    activeFilePath,
    activeUIImage,
    spriteCrop?.x,
    spriteCrop?.y,
    spriteCrop?.width,
    spriteCrop?.height,
  ])

  const clipShape = { type: "rect" as const, cornerRadius }
  const containerFrame = frame ?? { maxWidth: "infinity" as const }
  const hasVisibleImage = Boolean(
    croppedUIImage ||
      activeFilePath ||
      activeUIImage ||
      (useDirectNetworkFallback && url)
  )

  return (
    <ZStack
      aspectRatio={
        aspectRatioValue > 0 ? { value: aspectRatioValue, contentMode } : undefined
      }
      clipShape={clipShape}
      clipped={true}
      frame={containerFrame}
      onTapGesture={onTap}
    >
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background={!hasVisibleImage ? "tertiarySystemFill" : undefined}
      >
        {isLoading && showLoadingSpinner ? (
          <ProgressView progressViewStyle="circular" />
        ) : (!url && !activeFilePath && !activeUIImage) || failed ? (
          <Image
            systemName={failed ? "exclamationmark.triangle" : placeholderIcon}
            font="title3"
            foregroundStyle="systemGray3"
          />
        ) : null}
      </VStack>

      {croppedUIImage ? (
        <Image
          key={`crop-${url ?? activeFilePath}-${spriteCrop?.x}-${spriteCrop?.y}`}
          image={croppedUIImage}
          resizable={true}
          aspectRatio={
            aspectRatioValue > 0
              ? { value: aspectRatioValue, contentMode }
              : undefined
          }
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : activeFilePath ? (
        <Image
          key={`file-${activeFilePath}`}
          filePath={activeFilePath}
          resizable={true}
          aspectRatio={
            aspectRatioValue > 0
              ? { value: aspectRatioValue, contentMode }
              : undefined
          }
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : activeUIImage ? (
        <Image
          key={`mem-${url ?? "img"}`}
          image={activeUIImage}
          resizable={true}
          aspectRatio={
            aspectRatioValue > 0
              ? { value: aspectRatioValue, contentMode }
              : undefined
          }
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : useDirectNetworkFallback && url ? (
        <Image
          key={`net-${url}`}
          imageUrl={url}
          resizable={true}
          aspectRatio={
            aspectRatioValue > 0
              ? { value: aspectRatioValue, contentMode }
              : undefined
          }
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          onError={() => {
            setFailed(true)
            onLoaded?.(false)
          }}
        />
      ) : null}
    </ZStack>
  )
}
