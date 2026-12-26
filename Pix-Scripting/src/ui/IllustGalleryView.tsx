import {
  Button,
  GeometryReader,
  HStack,
  Image,
  Menu,
  Navigation,
  NavigationStack,
  ProgressView,
  Rectangle,
  Spacer,
  TabView,
  Text,
  TapGesture,
  MagnifyGesture,
  DragGesture,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import {
  cachedFilePath,
  imageUrlOf,
  loadImage,
  pageThumbUrlOf,
  prefetch,
} from "../image/imageLoader"
import { sharpenFadeDurationSec } from "./components/CachedImage"
import { appCustomTint, appInteractiveGlass } from "./components/glass"
import { PrivacyShield } from "./components/PrivacyShield"
import { DynamicIslandBrandCapsule } from "./components/DynamicIslandBrandCapsule"
import {
  downloadIllustToAlbum,
  fetchImageBinaryWithRetry,
  saveImageToPixivAlbum,
  withAlbumKeepAlive,
} from "../downloader"
import { triggerHaptic } from "../platform/haptics"
import {
  getDetailImageQuality,
  getDownloadImageQuality,
  getPreferredColorScheme,
} from "../store/settings"
import type { PixivIllustration } from "../types"

interface IllustGalleryPageProps {
  illust: PixivIllustration
  pageIndex: number
  isActive: boolean
  isSinglePage: boolean
  viewportWidth: number
  viewportHeight: number
  onToggleControls: () => void
  onZoomChange?: (isZoomed: boolean) => void
  onDismissDrag?: (offsetY: number, scale: number) => void
  onDismissDragEnd?: (shouldDismiss: boolean) => void
}

/**
 * 将缩放后的图片位移限制在当前屏幕视野边界内：
 * - 当放大后的某一边仍 <= 视口尺寸时，该轴固定居中（max = 0），不露空白；
 * - 当放大后的某一边 > 视口尺寸时，图片边缘最多贴齐视口边缘，禁止拖进视野内露出空白。
 */
function clampOffsetForScale(
  raw: { x: number; y: number },
  targetScale: number,
  viewportW: number,
  viewportH: number,
  aspect: number
): { x: number; y: number } {
  if (targetScale <= 1.0 || viewportW <= 0 || viewportH <= 0) {
    return { x: 0, y: 0 }
  }
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 0.75
  const viewportAspect = viewportW / viewportH
  let fitW: number
  let fitH: number
  if (safeAspect >= viewportAspect) {
    fitW = viewportW
    fitH = viewportW / safeAspect
  } else {
    fitH = viewportH
    fitW = viewportH * safeAspect
  }
  const maxX = Math.max(0, (fitW * targetScale - viewportW) / 2)
  const maxY = Math.max(0, (fitH * targetScale - viewportH) / 2)
  return {
    x: Math.max(-maxX, Math.min(maxX, raw.x)),
    y: Math.max(-maxY, Math.min(maxY, raw.y)),
  }
}

function IllustGalleryPage(props: IllustGalleryPageProps) {
  const {
    illust,
    pageIndex,
    isActive,
    isSinglePage,
    viewportWidth,
    viewportHeight,
    onToggleControls,
    onZoomChange,
    onDismissDrag,
    onDismissDragEnd,
  } = props

  const detailQuality = useMemo(() => getDetailImageQuality(), [])
  const isDefaultOriginal = detailQuality === "original"

  const previewQuality: "medium" | "large" =
    detailQuality === "large" || detailQuality === "original" ? "large" : "medium"

  const pageThumbQuality: "medium" | "large" =
    pageIndex === 0 ? previewQuality : "medium"

  const largeUrl = useMemo(() => imageUrlOf(illust, pageIndex, "large"), [illust, pageIndex])
  const originalUrl = useMemo(() => imageUrlOf(illust, pageIndex, "original"), [illust, pageIndex])
  const thumbUrl = useMemo(() => pageThumbUrlOf(illust, pageIndex, pageThumbQuality), [illust, pageIndex, pageThumbQuality])

  const initialOriginalPath = useMemo(() => (originalUrl ? cachedFilePath(originalUrl) : null), [originalUrl])
  const initialLargePath = useMemo(() => (largeUrl ? cachedFilePath(largeUrl) : null), [largeUrl])
  const initialThumbPath = useMemo(() => (thumbUrl ? cachedFilePath(thumbUrl) : null), [thumbUrl])

  const [requestedOriginal, setRequestedOriginal] = useState(isDefaultOriginal)
  const [largePath, setLargePath] = useState<string | null>(initialLargePath)
  const [originalPath, setOriginalPath] = useState<string | null>(initialOriginalPath)
  const [thumbPath, setThumbPath] = useState<string | null>(initialThumbPath)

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
  const onDismissDragRef = useRef(onDismissDrag)
  onDismissDragRef.current = onDismissDrag
  const onDismissDragEndRef = useRef(onDismissDragEnd)
  onDismissDragEndRef.current = onDismissDragEnd

  // 1. 缩略图加载（优先级极高，毫秒级就绪）
  useEffect(() => {
    if (thumbPath || !thumbUrl) return
    let active = true
    loadImage(thumbUrl, -6000)
      .then((p) => {
        if (active && p) setThumbPath(p)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [thumbUrl, thumbPath])

  // 2. 高清大图加载（后台稳定下载，不随切页中断）
  useEffect(() => {
    if (largePath || !largeUrl) return
    let active = true
    loadImage(largeUrl, -5000)
      .then((p) => {
        if (active && p) setLargePath(p)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [largeUrl, largePath])

  // 3. 原图加载（用户放大或默认设置原图时触发）
  useEffect(() => {
    if (!requestedOriginal || originalPath || !originalUrl) return
    let active = true
    loadImage(originalUrl, -6000)
      .then((p) => {
        if (active && p) setOriginalPath(p)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [requestedOriginal, originalUrl, originalPath])

  // 物理纵横比（优先使用插画元数据或小图检测，避免读取十几兆的原图大文件）
  const detectedAspect = useMemo(() => {
    if (pageIndex === 0 && illust.width && illust.height && illust.width > 0 && illust.height > 0) {
      return illust.width / illust.height
    }
    const checkPath = thumbPath ?? largePath ?? originalPath
    if (checkPath) {
      try {
        const img = UIImage.fromFile(checkPath)
        if (img && img.width > 0 && img.height > 0) {
          return img.width / img.height
        }
      } catch {}
    }
    if (illust.width && illust.height && illust.width > 0 && illust.height > 0) {
      return illust.width / illust.height
    }
    return 0.75
  }, [pageIndex, illust.width, illust.height, thumbPath, largePath, originalPath])

  const detectedAspectRef = useRef(detectedAspect)
  detectedAspectRef.current = detectedAspect
  const viewportRef = useRef({ width: viewportWidth, height: viewportHeight })
  viewportRef.current = { width: viewportWidth, height: viewportHeight }

  const clampCurrent = useCallback((raw: { x: number; y: number }, targetScale: number) => {
    return clampOffsetForScale(
      raw,
      targetScale,
      viewportRef.current.width,
      viewportRef.current.height,
      detectedAspectRef.current
    )
  }, [])

  const applyZoomState = useCallback(
    (targetScale: number, zoomed: boolean, anim?: any, resetOffset = false) => {
      const nextOffset =
        !zoomed || resetOffset
          ? { x: 0, y: 0 }
          : clampCurrent(offsetRef.current, targetScale)
      const update = () => {
        setScale(targetScale)
        setBaseScale(targetScale)
        setOffset(nextOffset)
        setBaseOffset(nextOffset)
      }
      if (anim) {
        withAnimation(anim, update)
      } else {
        update()
      }
      scaleRef.current = targetScale
      baseScaleRef.current = targetScale
      offsetRef.current = nextOffset
      baseOffsetRef.current = nextOffset
      if (isZoomedRef.current !== zoomed) {
        isZoomedRef.current = zoomed
        setIsZoomed(zoomed)
        onZoomChangeRef.current?.(zoomed)
      }
      if (zoomed) {
        setRequestedOriginal(true)
      }
    },
    [clampCurrent]
  )

  // 当切换到其他页面时，仅在当前页处于缩放状态时复位缩放与位移
  useEffect(() => {
    if (!isActive && (scaleRef.current !== 1.0 || offsetRef.current.x !== 0 || offsetRef.current.y !== 0 || isZoomedRef.current)) {
      applyZoomState(1.0, false, undefined, true)
    }
  }, [isActive, applyZoomState])

  // 屏幕旋转、窗口缩放或实际图比例就绪时，重新将当前偏移收拢至合法视野内
  useEffect(() => {
    if (scaleRef.current <= 1.05) return
    const clamped = clampCurrent(offsetRef.current, scaleRef.current)
    if (Math.abs(clamped.x - offsetRef.current.x) > 0.5 || Math.abs(clamped.y - offsetRef.current.y) > 0.5) {
      offsetRef.current = clamped
      baseOffsetRef.current = clamped
      setOffset(clamped)
      setBaseOffset(clamped)
    }
  }, [viewportWidth, viewportHeight, detectedAspect, clampCurrent])

  // 双击手势：1.0x 与 2.5x 互切
  const handleDoubleTap = useCallback(() => {
    const spring = Animation.spring({ duration: 0.3, bounce: 0.15 })
    if (scaleRef.current > 1.05 || isZoomedRef.current) {
      applyZoomState(1.0, false, spring, true)
    } else {
      applyZoomState(2.5, true, spring, true)
    }
  }, [applyZoomState])

  // 双指捏合缩放：在捏合过程中仅做纯粹视觉变换，同步收拢越界偏移，状态提交延后至松手结束
  const magnifyGesture = useMemo(() => {
    const spring = Animation.spring({ duration: 0.25, bounce: 0.1 })
    return MagnifyGesture(0.01)
      .onChanged((v) => {
        const nextScale = Math.max(0.75, Math.min(6.0, baseScaleRef.current * v.magnification))
        scaleRef.current = nextScale
        setScale(nextScale)
        if (offsetRef.current.x !== 0 || offsetRef.current.y !== 0) {
          const clamped = clampCurrent(baseOffsetRef.current, Math.max(1.0, nextScale))
          offsetRef.current = clamped
          setOffset(clamped)
        }
      })
      .onEnded(() => {
        const current = scaleRef.current
        if (current <= 1.05) {
          applyZoomState(1.0, false, spring, true)
        } else if (current > 5.0) {
          applyZoomState(5.0, true, spring, false)
        } else {
          applyZoomState(current, true, undefined, false)
        }
      })
  }, [applyZoomState, clampCurrent])

  // 统一拖拽手势：处理放大时的漫游平移（严格限制在屏幕视野内），以及单页未放大时的下拉收起
  const dragGesture = useMemo(() => {
    return DragGesture({ minDistance: 4 })
      .onChanged((d) => {
        if (scaleRef.current > 1.05) {
          const newPos = clampCurrent(
            {
              x: baseOffsetRef.current.x + d.translation.width,
              y: baseOffsetRef.current.y + d.translation.height,
            },
            scaleRef.current
          )
          offsetRef.current = newPos
          setOffset(newPos)
        } else if (isSinglePage && d.translation.height > 0 && onDismissDragRef.current) {
          const dy = d.translation.height
          onDismissDragRef.current(dy, Math.max(0.75, 1 - dy / 1200))
        }
      })
      .onEnded((d) => {
        if (scaleRef.current > 1.05) {
          const finalPos = clampCurrent(offsetRef.current, scaleRef.current)
          offsetRef.current = finalPos
          baseOffsetRef.current = finalPos
          setOffset(finalPos)
          setBaseOffset(finalPos)
        } else if (isSinglePage && onDismissDragEndRef.current) {
          onDismissDragEndRef.current(d.translation.height > 100 || d.velocity.height > 300)
        }
      })
  }, [isSinglePage, clampCurrent])

  const activeGesture = isSinglePage || isZoomed ? dragGesture : undefined

  // 基础底图（大图优先，缩略图次之）
  const baseImagePath = largePath ?? thumbPath

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
    >
      {/* 1. 独立图片展示层：内层先按中心缩放 scale，外层再在屏幕坐标系平移 offset，确保边界 clamp 严格 1:1 对齐 */}
      <ZStack
        offset={offset}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        ignoresSafeArea={true}
      >
        <ZStack
          scaleEffect={scale}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          ignoresSafeArea={true}
        >
          {/* 未命中任何图片缓存时的居中轻量加载指示器 */}
          {!baseImagePath && !originalPath && (
            <ProgressView
              controlSize="regular"
            />
          )}

          {/* 底层垫底图（常驻在场，绝不卸载，杜绝任何 1 帧黑闪/白闪） */}
          {baseImagePath ? (
            <Image
              filePath={baseImagePath}
              resizable={true}
              aspectRatio={{ value: detectedAspect, contentMode: "fit" }}
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            />
          ) : null}

          {/* 顶层原图（就绪后平滑覆盖于大图之上，锐利纯净） */}
          {originalPath && originalPath !== baseImagePath ? (
            <Image
              filePath={originalPath}
              resizable={true}
              aspectRatio={{ value: detectedAspect, contentMode: "fit" }}
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
              transition={sharpenFadeDurationSec() > 0 ? Transition.fade(sharpenFadeDurationSec()) : undefined}
            />
          ) : null}
        </ZStack>
      </ZStack>

      {/* 2. 独立手势交互层：透明全屏覆盖，手势状态切换仅影响自身，彻底隔绝图片层 */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background="clear"
        contentShape="rect"
        ignoresSafeArea={true}
        gesture={activeGesture}
        simultaneousGesture={magnifyGesture}
        highPriorityGesture={
          TapGesture(2).onEnded(handleDoubleTap)
        }
        onTapGesture={{
          count: 1,
          perform: onToggleControls,
        }}
      />
    </ZStack>
  )
}

export function IllustGalleryView(props: {
  illust: PixivIllustration
  initialPageIndex?: number
}) {
  const { illust, initialPageIndex = 0 } = props
  const dismiss = Navigation.useDismiss()

  const pageCount = Math.max(1, illust.page_count || 1, illust.meta_pages?.length || 1)
  const isSingle = pageCount <= 1
  const pageIndices = useMemo(() => Array.from({ length: pageCount }, (_, i) => i), [pageCount])

  const [currentPageIndex, setCurrentPageIndex] = useState(initialPageIndex)
  const [showControls, setShowControls] = useState(true)
  const [isZoomed, setIsZoomed] = useState(false)
  const [dismissOffsetY, setDismissOffsetY] = useState(0)
  const [dismissScale, setDismissScale] = useState(1.0)
  const [downloading, setDownloading] = useState(false)
  const [viewportSize, setViewportSize] = useState(() => ({
    width: Device.screen.width,
    height: Device.screen.height,
  }))

  const isNavVisible = showControls

  const toggleControls = useCallback(() => {
    setShowControls((prev) => !prev)
  }, [])

  const handleZoomChange = useCallback((zoomed: boolean) => {
    setIsZoomed(zoomed)
    if (zoomed) {
      setShowControls(false)
    }
  }, [])

  const handleDismiss = useCallback(() => {
    dismiss()
  }, [dismiss])

  const handleDismissDrag = useCallback((offsetY: number, scale: number) => {
    setDismissOffsetY(offsetY)
    setDismissScale(scale)
  }, [])

  const handleDismissDragEnd = useCallback(
    (shouldDismiss: boolean) => {
      if (shouldDismiss) {
        handleDismiss()
      } else {
        withAnimation(Animation.spring({ duration: 0.35, bounce: 0.2 }), () => {
          setDismissOffsetY(0)
          setDismissScale(1.0)
        })
      }
    },
    [handleDismiss]
  )

  // 深度预热：预热当前页面前后所有相邻页面的缩略图与高清大图
  useEffect(() => {
    const detailQuality = getDetailImageQuality()
    const previewQuality: "medium" | "large" =
      detailQuality === "large" || detailQuality === "original" ? "large" : "medium"
    const urlsToPrefetch: (string | null | undefined)[] = []
    
    for (let offset = 1; offset <= 2; offset++) {
      const prevIdx = currentPageIndex - offset
      const nextIdx = currentPageIndex + offset
      if (prevIdx >= 0) {
        urlsToPrefetch.push(pageThumbUrlOf(illust, prevIdx, prevIdx === 0 ? previewQuality : "medium"))
        urlsToPrefetch.push(imageUrlOf(illust, prevIdx, detailQuality))
      }
      if (nextIdx < pageCount) {
        urlsToPrefetch.push(pageThumbUrlOf(illust, nextIdx, nextIdx === 0 ? previewQuality : "medium"))
        urlsToPrefetch.push(imageUrlOf(illust, nextIdx, detailQuality))
      }
    }
    if (urlsToPrefetch.length > 0) {
      prefetch(urlsToPrefetch)
    }
  }, [illust, currentPageIndex, pageCount])

  async function handleDownloadSingle(pageIdx: number) {
    if (downloading) return
    triggerHaptic("light")
    setDownloading(true)
    try {
      await withAlbumKeepAlive(async () => {
        const quality = getDownloadImageQuality()
        const url = imageUrlOf(illust, pageIdx, quality)
        if (!url) return
        const fileName = `pixiv_${illust.id}_p${pageIdx + 1}`
        const cached = cachedFilePath(url)
        let ok = false
        if (cached) {
          ok = await saveImageToPixivAlbum(cached, fileName)
        } else {
          const data = await fetchImageBinaryWithRetry(url)
          if (data) {
            ok = await saveImageToPixivAlbum(data, fileName)
          }
        }
        if (ok) {
          triggerHaptic("success")
        }
      })
    } catch (err: any) {
      console.log("handleDownloadSingle error:", err?.message ?? err)
    } finally {
      setDownloading(false)
    }
  }

  async function handleDownloadAll() {
    if (downloading) return
    triggerHaptic("light")
    setDownloading(true)
    try {
      const ok = await downloadIllustToAlbum(illust, getDownloadImageQuality())
      if (ok) {
        triggerHaptic("success")
      }
    } catch (err: any) {
      console.log("handleDownloadAll error:", err?.message ?? err)
    } finally {
      setDownloading(false)
    }
  }

  async function handleShare() {
    await ShareSheet.present([`https://www.pixiv.net/artworks/${illust.id}`])
  }

  const customTint = appCustomTint() ?? "label"
  const downloadIconName = downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down"
  const renderCapsuleIcon = (name: string) => (
    <ZStack frame={{ width: 48, height: 44 }} contentShape="rect">
      <Image systemName={name} font="body" fontWeight="medium" foregroundStyle={customTint} />
    </ZStack>
  )

  return (
    <NavigationStack tint={appCustomTint()}>
      <ZStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background="systemBackground"
        preferredColorScheme={getPreferredColorScheme()}
        environments={{ colorScheme: getPreferredColorScheme() }}
        navigationBarVisibility="hidden"
        statusBarHidden={!isNavVisible}
        toolbarVisibility={{
          visibility: isNavVisible ? "visible" : "hidden",
          bars: ["statusBar"],
        }}
        ignoresSafeArea={true}
      >
        {/* 中间大图展示区：使用 iOS 原生 TabView page 模式实现可预测物理交互翻页动画 */}
        <ZStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          ignoresSafeArea={true}
          offset={{ x: 0, y: dismissOffsetY }}
          scaleEffect={dismissScale}
          background={
            <GeometryReader ignoresSafeArea={true}>
              {(proxy) => {
                const w = proxy.size.width
                const h = proxy.size.height
                if (w > 0 && h > 0) {
                  setTimeout(() => {
                    setViewportSize((prev) =>
                      Math.abs(prev.width - w) < 1 && Math.abs(prev.height - h) < 1
                        ? prev
                        : { width: w, height: h }
                    )
                  }, 0)
                }
                return <Rectangle fill="clear" ignoresSafeArea={true} />
              }}
            </GeometryReader>
          }
        >
          {!isSingle ? (
            <TabView
              tabIndex={currentPageIndex}
              onTabIndexChanged={(newIdx) => {
                if (typeof newIdx === "number" && newIdx >= 0 && newIdx < pageCount) {
                  setCurrentPageIndex(newIdx)
                }
              }}
              tabViewStyle="pageNeverDisplayIndex"
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
              ignoresSafeArea={true}
              scrollClipDisabled={true}
              scrollDisabled={isZoomed}
            >
              {pageIndices.map((idx) => (
                <VStack
                  key={idx}
                  tag={idx}
                  frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                  ignoresSafeArea={true}
                >
                  <IllustGalleryPage
                    illust={illust}
                    pageIndex={idx}
                    isActive={currentPageIndex === idx}
                    isSinglePage={false}
                    viewportWidth={viewportSize.width}
                    viewportHeight={viewportSize.height}
                    onToggleControls={toggleControls}
                    onZoomChange={handleZoomChange}
                  />
                </VStack>
              ))}
            </TabView>
          ) : (
            <IllustGalleryPage
              illust={illust}
              pageIndex={0}
              isActive={true}
              isSinglePage={true}
              viewportWidth={viewportSize.width}
              viewportHeight={viewportSize.height}
              onToggleControls={toggleControls}
              onDismissDrag={handleDismissDrag}
              onDismissDragEnd={handleDismissDragEnd}
              onZoomChange={handleZoomChange}
            />
          )}
        </ZStack>

        {/* 顶部液态玻璃控制栏：独立浮层恒定脱离 NavigationBar 安全区，彻底根除分割横线与多页 28pt 跳动 */}
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
          ignoresSafeArea={true}
          opacity={isNavVisible ? 1 : 0}
          allowsHitTesting={isNavVisible}
          animation={{ animation: Animation.smooth({ duration: 0.2 }), value: isNavVisible }}
        >
          <ZStack
            alignment="center"
            frame={{ maxWidth: "infinity" }}
            padding={{ top: Device.isiPad ? 24 : 62, horizontal: 16 }}
          >
            {!isSingle ? (
              <HStack
                alignment="center"
                frame={{ height: 44 }}
                padding={{ horizontal: 16 }}
                glassEffect={appInteractiveGlass("capsule")}
                contentShape="capsule"
              >
                <Text
                  font="body"
                  fontWeight="semibold"
                  foregroundStyle={customTint}
                >
                  {`${currentPageIndex + 1} / ${pageCount}`}
                </Text>
              </HStack>
            ) : null}

            <HStack
              alignment="center"
              frame={{ maxWidth: "infinity" }}
            >
              <Button
                buttonStyle="plain"
                action={handleDismiss}
              >
                <ZStack
                  frame={{ width: 44, height: 44 }}
                  glassEffect={appInteractiveGlass("circle")}
                  contentShape="circle"
                >
                  <Image
                    systemName="xmark"
                    font="body"
                    fontWeight="medium"
                    foregroundStyle={customTint}
                  />
                </ZStack>
              </Button>

              <Spacer />

              <HStack
                spacing={0}
                alignment="center"
                glassEffect={appInteractiveGlass("capsule")}
                contentShape="capsule"
              >
                {!isSingle ? (
                  <Menu label={renderCapsuleIcon(downloadIconName)}>
                    <Button
                      title={`保存当前页（第 ${currentPageIndex + 1} 页）`}
                      systemImage="photo"
                      disabled={downloading}
                      action={() => void handleDownloadSingle(currentPageIndex)}
                    />
                    <Button
                      title={`保存全部（共 ${pageCount} 页）`}
                      systemImage="photo.on.rectangle.angled"
                      disabled={downloading}
                      action={() => void handleDownloadAll()}
                    />
                  </Menu>
                ) : (
                  <Button
                    buttonStyle="plain"
                    disabled={downloading}
                    action={() => void handleDownloadSingle(0)}
                  >
                    {renderCapsuleIcon(downloadIconName)}
                  </Button>
                )}

                <Button
                  buttonStyle="plain"
                  action={handleShare}
                >
                  {renderCapsuleIcon("square.and.arrow.up")}
                </Button>
              </HStack>
            </HStack>
          </ZStack>
        </VStack>

        {/* 顶层：多任务隐私保护（切后台时毛玻璃遮罩大图） */}
        <PrivacyShield />

        {/* 顶层：灵动岛区域品牌玻璃胶囊（全屏大图查看时始终常驻） */}
        <DynamicIslandBrandCapsule />
      </ZStack>
    </NavigationStack>
  )
}
