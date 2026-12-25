import {
  Button,
  DragGesture,
  HStack,
  Image,
  MagnifyGesture,
  ProgressView,
  TapGesture,
  Text,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import type { ReaderPrefetcher } from "../../image"
import { triggerHaptic } from "../../platform/haptics"
import { getOfflinePageFilePath } from "../../store/appStore"
import type { ReaderPageInfo } from "../../types"
import { ehAccentColor, ehInteractiveGlass, RADIUS, SPACING } from "../theme"

export interface ReaderPageState {
  filePath: string | null
  uiImage: UIImage | null
  imageUrl: string | null
  aspectRatio: number
  loading: boolean
  error: string | null
  info: ReaderPageInfo | null
  isOffline: boolean
}

export function useReaderPageImage(
  prefetcher: ReaderPrefetcher,
  gid: string,
  pageIndex: number,
  priority: number,
  reloadVersion: number,
  useNlReload: boolean
): ReaderPageState & { retry: (withNl: boolean) => void } {
  const [localRetryTick, setLocalRetryTick] = useState(0)
  const [localNlFlag, setLocalNlFlag] = useState(false)

  const initialOffline = useMemo(
    () =>
      reloadVersion === 0 && localRetryTick === 0
        ? getOfflinePageFilePath(gid, pageIndex)
        : null,
    [gid, pageIndex, reloadVersion, localRetryTick]
  )

  const [filePath, setFilePath] = useState<string | null>(initialOffline)
  const [uiImage, setUiImage] = useState<UIImage | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [info, setInfo] = useState<ReaderPageInfo | null>(null)
  const [loading, setLoading] = useState(!initialOffline)
  const [error, setError] = useState<string | null>(null)
  const [isOffline, setIsOffline] = useState(Boolean(initialOffline))

  const retry = useCallback((withNl: boolean) => {
    setLocalNlFlag(withNl)
    setLocalRetryTick((t) => t + 1)
  }, [])

  useEffect(() => {
    let active = true
    const forceNl = useNlReload || localNlFlag
    const isForce = forceNl || reloadVersion > 0 || localRetryTick > 0

    // 1. Instant offline playback if downloaded and not forcing network reload
    if (!isForce) {
      const offline = getOfflinePageFilePath(gid, pageIndex)
      if (offline) {
        setFilePath(offline)
        setUiImage(null)
        setImageUrl(null)
        setLoading(false)
        setError(null)
        setIsOffline(true)
        return
      }
    }

    setLoading(true)
    setError(null)
    setIsOffline(false)

    const run = async () => {
      try {
        const res = forceNl
          ? await prefetcher.reloadPage(pageIndex)
          : await prefetcher.loadPage(pageIndex, { priority })
        if (!active) return

        const resolvedUiImage =
          (res as { uiImage?: UIImage | null }).uiImage ?? null

        setInfo(res.info)
        setImageUrl(res.info.imageUrl || null)

        if (res.localFilePath) {
          setFilePath(res.localFilePath)
          setUiImage(resolvedUiImage)
          setIsOffline(Boolean(getOfflinePageFilePath(gid, pageIndex)))
          setLoading(false)
        } else if (resolvedUiImage) {
          setFilePath(null)
          setUiImage(resolvedUiImage)
          setLoading(false)
        } else if (res.info.imageUrl) {
          setFilePath(null)
          setUiImage(null)
          setLoading(false)
        } else {
          setError("未能解析该页图片地址")
          setLoading(false)
        }
      } catch (err: any) {
        if (!active) return
        setError(err?.message || "加载页面失败")
        setLoading(false)
      }
    }

    void run()

    return () => {
      active = false
    }
  }, [
    prefetcher,
    gid,
    pageIndex,
    priority,
    reloadVersion,
    useNlReload,
    localRetryTick,
    localNlFlag,
  ])

  const aspectRatio = useMemo(() => {
    if (uiImage && uiImage.width > 0 && uiImage.height > 0) {
      return uiImage.width / uiImage.height
    }
    if (filePath) {
      try {
        const img = UIImage.fromFile(filePath)
        if (img && img.width > 0 && img.height > 0) {
          return img.width / img.height
        }
      } catch {}
    }
    if (info?.width && info?.height && info.width > 0 && info.height > 0) {
      return info.width / info.height
    }
    return 0.707
  }, [uiImage, filePath, info?.width, info?.height])

  return {
    filePath,
    uiImage,
    imageUrl,
    aspectRatio,
    loading,
    error,
    info,
    isOffline,
    retry,
  }
}

function PageErrorPlaceholder(props: {
  pageIndex: number
  error: string
  onRetry: () => void
  onNlReload: () => void
}) {
  const { pageIndex, error, onRetry, onNlReload } = props
  const accent = ehAccentColor()

  return (
    <VStack
      alignment="center"
      spacing={SPACING.md}
      padding={SPACING.xl}
      frame={{ maxWidth: 280 }}
      glassEffect={ehInteractiveGlass({ type: "rect", cornerRadius: RADIUS.lg })}
    >
      <Image
        systemName="exclamationmark.triangle.fill"
        font="title2"
        foregroundStyle="systemOrange"
      />
      <VStack alignment="center" spacing={4}>
        <Text font="headline" fontWeight="semibold" foregroundStyle="label">
          第 {pageIndex} 页加载失败
        </Text>
        <Text
          font="caption"
          foregroundStyle="secondaryLabel"
          multilineTextAlignment="center"
          lineLimit={3}
        >
          {error}
        </Text>
      </VStack>
      <HStack spacing={SPACING.sm}>
        <Button
          buttonStyle="glassProminent"
          tint={accent}
          controlSize="small"
          action={() => {
            triggerHaptic("light")
            onRetry()
          }}
        >
          <Text font="footnote" fontWeight="semibold">
            重试
          </Text>
        </Button>
        <Button
          buttonStyle="glass"
          controlSize="small"
          action={() => {
            triggerHaptic("light")
            onNlReload()
          }}
        >
          <Text font="footnote" fontWeight="semibold">
            换源 (nl)
          </Text>
        </Button>
      </HStack>
    </VStack>
  )
}

function PageLoadingPlaceholder(props: { pageIndex: number }) {
  return (
    <VStack alignment="center" spacing={10} padding={SPACING.xl}>
      <ProgressView progressViewStyle="circular" />
      <Text
        font="title3"
        fontWeight="semibold"
        foregroundStyle="secondaryLabel"
        monospacedDigit={true}
      >
        {props.pageIndex}
      </Text>
    </VStack>
  )
}

function SingleImageLayer(props: {
  prefetcher: ReaderPrefetcher
  gid: string
  pageIndex: number
  priority: number
  reloadVersion: number
  useNlReload: boolean
  contentMode?: "fit" | "fill"
  verticalMode?: boolean
  screenWidth?: number
  onFailedChange?: (pageIndex: number, failed: boolean) => void
}) {
  const {
    prefetcher,
    gid,
    pageIndex,
    priority,
    reloadVersion,
    useNlReload,
    contentMode = "fit",
    verticalMode = false,
    screenWidth = 390,
    onFailedChange,
  } = props

  const state = useReaderPageImage(
    prefetcher,
    gid,
    pageIndex,
    priority,
    reloadVersion,
    useNlReload
  )

  useEffect(() => {
    onFailedChange?.(pageIndex, Boolean(state.error))
  }, [pageIndex, state.error, onFailedChange])

  if (state.loading && !state.filePath && !state.uiImage && !state.imageUrl) {
    return (
      <ZStack
        frame={
          verticalMode
            ? { maxWidth: "infinity", height: Math.round(screenWidth / 0.707) }
            : { maxWidth: "infinity", maxHeight: "infinity" }
        }
      >
        <PageLoadingPlaceholder pageIndex={pageIndex} />
      </ZStack>
    )
  }

  if (state.error && !state.filePath && !state.uiImage) {
    return (
      <ZStack
        frame={
          verticalMode
            ? { maxWidth: "infinity", minHeight: 360 }
            : { maxWidth: "infinity", maxHeight: "infinity" }
        }
      >
        <PageErrorPlaceholder
          pageIndex={pageIndex}
          error={state.error}
          onRetry={() => state.retry(false)}
          onNlReload={() => state.retry(true)}
        />
      </ZStack>
    )
  }

  if (verticalMode) {
    const targetHeight = Math.max(
      200,
      Math.round(screenWidth / Math.max(0.2, state.aspectRatio))
    )
    return (
      <ZStack frame={{ maxWidth: "infinity", height: targetHeight }}>
        {state.filePath ? (
          <Image
            key={`v-file-${pageIndex}-${state.filePath}`}
            filePath={state.filePath}
            resizable={true}
            aspectRatio={{ value: state.aspectRatio, contentMode: "fit" }}
            frame={{ maxWidth: "infinity", height: targetHeight }}
          />
        ) : state.uiImage ? (
          <Image
            key={`v-mem-${pageIndex}-${reloadVersion}`}
            image={state.uiImage}
            resizable={true}
            aspectRatio={{ value: state.aspectRatio, contentMode: "fit" }}
            frame={{ maxWidth: "infinity", height: targetHeight }}
          />
        ) : state.imageUrl ? (
          <Image
            key={`v-net-${pageIndex}-${state.imageUrl}`}
            imageUrl={state.imageUrl}
            resizable={true}
            aspectRatio={{ value: state.aspectRatio, contentMode: "fit" }}
            frame={{ maxWidth: "infinity", height: targetHeight }}
          />
        ) : (
          <PageLoadingPlaceholder pageIndex={pageIndex} />
        )}
      </ZStack>
    )
  }

  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {state.filePath ? (
        <Image
          key={`p-file-${pageIndex}-${state.filePath}`}
          filePath={state.filePath}
          resizable={true}
          aspectRatio={{ value: state.aspectRatio, contentMode }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : state.uiImage ? (
        <Image
          key={`p-mem-${pageIndex}-${reloadVersion}`}
          image={state.uiImage}
          resizable={true}
          aspectRatio={{ value: state.aspectRatio, contentMode }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : state.imageUrl ? (
        <Image
          key={`p-net-${pageIndex}-${state.imageUrl}`}
          imageUrl={state.imageUrl}
          resizable={true}
          aspectRatio={{ value: state.aspectRatio, contentMode }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        />
      ) : (
        <PageLoadingPlaceholder pageIndex={pageIndex} />
      )}
    </ZStack>
  )
}

export interface ZoomableReaderSpreadProps {
  prefetcher: ReaderPrefetcher
  gid: string
  /** 1 page in single-page mode; 1 or 2 pages in dual-page spread mode (already ordered left-to-right visually) */
  pages: number[]
  isActive: boolean
  reloadVersions: Record<number, { version: number; nl: boolean }>
  onToggleHud: () => void
  onZoomChange?: (zoomed: boolean) => void
  onFailedChange?: (pageIndex: number, failed: boolean) => void
}

/**
 * Full-screen zoomable single-page or dual-page spread.
 * Separates the image layer from the gesture layer (Pix-Scripting pattern) to eliminate flicker.
 */
export function ZoomableReaderSpread(props: ZoomableReaderSpreadProps) {
  const {
    prefetcher,
    gid,
    pages,
    isActive,
    reloadVersions,
    onToggleHud,
    onZoomChange,
    onFailedChange,
  } = props

  const [scale, setScale] = useState(1.0)
  const [baseScale, setBaseScale] = useState(1.0)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [baseOffset, setBaseOffset] = useState({ x: 0, y: 0 })
  const [isZoomed, setIsZoomed] = useState(false)

  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const baseScaleRef = useRef(baseScale)
  baseScaleRef.current = baseScale
  const offsetRef = useRef(offset)
  offsetRef.current = offset
  const baseOffsetRef = useRef(baseOffset)
  baseOffsetRef.current = baseOffset
  const isZoomedRef = useRef(isZoomed)
  isZoomedRef.current = isZoomed
  const onZoomChangeRef = useRef(onZoomChange)
  onZoomChangeRef.current = onZoomChange

  const applyZoom = useCallback((targetScale: number, zoomed: boolean, anim?: any) => {
    const zero = { x: 0, y: 0 }
    const update = () => {
      setScale(targetScale)
      setBaseScale(targetScale)
      if (!zoomed) {
        setOffset(zero)
        setBaseOffset(zero)
      }
    }
    if (anim) {
      withAnimation(anim, update)
    } else {
      update()
    }
    scaleRef.current = targetScale
    baseScaleRef.current = targetScale
    if (!zoomed) {
      offsetRef.current = zero
      baseOffsetRef.current = zero
    }
    if (isZoomedRef.current !== zoomed) {
      isZoomedRef.current = zoomed
      setIsZoomed(zoomed)
      onZoomChangeRef.current?.(zoomed)
    }
  }, [])

  // Reset zoom cleanly when swiping away
  useEffect(() => {
    if (!isActive && (scaleRef.current !== 1.0 || isZoomedRef.current)) {
      applyZoom(1.0, false)
    }
  }, [isActive, applyZoom])

  const handleDoubleTap = useCallback(() => {
    const spring = Animation.spring({ duration: 0.28, bounce: 0.12 })
    if (scaleRef.current > 1.05 || isZoomedRef.current) {
      applyZoom(1.0, false, spring)
    } else {
      applyZoom(2.5, true, spring)
    }
  }, [applyZoom])

  const magnifyGesture = useMemo(() => {
    const spring = Animation.spring({ duration: 0.24, bounce: 0.1 })
    return MagnifyGesture(0.01)
      .onChanged((v) => {
        const nextScale = Math.max(
          0.8,
          Math.min(5.0, baseScaleRef.current * v.magnification)
        )
        scaleRef.current = nextScale
        setScale(nextScale)
      })
      .onEnded(() => {
        const current = scaleRef.current
        if (current <= 1.05) {
          applyZoom(1.0, false, spring)
        } else if (current > 4.5) {
          applyZoom(4.5, true, spring)
        } else {
          applyZoom(current, true)
        }
      })
  }, [applyZoom])

  const dragGesture = useMemo(() => {
    return DragGesture({ minDistance: 4 })
      .onChanged((d) => {
        if (scaleRef.current > 1.05) {
          const next = {
            x: baseOffsetRef.current.x + d.translation.width,
            y: baseOffsetRef.current.y + d.translation.height,
          }
          offsetRef.current = next
          setOffset(next)
        }
      })
      .onEnded(() => {
        if (scaleRef.current > 1.05) {
          baseOffsetRef.current = offsetRef.current
          setBaseOffset(offsetRef.current)
        }
      })
  }, [])

  const isDual = pages.length > 1

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
    >
      {/* 1. Pure Image Layer */}
      <ZStack
        scaleEffect={scale}
        offset={offset}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
      >
        {isDual ? (
          <HStack
            spacing={0}
            alignment="center"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          >
            {pages.map((pg) => {
              const rv = reloadVersions[pg]
              return (
                <SingleImageLayer
                  key={`dual-pg-${pg}`}
                  prefetcher={prefetcher}
                  gid={gid}
                  pageIndex={pg}
                  priority={isActive ? 1 : 25}
                  reloadVersion={rv?.version ?? 0}
                  useNlReload={rv?.nl ?? false}
                  onFailedChange={onFailedChange}
                />
              )
            })}
          </HStack>
        ) : (
          <SingleImageLayer
            prefetcher={prefetcher}
            gid={gid}
            pageIndex={pages[0]}
            priority={isActive ? 1 : 25}
            reloadVersion={reloadVersions[pages[0]]?.version ?? 0}
            useNlReload={reloadVersions[pages[0]]?.nl ?? false}
            onFailedChange={onFailedChange}
          />
        )}
      </ZStack>

      {/* 2. Isolated Gesture Overlay Layer */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background="clear"
        contentShape="rect"
        ignoresSafeArea={true}
        gesture={isZoomed ? dragGesture : undefined}
        simultaneousGesture={magnifyGesture}
        highPriorityGesture={TapGesture(2).onEnded(handleDoubleTap)}
        onTapGesture={{
          count: 1,
          perform: onToggleHud,
        }}
      />
    </ZStack>
  )
}

export interface VerticalReaderPageProps {
  prefetcher: ReaderPrefetcher
  gid: string
  pageIndex: number
  screenWidth: number
  isNearCurrent: boolean
  reloadVersion: number
  useNlReload: boolean
  onToggleHud: () => void
  onFailedChange?: (pageIndex: number, failed: boolean) => void
}

export function VerticalReaderPage(props: VerticalReaderPageProps) {
  const {
    prefetcher,
    gid,
    pageIndex,
    screenWidth,
    isNearCurrent,
    reloadVersion,
    useNlReload,
    onToggleHud,
    onFailedChange,
  } = props

  return (
    <ZStack
      frame={{ maxWidth: "infinity" }}
      onTapGesture={{
        count: 1,
        perform: onToggleHud,
      }}
    >
      <SingleImageLayer
        prefetcher={prefetcher}
        gid={gid}
        pageIndex={pageIndex}
        priority={isNearCurrent ? 2 : 30}
        reloadVersion={reloadVersion}
        useNlReload={useNlReload}
        verticalMode={true}
        screenWidth={screenWidth}
        onFailedChange={onFailedChange}
      />
    </ZStack>
  )
}
