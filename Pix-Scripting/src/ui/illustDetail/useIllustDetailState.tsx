import {
  Canvas,
  ImageRenderer,
  Navigation,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { useEffectiveIsDark } from "../Hooks"
import {
  addBookmark,
  bookmarkDetail,
  followDetail,
  followUser,
  illustrationDetail,
  removeBookmark,
  unfollowUser,
} from "../../api/pixiv"
import { session } from "../../api/session"
import { triggerHaptic } from "../../platform/haptics"
import { isScriptingPro } from "../../platform/pro"
import {
  downloadIllustToAlbum,
  exportIllustToZip,
  exportMangaToCbz,
  exportMangaToEpub,
  exportUgoiraToAlbum,
  exportUgoiraZip,
} from "../../downloader"
import {
  cachedFilePath,
  cardThumbUrlOf,
  imageUrlOf,
  loadImage,
  pageThumbUrlOf,
  prefetch,
  resolveIllustUnderlayUrl,
  seedIllustDetailFromCache,
} from "../../image/imageLoader"
import {
  extractIllustAmbientPalette,
  getCachedIllustAmbientPalette,
  type IllustAmbientPalette,
} from "../../image/colorExtractor"
import {
  getDetailImageQuality,
  getDownloadImageQuality,
  loadSettings,
  onSettingsChanged,
  type AmbientIntensity,
} from "../../store/settings"
import {
  getIllustContentBlockReason,
} from "../../store/contentFilter"
import {
  recordHistory,
  updateHistoryBookmark,
} from "../../store/history"
import {
  getEffectiveFollowState,
  getUserFollowRestrict,
  isUserFollowed,
  notifyUserFollowChanged,
  onUserFollowChanged,
  recordUserFollowed,
  type FollowRestrict,
} from "../../store/userFollow"
import {
  cacheIllust,
  getCachedIllust,
} from "../../store/illustCache"
import { getCachedIllustBookmark } from "../../store/bookmarkSync"
import { getSeriesByWorkID, recordWorkSeriesAssociation } from "../../store/seriesCache"
import { useAsyncGuard, useIllustBookmark, useLatest, useOpenBookmarkDetailListener, useOpenRelatedUsersListener } from "../Hooks"
import { renderAmbientBackground, recordActiveAmbientImageUrl, getLastActiveAmbientImageUrl } from "../ambient"
import type { PixivIllustration } from "../../types"
import { IllustGalleryView } from "../IllustGalleryView"
import { saveImageToPixivAlbum, withAlbumKeepAlive } from "../../downloader/photoAlbum"
import {
  detectLikelySourceLanguage,
  extractAndTranslateImageBubbles,
  extractImageBubbles,
  isImageTranslationSupportedByHost,
  isMeaningfulTranslation,
  isSystemTranslationAvailable,
  translateTextsLocally,
  type ExtractedImageBubble,
} from "../../translation/localTranslator"
import { drawOCROverlay } from "../../translation/ocrCanvas"
import type {
  IllustDetailActions,
  IllustDetailState,
  IllustPageTranslationState,
} from "./types"

declare const ShareSheet: any
declare const UIImage: any

const BLOCKED_BY_BLOCKLIST_MESSAGE = "该作品已被屏蔽（标签或作者在黑名单中）"
const BLOCKED_BY_RESTRICTION_MESSAGE = "该作品被内容显示设置过滤，暂时无法显示"

function getInitialIllustPalette(
  illust: PixivIllustration | null,
  isDark: boolean,
  intensity: AmbientIntensity,
  quality: "medium" | "large" | "original"
): IllustAmbientPalette | null {
  if (illust) {
    const candidates = [
      cardThumbUrlOf(illust),
      illust.image_urls?.medium,
      illust.image_urls?.square_medium,
      illust.image_urls?.large,
      imageUrlOf(illust, 0, quality),
    ]
    for (const u of candidates) {
      if (!u) continue
      const pal = getCachedIllustAmbientPalette(u, isDark, intensity)
      if (pal) return pal
    }
  }
  const fallbackUrl = getLastActiveAmbientImageUrl()
  if (fallbackUrl) {
    const fallbackPal = getCachedIllustAmbientPalette(fallbackUrl, isDark, intensity)
    if (fallbackPal) return fallbackPal
  }
  return null
}

export function useIllustDetailState(illustID: number): {
  state: IllustDetailState
  actions: IllustDetailActions
} {
  const isDark = useEffectiveIsDark()
  const [illust, setIllust] = useState<PixivIllustration | null>(() => {
    const cached = getCachedIllust(illustID)
    if (cached) {
      seedIllustDetailFromCache(cached, getDetailImageQuality())
    }
    return cached
  })
  const [ambientEnabled, setAmbientEnabled] = useState(
    () => loadSettings().ambientImmersion
  )
  const [ambientIntensity, setAmbientIntensity] = useState(
    () => loadSettings().ambientIntensity
  )
  const [ambientAlgorithm, setAmbientAlgorithm] = useState(
    () =>
      loadSettings().experimentalImmersion
        ? loadSettings().experimentalImmersionAlgorithm
        : loadSettings().ambientAlgorithm
  )
  const [ugoiraExportFormat, setUgoiraExportFormat] = useState(
    () => loadSettings().ugoiraExportFormat ?? "mp4"
  )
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
  const isAppleMusic = pageLayout === "appleMusic"
  const [ambientPalette, setAmbientPalette] = useState<IllustAmbientPalette | null>(() => {
    const settings = loadSettings()
    if (!settings.ambientImmersion) return null
    const initial = getCachedIllust(illustID)
    return getInitialIllustPalette(
      initial,
      isDark,
      settings.ambientIntensity,
      getDetailImageQuality(settings)
    )
  })
  const [loading, setLoading] = useState(() => !getCachedIllust(illustID))
  const [error, setError] = useState<string | null>(null)
  const [bookmarked, setBookmarked] = useIllustBookmark(
    illustID,
    getCachedIllust(illustID)?.is_bookmarked ?? false
  )
  const [bookmarkLoading, setBookmarkLoading] = useState(false)
  const [bookmarkLongPressLocked, setBookmarkLongPressLocked] = useState(false)
  const [showBookmarkDetail, setShowBookmarkDetail] = useState(false)
  useOpenBookmarkDetailListener("illust", illustID, () => {
    setShowBookmarkDetail(true)
  })
  const [followed, setFollowed] = useState(() => {
    const cachedUser = getCachedIllust(illustID)?.user
    if (cachedUser?.id != null) {
      return getEffectiveFollowState(cachedUser.id, cachedUser.is_followed ?? false).followed
    }
    return cachedUser?.is_followed ?? false
  })
  const [followRestrict, setFollowRestrict] = useState<FollowRestrict | null>(() => {
    const cachedUser = getCachedIllust(illustID)?.user
    if (cachedUser?.id != null) {
      return getEffectiveFollowState(cachedUser.id, cachedUser.is_followed ?? false).restrict
    }
    return null
  })
  const [followLoading, setFollowLoading] = useState(false)
  const [showRelatedUsers, setShowRelatedUsers] = useState(false)
  useOpenRelatedUsersListener(illust?.user?.id, () => {
    setShowRelatedUsers(true)
  })
  const [showComments, setShowComments] = useState(false)
  const [translateActive, setTranslateActive] = useState(false)
  const [translatePages, setTranslatePages] = useState<Record<number, IllustPageTranslationState>>({})
  const translatePagesRef = useRef<Record<number, IllustPageTranslationState>>({})
  translatePagesRef.current = translatePages
  const [translateOverlayVisible, setTranslateOverlayVisible] = useState(true)
  const [translateFontScale, setTranslateFontScale] = useState(1.0)
  const [savingTranslated, setSavingTranslated] = useState(false)
  const translateSeqRef = useRef(0)
  const translateAliveRef = useRef(true)
  const [quality, setQuality] = useState(() => getDetailImageQuality())
  const [mediaReady, setMediaReady] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const guard = useAsyncGuard()
  const illustRef = useLatest(illust)
  const errorRef = useLatest(error)
  // 同一实例只记录一次浏览（下拉刷新/重试不重复刷新 viewedAt）；换作品时重置
  const recordedIDRef = useRef<number | null>(null)

  useEffect(() => {
    const cached = getCachedIllust(illustID)
    if (cached && recordedIDRef.current !== cached.id) {
      recordedIDRef.current = cached.id
      recordHistory(cached)
    }
  }, [illustID])

  const cachedIllust = getCachedIllust(illustID)
  const currentIllust = illust ?? cachedIllust
  const rawSeries = currentIllust?.series ?? (currentIllust as any)?.illust_series
  const rawSeriesObj = Array.isArray(rawSeries) ? rawSeries[0] : rawSeries
  const associatedRef = getSeriesByWorkID(illustID, "manga")
  const resolvedSeriesID = rawSeriesObj?.id ?? associatedRef?.seriesID ?? null
  const resolvedSeriesTitle = rawSeriesObj?.title ?? associatedRef?.seriesTitle ?? null
  const resolvedEpisodeNumber = currentIllust?.episode_number ?? associatedRef?.episodeNumber ?? null

  if (currentIllust && resolvedSeriesID) {
    recordWorkSeriesAssociation(currentIllust.id, "manga", resolvedSeriesID, resolvedSeriesTitle, resolvedEpisodeNumber)
  }

  const pageCount = currentIllust ? Math.max(1, currentIllust.page_count || 1, currentIllust.meta_pages?.length || 1) : 1
  const pageURLs: (string | null)[] = []
  if (currentIllust) {
    for (let k = 0; k < pageCount; k++) {
      pageURLs.push(imageUrlOf(currentIllust, k, quality))
    }
  }

  const ambientPaletteRef = useLatest(ambientPalette)
  const handleMainImageLoaded = useCallback(() => {
    setMediaReady(true)
    if (!ambientPaletteRef.current && ambientEnabled) {
      const bigImageUrl = pageURLs[0]
      if (bigImageUrl) {
        const pal = getCachedIllustAmbientPalette(bigImageUrl, isDark, ambientIntensity)
        if (pal) {
          setAmbientPalette(pal)
        }
      }
    }
  }, [ambientEnabled, isDark, ambientIntensity, pageURLs])

  const pageAspect = useMemo(() => {
    if (!currentIllust) return 0.75
    if (currentIllust.width && currentIllust.height && currentIllust.width > 0 && currentIllust.height > 0) {
      return currentIllust.width / currentIllust.height
    }
    const underlay0 = resolveIllustUnderlayUrl(currentIllust, 0)
    if (underlay0) {
      const cached = cachedFilePath(underlay0)
      if (cached) {
        try {
          const img = UIImage.fromFile(cached)
          if (img && img.width > 0 && img.height > 0) {
            return img.width / img.height
          }
        } catch {}
      }
    }
    const thumb0 = pageThumbUrlOf(currentIllust, 0)
    if (thumb0) {
      const cached = cachedFilePath(thumb0)
      if (cached) {
        try {
          const img = UIImage.fromFile(cached)
          if (img && img.width > 0 && img.height > 0) {
            return img.width / img.height
          }
        } catch {}
      }
    }
    return 0.75
  }, [currentIllust?.id, currentIllust?.width, currentIllust?.height])

  async function load(clear = !illustRef.current) {
    const g = guard()
    if (clear) {
      setLoading(true)
      setError(null)
    }
    setMediaReady(false)
    try {
      const detail = await session.call((token) =>
        illustrationDetail(illustID, token)
      )
      if (!g.isCurrent()) return
      cacheIllust(detail)
      if (detail.user?.id) {
        recordUserFollowed(detail.user.id, detail.user.is_followed ?? false)
      }
      const settings = loadSettings()
      const isExempt =
        settings.exemptFilterForPersonal &&
        (detail.user?.is_followed === true ||
          (detail.user?.id != null && isUserFollowed(detail.user.id) === true) ||
          detail.is_bookmarked === true ||
          getCachedIllustBookmark(detail.id) === true ||
          followed ||
          bookmarked)
      const blockReason = getIllustContentBlockReason(detail, settings, undefined, {
        exemptRestrictions: isExempt,
      })
      if (blockReason !== null) {
        setIllust(null)
        setError(
          blockReason === "blocklist"
            ? BLOCKED_BY_BLOCKLIST_MESSAGE
            : BLOCKED_BY_RESTRICTION_MESSAGE
        )
        return
      }
      const existingCached = getCachedIllust(detail.id)
      if (
        existingCached?.meta_pages &&
        existingCached.meta_pages.length > 1 &&
        (!detail.meta_pages || detail.meta_pages.length <= 1)
      ) {
        detail.meta_pages = existingCached.meta_pages
        detail.page_count = existingCached.page_count
      }
      if (existingCached?.extra_preview_url && !detail.extra_preview_url) {
        detail.extra_preview_url = existingCached.extra_preview_url
      }
      if (quality === "large") {
        const currentHeroUrl =
          existingCached?.extra_preview_url && cachedFilePath(existingCached.extra_preview_url)
            ? existingCached.extra_preview_url
            : existingCached?.image_urls?.large && cachedFilePath(existingCached.image_urls.large)
              ? existingCached.image_urls.large
              : null
        if (currentHeroUrl) {
          detail.image_urls.large = currentHeroUrl
          if (detail.meta_pages && detail.meta_pages.length > 0 && detail.meta_pages[0]?.image_urls) {
            detail.meta_pages[0].image_urls.large = currentHeroUrl
          }
        }
      }
      seedIllustDetailFromCache(detail, quality)
      setIllust(detail)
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
      if (recordedIDRef.current !== detail.id) {
        recordedIDRef.current = detail.id
        recordHistory(detail)
      }
      const prefetchURLs: (string | null | undefined)[] = []
      const detailQuality = getDetailImageQuality()
      const total = Math.min(4, Math.max(1, detail.page_count || 1, detail.meta_pages?.length || 1))
      for (let k = 1; k < total; k++) {
        prefetchURLs.push(imageUrlOf(detail, k, detailQuality))
      }
      prefetch(prefetchURLs)
      session
        .call((token) => bookmarkDetail(illustID, token))
        .then((d) => {
          if (g.isCurrent()) setBookmarked(d.is_bookmarked)
        })
        .catch(() => {})
      if (detail.user.is_followed == null) {
        session
          .call((token) => followDetail(detail.user.id, token))
          .then((d) => {
            if (g.isCurrent()) setFollowed(d.is_followed)
          })
          .catch(() => {})
      }
    } catch (err: any) {
      if (g.isCurrent()) {
        if (!illustRef.current) {
          setError(err?.message ?? "加载失败")
        }
      }
    } finally {
      if (g.isCurrent()) setLoading(false)
    }
  }

  useEffect(() => {
    const cached = getCachedIllust(illustID)
    if (cached) {
      seedIllustDetailFromCache(cached, quality)
      load(false)
    } else {
      setIllust(null)
      load(true)
    }
    const timer = setTimeout(() => {
      setMediaReady(true)
    }, 1200)
    return () => clearTimeout(timer)
  }, [illustID])

  useEffect(() => {
    return onUserFollowChanged((changedUserID, nextFollowed, nextRestrict) => {
      if (changedUserID === illustRef.current?.user?.id) {
        setFollowed(nextFollowed)
        setFollowRestrict(nextFollowed ? (nextRestrict ?? "public") : null)
      }
    })
  }, [])

  useEffect(() => {
    if (!ambientEnabled) {
      setAmbientPalette(null)
      return
    }
    const current = illustRef.current
    const fallbackUrl = getLastActiveAmbientImageUrl()
    const candidates = [
      current ? cardThumbUrlOf(current) : null,
      current?.image_urls?.medium,
      current?.image_urls?.square_medium,
      current?.image_urls?.large,
      current ? imageUrlOf(current, 0, quality) : null,
      fallbackUrl,
    ].filter((u): u is string => Boolean(u))

    if (candidates.length === 0) {
      setAmbientPalette(null)
      return
    }

    let active = true
    for (const u of candidates) {
      const cached = getCachedIllustAmbientPalette(u, isDark, ambientIntensity)
      if (cached) {
        setAmbientPalette(cached)
        return
      }
    }
    const targetUrl = candidates[0]
    if (targetUrl) {
      void extractIllustAmbientPalette(targetUrl).then((result) => {
        if (!active || !result) return
        const modeObj = isDark ? result.dark : result.light
        setAmbientPalette(modeObj[ambientIntensity] ?? modeObj.medium)
      })
    }
    return () => {
      active = false
    }
  }, [illust?.id, quality, isDark, ambientEnabled, ambientIntensity])

  useEffect(() => {
    return onSettingsChanged(() => {
      const settings = loadSettings()
      setQuality(getDetailImageQuality(settings))
      setAmbientEnabled(settings.ambientImmersion)
      setAmbientIntensity(settings.ambientIntensity)
      setAmbientAlgorithm(
        settings.experimentalImmersion
          ? settings.experimentalImmersionAlgorithm
          : settings.ambientAlgorithm
      )
      setUgoiraExportFormat(settings.ugoiraExportFormat ?? "mp4")
      setQuickActionEnabled(settings.quickActionButtonEnabled)
      setQuickActionType(settings.quickActionButtonAction)
      setQuickActionPos(settings.quickActionButtonPosition)
      setPageLayout(settings.pageLayout)
      const current = illustRef.current
      if (current) {
        const isExempt =
          settings.exemptFilterForPersonal &&
          (current.user?.is_followed === true ||
            (current.user?.id != null && isUserFollowed(current.user.id) === true) ||
            current.is_bookmarked === true ||
            getCachedIllustBookmark(current.id) === true ||
            followed ||
            bookmarked)
        const blockReason = getIllustContentBlockReason(current, settings, undefined, {
          exemptRestrictions: isExempt,
        })
        if (blockReason !== null) {
          guard()
          setIllust(null)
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
    if (!currentIllust || bookmarkLoading) return
    triggerHaptic("medium")
    setBookmarkLoading(true)
    try {
      if (bookmarked) {
        await session.call((token) => removeBookmark(currentIllust.id, token))
        setBookmarked(false)
      } else {
        await session.call((token) =>
          addBookmark(currentIllust.id, "public", [], token)
        )
        setBookmarked(true)
      }
      updateHistoryBookmark(currentIllust.id, !bookmarked)
    } catch {
      // ignore
    } finally {
      setBookmarkLoading(false)
    }
  }

  async function bookmarkAndFollow() {
    if (!currentIllust || bookmarkLoading || followLoading) return
    setBookmarkLoading(true)
    try {
      if (!bookmarked) {
        await session.call((token) => addBookmark(currentIllust.id, "public", [], token))
        setBookmarked(true)
        updateHistoryBookmark(currentIllust.id, true)
      }
      if (!followed) {
        await session.call((token) => followUser(currentIllust.user.id, "public", token))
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

  async function handleDownloadUgoira() {
    if (!currentIllust || downloading) return
    triggerHaptic("light")
    setDownloading(true)
    try {
      const res = await exportUgoiraToAlbum(currentIllust)
      if (res.success) {
        triggerHaptic("success")
      }
    } finally {
      setDownloading(false)
    }
  }

  async function handleDownloadUgoiraZip() {
    if (!currentIllust || downloading) return
    triggerHaptic("light")
    setDownloading(true)
    try {
      const res = await exportUgoiraZip(currentIllust)
      if (res.success && res.savedPath) {
        triggerHaptic("success")
        await ShareSheet.present([res.savedPath])
      }
    } finally {
      setDownloading(false)
    }
  }

  async function handleDownloadIllustToAlbum() {
    if (!currentIllust || downloading) return
    triggerHaptic("light")
    setDownloading(true)
    const downloadQuality = getDownloadImageQuality()
    try {
      const ok = await downloadIllustToAlbum(currentIllust, downloadQuality)
      if (ok) {
        triggerHaptic("success")
      }
    } finally {
      setDownloading(false)
    }
  }

  async function handleDownloadIllustToZip() {
    if (!currentIllust || downloading) return
    triggerHaptic("light")
    setDownloading(true)
    const downloadQuality = getDownloadImageQuality()
    try {
      const urls: string[] = []
      for (let i = 0; i < pageCount; i++) {
        const url = imageUrlOf(currentIllust, i, downloadQuality) ?? pageURLs[i]
        if (url) urls.push(url)
      }
      const res = await exportIllustToZip({
        illust: currentIllust,
        imageUrls: urls,
      })
      if (res.success && res.path) {
        triggerHaptic("success")
        await ShareSheet.present([res.path])
      }
    } finally {
      setDownloading(false)
    }
  }

  async function handleDownloadManga(format: "cbz" | "epub") {
    if (!currentIllust || downloading) return
    triggerHaptic("light")
    setDownloading(true)
    const downloadQuality = getDownloadImageQuality()
    try {
      const pages: { pageIndex: number; url: string }[] = []
      for (let i = 0; i < pageCount; i++) {
        const url = imageUrlOf(currentIllust, i, downloadQuality) ?? pageURLs[i]
        if (url) pages.push({ pageIndex: i + 1, url })
      }

      let filePath: string | null = null
      const isR18 = (currentIllust.x_restrict ?? 0) > 0 || currentIllust.tags?.some((t) => /r-?18/i.test(t.name))
      if (format === "cbz") {
        const res = await exportMangaToCbz({
          id: currentIllust.id,
          title: currentIllust.title,
          author: currentIllust.user?.name || "Unknown",
          authorId: currentIllust.user?.id,
          seriesTitle: resolvedSeriesTitle ?? undefined,
          description: currentIllust.caption,
          tags: currentIllust.tags?.map((t) => t.name),
          createdDate: currentIllust.create_date,
          isR18,
          pages,
        })
        filePath = res.success ? (res.path ?? null) : null
      } else {
        const res = await exportMangaToEpub({
          id: currentIllust.id,
          title: currentIllust.title,
          author: currentIllust.user?.name || "Unknown",
          authorId: currentIllust.user?.id,
          seriesTitle: resolvedSeriesTitle ?? undefined,
          description: currentIllust.caption,
          tags: currentIllust.tags?.map((t) => t.name),
          createdDate: currentIllust.create_date,
          isR18,
          pages,
        })
        filePath = res.success ? (res.path ?? null) : null
      }

      if (filePath) {
        triggerHaptic("success")
        await ShareSheet.present([filePath])
      }
    } finally {
      setDownloading(false)
    }
  }

  async function followWithVisibility(restrict: "public" | "private") {
    if (!currentIllust || followLoading) return
    triggerHaptic("medium")
    setFollowLoading(true)
    try {
      await session.call((token) => followUser(currentIllust.user.id, restrict, token))
      setFollowed(true)
      setFollowRestrict(restrict)
      notifyUserFollowChanged(currentIllust.user.id, true, restrict)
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
    if (!currentIllust || followLoading) return
    if (!followed) {
      triggerHaptic("light")
      setFollowLoading(true)
      try {
        await session.call((token) => followUser(currentIllust.user.id, "public", token))
        setFollowed(true)
        setFollowRestrict("public")
        notifyUserFollowChanged(currentIllust.user.id, true, "public")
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
      await session.call((token) => unfollowUser(currentIllust.user.id, token))
      setFollowed(false)
      setFollowRestrict(null)
      notifyUserFollowChanged(currentIllust.user.id, false)
    } catch {
      // ignore
    } finally {
      setFollowLoading(false)
    }
  }

  async function shareIllust() {
    if (!currentIllust) return
    triggerHaptic("selection")
    await ShareSheet.present([`https://www.pixiv.net/artworks/${currentIllust.id}`])
  }

  function openGallery(pageIndex = 0) {
    if (!currentIllust || currentIllust.type === "ugoira") return
    void Navigation.present({
      element: <IllustGalleryView illust={currentIllust} initialPageIndex={pageIndex} />,
      modalPresentationStyle: "fullScreen",
    })
  }

  const ambientBackgroundNode =
    ambientEnabled && ambientPalette
      ? renderAmbientBackground({
          ambientPalette,
          ambientAlgorithm,
          isDark,
          ambientIntensity,
          active: true,
        })
      : null

  useEffect(() => {
    translateAliveRef.current = true
    return () => {
      translateAliveRef.current = false
      translateSeqRef.current++
    }
  }, [])

  useEffect(() => {
    translateSeqRef.current++
    setTranslateActive(false)
    setTranslatePages({})
    setTranslateOverlayVisible(true)
    setTranslateFontScale(1.0)
    setSavingTranslated(false)
  }, [illustID])

  const resolveOCRImageFile = useCallback(async (cur: PixivIllustration, pageIndex: number): Promise<string | null> => {
    const originalUrl = imageUrlOf(cur, pageIndex, "original")
    const largeUrl = imageUrlOf(cur, pageIndex, "large")
    const displayUrl = imageUrlOf(cur, pageIndex, quality)
    const candidates = Array.from(
      new Set(
        [
          originalUrl && cachedFilePath(originalUrl) ? originalUrl : null,
          quality === "original" ? originalUrl : null,
          largeUrl,
          originalUrl,
          displayUrl,
        ].filter((u): u is string => Boolean(u))
      )
    )
    for (const url of candidates) {
      const cached = cachedFilePath(url)
      if (cached) return cached
      try {
        const loaded = await loadImage(url, -4500 + pageIndex)
        if (loaded) return loaded
      } catch {}
    }
    return null
  }, [quality])

  const translatePage = useCallback(async (pageIndex: number, force = false) => {
    const cur = illustRef.current
    if (!cur || cur.type === "ugoira") return
    const total = Math.max(1, cur.page_count || 1, cur.meta_pages?.length || 1)
    const existing = translatePagesRef.current[pageIndex]
    if (!force && existing?.done) return
    if (existing?.loading) return

    if (!isScriptingPro()) {
      setTranslatePages((prev) => ({
        ...prev,
        [pageIndex]: {
          ...prev[pageIndex],
          loading: false,
          error: "翻译需要 Scripting PRO 会员",
        },
      }))
      return
    }

    if (!isSystemTranslationAvailable()) {
      setTranslatePages((prev) => ({
        ...prev,
        [pageIndex]: {
          ...prev[pageIndex],
          loading: false,
          error: "当前环境暂不支持翻译",
        },
      }))
      return
    }

    const runSeq = translateSeqRef.current
    const isCancelled = () => !translateAliveRef.current || translateSeqRef.current !== runSeq

    setTranslatePages((prev) => ({
      ...prev,
      [pageIndex]: {
        ...prev[pageIndex],
        loading: true,
        error: null,
      },
    }))

    try {
      const filePath = await resolveOCRImageFile(cur, pageIndex)
      if (isCancelled()) return
      if (!filePath) throw new Error("图片加载失败，点击重试")

      const bubbles = await extractAndTranslateImageBubbles(filePath, {
        isCancelled,
      })
      if (isCancelled()) return

      if (bubbles.length === 0) {
        setTranslatePages((prev) => ({
          ...prev,
          [pageIndex]: {
            ...prev[pageIndex],
            filePath,
            bubbles: [],
            done: true,
            loading: false,
            error: total <= 1 ? "未在图片中识别到文字" : null,
          },
        }))
        return
      }

      setTranslatePages((prev) => ({
        ...prev,
        [pageIndex]: {
          filePath,
          bubbles,
          done: true,
          loading: false,
          error: null,
          hiddenBubbleIndices: [],
        },
      }))
      triggerHaptic("success")
    } catch (e: any) {
      if (isCancelled()) return
      setTranslatePages((prev) => ({
        ...prev,
        [pageIndex]: {
          ...prev[pageIndex],
          loading: false,
          error: e?.message || "翻译失败，点击重试",
        },
      }))
    }
  }, [resolveOCRImageFile])

  const translateAllPages = useCallback(async (forceAll = false) => {
    const cur = illustRef.current
    if (!cur || cur.type === "ugoira") return
    const total = Math.max(1, cur.page_count || 1, cur.meta_pages?.length || 1)
    if (total === 1) {
      await translatePage(0, forceAll)
      return
    }

    if (!isScriptingPro()) {
      setTranslatePages((prev) => ({
        ...prev,
        0: {
          ...prev[0],
          loading: false,
          error: "翻译需要 Scripting PRO 会员",
        },
      }))
      return
    }

    if (!isSystemTranslationAvailable()) {
      setTranslatePages((prev) => ({
        ...prev,
        0: {
          ...prev[0],
          loading: false,
          error: "当前环境暂不支持翻译",
        },
      }))
      return
    }

    const targetIndices: number[] = []
    for (let i = 0; i < total; i++) {
      const existing = translatePagesRef.current[i]
      if (forceAll || !existing?.done || existing.error) {
        targetIndices.push(i)
      }
    }
    if (targetIndices.length === 0) return

    const runSeq = ++translateSeqRef.current
    const isCancelled = () => !translateAliveRef.current || translateSeqRef.current !== runSeq

    setTranslatePages((prev) => {
      const next: Record<number, IllustPageTranslationState> = { ...prev }
      for (const idx of targetIndices) {
        next[idx] = {
          ...next[idx],
          loading: true,
          error: null,
        }
      }
      return next
    })

    const groups: number[][] = []
    if (targetIndices.length <= 8) {
      groups.push(targetIndices)
    } else {
      groups.push(targetIndices.slice(0, 4))
      for (let start = 4; start < targetIndices.length; start += 6) {
        groups.push(targetIndices.slice(start, start + 6))
      }
    }

    let sharedSource: string | undefined
    let anyTranslated = false

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      if (isCancelled()) return
      const group = groups[gIdx]
      const extractedPages: Array<{
        pageIndex: number
        filePath: string
        bubbles: ExtractedImageBubble[]
      }> = []

      for (const pageIndex of group) {
        if (isCancelled()) return
        try {
          const filePath = await resolveOCRImageFile(cur, pageIndex)
          if (isCancelled()) return
          if (!filePath) {
            setTranslatePages((prev) => ({
              ...prev,
              [pageIndex]: {
                ...prev[pageIndex],
                loading: false,
                error: "图片加载失败，点击重试",
              },
            }))
            continue
          }

          const extracted = await extractImageBubbles(filePath, { isCancelled })
          if (isCancelled()) return

          if (extracted.length === 0) {
            setTranslatePages((prev) => ({
              ...prev,
              [pageIndex]: {
                ...prev[pageIndex],
                filePath,
                bubbles: [],
                done: true,
                loading: false,
                error: null,
              },
            }))
            continue
          }

          extractedPages.push({ pageIndex, filePath, bubbles: extracted })
        } catch (e: any) {
          if (isCancelled()) return
          setTranslatePages((prev) => ({
            ...prev,
            [pageIndex]: {
              ...prev[pageIndex],
              loading: false,
              error: e?.message || "文字识别失败，点击重试",
            },
          }))
        }
      }

      if (extractedPages.length === 0 || isCancelled()) continue

      const allOriginals: string[] = []
      const pageRanges: Array<{ pageIndex: number; filePath: string; bubbles: ExtractedImageBubble[]; offset: number }> = []
      for (const p of extractedPages) {
        pageRanges.push({ ...p, offset: allOriginals.length })
        for (const b of p.bubbles) {
          allOriginals.push(b.original)
        }
      }

      if (!sharedSource) {
        sharedSource = detectLikelySourceLanguage(allOriginals.join("\n").slice(0, 6000))
      }

      try {
        if (gIdx > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(() => resolve(), 180)
          })
          if (isCancelled()) return
        }
        const translatedAll = await translateTextsLocally(allOriginals, {
          source: sharedSource,
          isCancelled,
        })
        if (isCancelled()) return

        setTranslatePages((prev) => {
          const next: Record<number, IllustPageTranslationState> = { ...prev }
          for (const range of pageRanges) {
            const mergedBubbles = []
            for (let j = 0; j < range.bubbles.length; j++) {
              const b = range.bubbles[j]
              const tr = translatedAll[range.offset + j] || ""
              if (!isMeaningfulTranslation(b.original, tr)) continue
              mergedBubbles.push({
                box_2d: b.box_2d,
                textRect: b.textRect,
                lineHeightNorm: b.lineHeightNorm,
                fillMode: b.fillMode,
                fillColor: b.fillColor,
                textColor: b.textColor,
                original: b.original,
                translation: tr.trim(),
              })
            }
            next[range.pageIndex] = {
              filePath: range.filePath,
              bubbles: mergedBubbles,
              done: true,
              loading: false,
              error: null,
              hiddenBubbleIndices: [],
            }
          }
          return next
        })
        anyTranslated = true
      } catch (e: any) {
        if (isCancelled()) return
        const msg = e?.message || "翻译失败，点击重试"
        setTranslatePages((prev) => {
          const next: Record<number, IllustPageTranslationState> = { ...prev }
          for (const range of pageRanges) {
            next[range.pageIndex] = {
              ...next[range.pageIndex],
              filePath: range.filePath,
              loading: false,
              error: msg,
            }
          }
          return next
        })
      }
    }

    if (anyTranslated && !isCancelled()) {
      triggerHaptic("success")
    }
  }, [resolveOCRImageFile, translatePage])

  const startTranslation = useCallback(() => {
    if (!isImageTranslationSupportedByHost()) {
      try {
        void Dialog.alert({
          title: "需要更新 Scripting",
          message: "图片翻译需要 Scripting 3.3.0 (84) 及以上版本。",
        })
      } catch {}
      return
    }
    if (!isScriptingPro()) {
      try {
        void Dialog.alert({
          title: "需要 Scripting PRO",
          message: "翻译需要 Scripting PRO 会员。",
        })
      } catch {}
      return
    }
    triggerHaptic("light")
    setTranslateActive(true)
    setTranslateOverlayVisible(true)
    void translateAllPages(false)
  }, [translateAllPages])

  const exitTranslation = useCallback(() => {
    triggerHaptic("light")
    translateSeqRef.current++
    setTranslatePages((prev) => {
      const next: Record<number, IllustPageTranslationState> = {}
      for (const [k, v] of Object.entries(prev)) {
        next[Number(k)] = v?.loading ? { ...v, loading: false } : v
      }
      return next
    })
    setTranslateActive(false)
  }, [])

  const toggleTranslateOverlay = useCallback(() => {
    triggerHaptic("selection")
    setTranslateOverlayVisible((prev) => {
      const next = !prev
      if (next) {
        setTranslatePages((pages) => {
          let changed = false
          const updated: Record<number, IllustPageTranslationState> = { ...pages }
          for (const key of Object.keys(updated)) {
            const idx = Number(key)
            if (updated[idx]?.hiddenBubbleIndices?.length) {
              updated[idx] = { ...updated[idx], hiddenBubbleIndices: [] }
              changed = true
            }
          }
          return changed ? updated : pages
        })
      }
      return next
    })
  }, [])

  const adjustTranslateFontScale = useCallback((delta: number) => {
    triggerHaptic("selection")
    setTranslateFontScale((prev) => Math.max(0.7, Math.min(1.5, Number((prev + delta).toFixed(2)))))
  }, [])

  const toggleBubbleVisibility = useCallback((pageIndex: number, bubbleIndex: number) => {
    triggerHaptic("selection")
    setTranslatePages((prev) => {
      const target = prev[pageIndex]
      if (!target) return prev
      const currentHidden = target.hiddenBubbleIndices || []
      const exists = currentHidden.includes(bubbleIndex)
      const nextHidden = exists
        ? currentHidden.filter((i) => i !== bubbleIndex)
        : [...currentHidden, bubbleIndex]
      return {
        ...prev,
        [pageIndex]: {
          ...target,
          hiddenBubbleIndices: nextHidden,
        },
      }
    })
  }, [])

  const saveTranslatedImagesToAlbum = useCallback(async () => {
    const cur = illustRef.current
    if (!cur || savingTranslated) return
    setSavingTranslated(true)
    try {
      let savedCount = 0
      const downloadQuality = getDownloadImageQuality()
      const total = Math.max(1, cur.page_count || 1, cur.meta_pages?.length || 1)
      await withAlbumKeepAlive(async () => {
        for (let idx = 0; idx < total; idx++) {
          const pageState = translatePagesRef.current[idx]
          if (!pageState?.bubbles?.length) continue

          const downloadUrl =
            imageUrlOf(cur, idx, downloadQuality) ??
            imageUrlOf(cur, idx, "original") ??
            imageUrlOf(cur, idx, "large")
          let targetFilePath = downloadUrl ? cachedFilePath(downloadUrl) : null
          if (!targetFilePath && downloadUrl) {
            try {
              targetFilePath = await loadImage(downloadUrl)
            } catch {}
          }
          if (!targetFilePath) {
            targetFilePath = pageState.filePath || null
          }
          if (!targetFilePath) continue

          const hiddenSet = new Set(pageState.hiddenBubbleIndices || [])
          let imageToSave: Data | string | null = null
          if (translateOverlayVisible && pageState.bubbles.length > 0) {
            try {
              const img = UIImage.fromFile(targetFilePath)
              const imgW = img?.width && img.width > 0 ? img.width : (cur.width || 1200)
              const imgH = img?.height && img.height > 0 ? img.height : (cur.height || 1600)
              const canvasElement = (
                <Canvas
                  frame={{ width: imgW, height: imgH }}
                  draw={(ctx, size) => {
                    drawOCROverlay(
                      ctx,
                      size,
                      targetFilePath!,
                      pageState.bubbles!,
                      translateOverlayVisible,
                      hiddenSet,
                      translateFontScale
                    )
                  }}
                />
              )
              const jpegData = await ImageRenderer.toJPEGData(canvasElement, {
                scale: 1,
                compressionQuality: 0.98,
              })
              if (jpegData) {
                imageToSave = jpegData
              }
            } catch {}
          }
          if (!imageToSave) {
            imageToSave = targetFilePath
          }

          if (imageToSave) {
            const ok = await saveImageToPixivAlbum(imageToSave, `${cur.id}_p${idx}_translated.jpg`)
            if (ok) savedCount++
          }
        }
      })
      if (savedCount > 0) {
        triggerHaptic("success")
      }
    } finally {
      setSavingTranslated(false)
    }
  }, [savingTranslated, translateOverlayVisible, translateFontScale])

  const state: IllustDetailState = {
    illustID,
    illust,
    loading,
    error,
    isDark,
    ambientEnabled,
    ambientPalette,
    ambientBackgroundNode,
    pageLayout,
    isAppleMusic,
    bookmarked,
    bookmarkLoading,
    bookmarkLongPressLocked,
    showBookmarkDetail,
    followed,
    followRestrict,
    followLoading,
    showRelatedUsers,
    showComments,
    translateActive,
    translatePages,
    translateOverlayVisible,
    translateFontScale,
    savingTranslated,
    quality,
    mediaReady,
    downloading,
    ugoiraExportFormat,
    quickActionEnabled,
    quickActionType,
    quickActionPos,
    resolvedSeriesID,
    resolvedSeriesTitle,
    resolvedEpisodeNumber,
    pageCount,
    pageURLs,
    pageAspect,
  }

  const incrementCommentCount = useCallback(() => {
    setIllust((prev) => {
      if (!prev) return prev
      const updated = {
        ...prev,
        total_comments: (prev.total_comments ?? 0) + 1,
      }
      illustRef.current = updated
      return updated
    })
  }, [])

  const actions: IllustDetailActions = {
    load,
    toggleBookmark,
    bookmarkAndFollow,
    handleBookmarkLongPress,
    handleDownloadUgoira,
    handleDownloadUgoiraZip,
    handleDownloadIllustToAlbum,
    handleDownloadIllustToZip,
    handleDownloadManga,
    followWithVisibility,
    toggleFollow,
    shareIllust,
    openGallery,
    handleMainImageLoaded,
    setBookmarkLongPressLocked,
    setShowBookmarkDetail,
    setShowComments,
    startTranslation,
    exitTranslation,
    translatePage,
    translateAllPages,
    toggleTranslateOverlay,
    adjustTranslateFontScale,
    toggleBubbleVisibility,
    saveTranslatedImagesToAlbum,
    setShowRelatedUsers,
    setBookmarked,
    incrementCommentCount,
  }

  useEffect(() => {
    const heroUrl = pageURLs[0]
    if (ambientEnabled && ambientPalette && heroUrl) {
      recordActiveAmbientImageUrl(heroUrl)
    }
  }, [ambientEnabled, ambientPalette, pageURLs[0]])

  return { state, actions }
}
