import {
  Device,
  LazyVStack,
  Navigation,
  ScrollView,
  ScrollViewReader,
  TabView,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { createGalleryPageResolver, fetchGalleryDetail } from "../../api"
import { createReaderPrefetcher } from "../../image"
import {
  getPreferredColorScheme,
  getReadingProgress,
  recordGalleryVisit,
  setReadingProgress,
  useSettings,
} from "../../store/appStore"
import {
  getDisplayTitle,
  type GalleryDetail,
  type GalleryPreviewItem,
  type GalleryReaderViewProps,
  type ReadingMode,
} from "../../types"
import { ehCustomTint } from "../theme"
import { ReaderHudOverlay } from "./ReaderHudOverlay"
import { VerticalReaderPage, ZoomableReaderSpread } from "./ReaderPageView"
import { ReaderSettingsSheet } from "./ReaderSettingsSheet"

export interface ReaderSpread {
  /** Logical spread index 0..N-1 */
  id: number
  /** Visual left-to-right 1-based page numbers */
  pages: number[]
  /** Primary (first) 1-based page number of this spread */
  primaryPage: number
}

/**
 * Builds visual spreads for single-page (LTR/RTL) and dual-page (dualLtr/dualRtl) modes.
 * For RTL modes, TabView slots are ordered in reverse so swiping right advances forward through the manga.
 */
function buildSpreads(
  totalPages: number,
  mode: ReadingMode,
  exceptCover: boolean
): ReaderSpread[] {
  const safeTotal = Math.max(1, totalPages)
  const isDual = mode === "dualLtr" || mode === "dualRtl"
  const isRtl = mode === "rtl" || mode === "dualRtl"

  const logical: Array<{ pages: number[]; primaryPage: number }> = []

  if (!isDual) {
    for (let p = 1; p <= safeTotal; p++) {
      logical.push({ pages: [p], primaryPage: p })
    }
  } else {
    let p = 1
    if (exceptCover && safeTotal >= 1) {
      logical.push({ pages: [1], primaryPage: 1 })
      p = 2
    }
    while (p <= safeTotal) {
      const p1 = p
      const p2 = p + 1 <= safeTotal ? p + 1 : null
      if (p2 != null) {
        // In dualRtl, right side shows p1 (earlier page) and left side shows p2 (later page)
        logical.push({
          pages: isRtl ? [p2, p1] : [p1, p2],
          primaryPage: p1,
        })
        p += 2
      } else {
        logical.push({ pages: [p1], primaryPage: p1 })
        p += 1
      }
    }
  }

  const ordered = isRtl ? [...logical].reverse() : logical
  return ordered.map((item, idx) => ({
    id: idx,
    pages: item.pages,
    primaryPage: item.primaryPage,
  }))
}

function findSpreadIndexForPage(spreads: ReaderSpread[], page: number): number {
  const exact = spreads.findIndex((s) => s.pages.includes(page))
  if (exact >= 0) return exact
  return 0
}

export function GalleryReaderView(props: GalleryReaderViewProps) {
  const { gallery, initialPage, onDismiss } = props
  const navDismiss = Navigation.useDismiss()
  const [settings, patchSettings] = useSettings()

  const resolvedStartPage = useMemo(() => {
    const maxP = Math.max(1, gallery.pageCount || 1)
    if (typeof initialPage === "number" && initialPage >= 1) {
      return Math.min(maxP, Math.round(initialPage))
    }
    const saved = getReadingProgress(gallery.gid)?.currentPage
    if (saved && saved >= 1) {
      return Math.min(maxP, saved)
    }
    return 1
  }, [gallery.gid, gallery.pageCount, initialPage])

  const [detail, setDetail] = useState<GalleryDetail | null>(null)
  const [totalPages, setTotalPages] = useState<number>(Math.max(1, gallery.pageCount || 1))
  const [currentPage, setCurrentPage] = useState<number>(resolvedStartPage)
  const [showHud, setShowHud] = useState<boolean>(true)
  const [showSettings, setShowSettings] = useState<boolean>(false)
  const [isZoomed, setIsZoomed] = useState<boolean>(false)
  const [reloadVersions, setReloadVersions] = useState<
    Record<number, { version: number; nl: boolean }>
  >({})
  const [screenWidth, setScreenWidth] = useState<number>(() =>
    typeof Device !== "undefined" && Device.screen?.width > 0 ? Device.screen.width : 390
  )

  const failedPagesRef = useRef<Set<number>>(new Set())
  const scrollProxyRef = useRef<{ scrollTo: (id: string | number, anchor?: any) => void } | null>(null)
  const initialVerticalScrolledRef = useRef(false)
  const readingMode = settings.readingMode

  // Track screen width on orientation changes for vertical webtoon aspect sizing
  useEffect(() => {
    if (typeof Device === "undefined" || typeof Device.addOrientationListener !== "function") return
    const handleOrient = () => {
      if (Device.screen?.width > 0) {
        setScreenWidth(Device.screen.width)
      }
    }
    Device.addOrientationListener(handleOrient)
    return () => {
      Device.removeOrientationListener(handleOrient)
    }
  }, [])

  // Per-gallery stateful page resolver + sliding-window image prefetcher
  const resolver = useMemo(
    () =>
      createGalleryPageResolver({
        gid: gallery.gid,
        token: gallery.token,
        pageCount: gallery.pageCount,
        host: settings.host,
      }),
    [gallery.gid, gallery.token, gallery.pageCount, settings.host]
  )

  const prefetcher = useMemo(() => createReaderPrefetcher(resolver), [resolver])

  useEffect(() => {
    return () => {
      prefetcher.cancelAll()
    }
  }, [prefetcher])

  // Fetch lightweight gallery detail in background for preview strip thumbnails & accurate page count
  useEffect(() => {
    let cancelled = false
    fetchGalleryDetail(gallery.gid, gallery.token, {
      host: settings.host,
      showAllComments: false,
    })
      .then((d) => {
        if (cancelled) return
        setDetail(d)
        if (d.pageCount > 0) {
          setTotalPages(d.pageCount)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [gallery.gid, gallery.token, settings.host])

  // Record gallery visit and persist reading progress whenever currentPage changes
  useEffect(() => {
    recordGalleryVisit(gallery, currentPage)
    setReadingProgress(gallery.gid, gallery.token, currentPage, totalPages)
  }, [gallery, currentPage, totalPages])

  // Trigger sliding-window adjacent page prefetching
  useEffect(() => {
    const timer = setTimeout(() => {
      prefetcher.prefetchAround(currentPage, totalPages)
    }, 150)
    return () => clearTimeout(timer)
  }, [prefetcher, currentPage, totalPages, settings.prefetchPageCount])

  const spreads = useMemo(
    () => buildSpreads(totalPages, readingMode, settings.dualPageExceptCover),
    [totalPages, readingMode, settings.dualPageExceptCover]
  )

  const currentSpreadIndex = useMemo(
    () => findSpreadIndexForPage(spreads, currentPage),
    [spreads, currentPage]
  )

  const pageNumbers = useMemo(
    () => Array.from({ length: totalPages }, (_, i) => i + 1),
    [totalPages]
  )

  const previews: GalleryPreviewItem[] = useMemo(
    () => (detail?.previews ? [...detail.previews].sort((a, b) => a.pageIndex - b.pageIndex) : []),
    [detail?.previews]
  )

  const displayTitle = getDisplayTitle(
    { title: detail?.title || gallery.title, jpnTitle: detail?.jpnTitle ?? gallery.jpnTitle },
    settings.displayJapaneseTitle
  )

  const handleBack = useCallback(() => {
    setReadingProgress(gallery.gid, gallery.token, currentPage, totalPages)
    prefetcher.cancelAll()
    if (onDismiss) {
      onDismiss()
    } else {
      navDismiss()
    }
  }, [gallery.gid, gallery.token, currentPage, totalPages, prefetcher, onDismiss, navDismiss])

  const handleToggleHud = useCallback(() => {
    setShowHud((prev) => !prev)
  }, [])

  const handleZoomChange = useCallback((zoomed: boolean) => {
    setIsZoomed(zoomed)
    if (zoomed) {
      setShowHud(false)
    }
  }, [])

  const handleFailedChange = useCallback((pageIndex: number, failed: boolean) => {
    if (failed) {
      failedPagesRef.current.add(pageIndex)
    } else {
      failedPagesRef.current.delete(pageIndex)
    }
  }, [])

  const handleJumpToPage = useCallback(
    (targetPage: number) => {
      const clamped = Math.max(1, Math.min(totalPages, Math.round(targetPage)))
      setCurrentPage(clamped)
      if (readingMode === "vertical" && scrollProxyRef.current) {
        try {
          scrollProxyRef.current.scrollTo(clamped, "top")
        } catch {}
      }
    },
    [totalPages, readingMode]
  )

  const handleReloadCurrent = useCallback(() => {
    setReloadVersions((prev) => {
      const existing = prev[currentPage]
      return {
        ...prev,
        [currentPage]: {
          version: (existing?.version ?? 0) + 1,
          nl: true,
        },
      }
    })
  }, [currentPage])

  const handleRetryAllFailed = useCallback(() => {
    const failed = Array.from(failedPagesRef.current)
    const targets = failed.length > 0 ? failed : [currentPage]
    setReloadVersions((prev) => {
      const next = { ...prev }
      for (const p of targets) {
        const existing = next[p]
        next[p] = {
          version: (existing?.version ?? 0) + 1,
          nl: true,
        }
      }
      return next
    })
  }, [currentPage])

  const handleChangeMode = useCallback(
    (mode: ReadingMode) => {
      initialVerticalScrolledRef.current = false
      patchSettings({ readingMode: mode })
    },
    [patchSettings]
  )

  const colorScheme = getPreferredColorScheme(settings)

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      background="#0A0A0C"
      tint={ehCustomTint()}
      preferredColorScheme={colorScheme}
      statusBarHidden={!showHud}
      toolbarVisibility={{
        visibility: showHud ? "visible" : "hidden",
        bars: ["statusBar"],
      }}
      ignoresSafeArea={true}
      sheet={{
        isPresented: showSettings,
        onChanged: setShowSettings,
        content: (
          <ReaderSettingsSheet
            galleryUrl={detail?.galleryUrl || gallery.galleryUrl}
            onReloadCurrentPage={handleReloadCurrent}
            onRetryFailedPages={handleRetryAllFailed}
            onClose={() => setShowSettings(false)}
          />
        ),
      }}
    >
      {/* 1. Reader Canvas: Vertical Webtoon Scroll OR Paged LTR/RTL/Dual TabView */}
      {readingMode === "vertical" ? (
        <ScrollViewReader>
          {(proxy) => {
            scrollProxyRef.current = proxy
            if (!initialVerticalScrolledRef.current && resolvedStartPage > 1) {
              initialVerticalScrolledRef.current = true
              setTimeout(() => {
                try {
                  proxy.scrollTo(resolvedStartPage, "top")
                } catch {}
              }, 80)
            }

            return (
              <ScrollView
                axes="vertical"
                scrollIndicator="hidden"
                ignoresSafeArea={true}
                onScrollTargetVisibilityChange={{
                  idType: "number",
                  threshold: 0.25,
                  onChanged: (ids) => {
                    const nums = (ids as number[]).filter((n) => typeof n === "number" && n >= 1)
                    if (nums.length > 0) {
                      const topVisible = Math.min(...nums)
                      setCurrentPage((prev) => {
                        if (prev !== topVisible && settings.readerAutoHideHud) {
                          setShowHud(false)
                        }
                        return topVisible
                      })
                    }
                  },
                }}
              >
                <LazyVStack
                  spacing={settings.readerContentSpacing}
                  scrollTargetLayout={true}
                >
                  {pageNumbers.map((pg) => {
                    const rv = reloadVersions[pg]
                    return (
                      <VStack key={pg} frame={{ maxWidth: "infinity" }}>
                        <VerticalReaderPage
                          prefetcher={prefetcher}
                          gid={gallery.gid}
                          pageIndex={pg}
                          screenWidth={screenWidth}
                          isNearCurrent={Math.abs(pg - currentPage) <= 3}
                          reloadVersion={rv?.version ?? 0}
                          useNlReload={rv?.nl ?? false}
                          onToggleHud={handleToggleHud}
                          onFailedChange={handleFailedChange}
                        />
                      </VStack>
                    )
                  })}
                </LazyVStack>
              </ScrollView>
            )
          }}
        </ScrollViewReader>
      ) : (
        <TabView
          key={`pager-${readingMode}-${settings.dualPageExceptCover ? "cov" : "nocov"}-${totalPages}`}
          tabIndex={currentSpreadIndex}
          onTabIndexChanged={(newSpreadIdx) => {
            if (
              typeof newSpreadIdx === "number" &&
              newSpreadIdx >= 0 &&
              newSpreadIdx < spreads.length
            ) {
              const targetPage = spreads[newSpreadIdx].primaryPage
              if (targetPage !== currentPage) {
                setCurrentPage(targetPage)
                if (settings.readerAutoHideHud) {
                  setShowHud(false)
                }
              }
            }
          }}
          tabViewStyle="pageNeverDisplayIndex"
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          ignoresSafeArea={true}
          scrollClipDisabled={true}
          scrollDisabled={isZoomed}
        >
          {spreads.map((spread) => (
            <VStack
              key={`spread-${spread.id}`}
              tag={spread.id}
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
              ignoresSafeArea={true}
            >
              <ZoomableReaderSpread
                prefetcher={prefetcher}
                gid={gallery.gid}
                pages={spread.pages}
                isActive={spread.id === currentSpreadIndex}
                reloadVersions={reloadVersions}
                onToggleHud={handleToggleHud}
                onZoomChange={handleZoomChange}
                onFailedChange={handleFailedChange}
              />
            </VStack>
          ))}
        </TabView>
      )}

      {/* 2. Liquid Glass Floating HUD (Top Bar + Bottom Scrubber/Thumbnails/Modes Dock) */}
      <ReaderHudOverlay
        visible={showHud}
        title={displayTitle}
        currentPage={currentPage}
        totalPages={totalPages}
        readingMode={readingMode}
        previews={previews}
        showCornerIndicator={settings.showPageIndicatorInReader}
        onBack={handleBack}
        onJumpToPage={handleJumpToPage}
        onChangeMode={handleChangeMode}
        onOpenSettings={() => setShowSettings(true)}
        onReloadCurrent={handleReloadCurrent}
        onRetryAllFailed={handleRetryAllFailed}
      />
    </ZStack>
  )
}
