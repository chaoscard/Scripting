import {
  Button,
  HStack,
  Image,
  ScrollView,
  Text,
  VStack,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import {
  addGalleryToFavorites,
  fetchGalleryDetail,
  fetchGalleryPreviews,
  formatEhError,
  postGalleryComment,
  rateGallery,
  removeGalleryFromFavorites,
  voteGalleryComment,
} from "../../api"
import {
  deleteGalleryDownload,
  pauseGalleryDownload,
  resumeGalleryDownload,
  startGalleryDownload,
} from "../../downloader"
import { triggerHaptic } from "../../platform/haptics"
import {
  getFavoriteFolderName,
  recordGalleryVisit,
  useDownloadTask,
  useReadingProgress,
  useSettings,
} from "../../store/appStore"
import {
  getDisplayTitle,
  groupTagsByNamespace,
  type Gallery,
  type GalleryDetail,
  type GalleryDetailViewProps,
  type GalleryPreviewItem,
} from "../../types"
import { ErrorBanner, ErrorStateView, LoadingView } from "../components"
import { GalleryReaderView } from "../reader"
import {
  SPACING,
  unifiedTopBar,
} from "../theme"
import { DetailActionBar } from "./DetailActionBar"
import { DetailCommentsSection } from "./DetailCommentsSection"
import { DetailHeroHeader } from "./DetailHeroHeader"
import { DetailMetaStrip } from "./DetailMetaStrip"
import { DetailPreviewsSection } from "./DetailPreviewsSection"
import { DetailTagsSection } from "./DetailTagsSection"
import { GalleryInfoSheet } from "./GalleryInfoSheet"

function mergePreviews(
  existing: GalleryPreviewItem[],
  incoming: GalleryPreviewItem[]
): GalleryPreviewItem[] {
  const map = new Map<number, GalleryPreviewItem>()
  for (const item of existing) map.set(item.pageIndex, item)
  for (const item of incoming) map.set(item.pageIndex, item)
  return Array.from(map.values()).sort((a, b) => a.pageIndex - b.pageIndex)
}

function buildSimilarQuery(title: string): string {
  // Strip bracketed metadata tags like [Artist] or (C103) to search core gallery title (EhPanda trimmedTitle behavior)
  const stripped = title
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return stripped || title
}

export function GalleryDetailView(props: GalleryDetailViewProps) {
  const { gallery, onTagTap, onUploaderTap, onOpenReader } = props
  const [settings, patchSettings] = useSettings()
  const progress = useReadingProgress(gallery.gid)
  const downloadTask = useDownloadTask(gallery.gid)

  const [detail, setDetail] = useState<GalleryDetail | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [localPreferJpn, setLocalPreferJpn] = useState<boolean>(
    settings.displayJapaneseTitle
  )
  const [loadingPreviewPage, setLoadingPreviewPage] = useState<number | null>(null)
  const [isMutatingFavorite, setIsMutatingFavorite] = useState<boolean>(false)
  const [isSubmittingRating, setIsSubmittingRating] = useState<boolean>(false)
  const [isPostingComment, setIsPostingComment] = useState<boolean>(false)
  const [votingCommentId, setVotingCommentId] = useState<string | null>(null)
  const [showInfoSheet, setShowInfoSheet] = useState<boolean>(false)

  // Internal fullScreenCover reader state when caller does not supply onOpenReader
  const [internalReaderPage, setInternalReaderPage] = useState<number | null>(null)

  useEffect(() => {
    setLocalPreferJpn(settings.displayJapaneseTitle)
  }, [settings.displayJapaneseTitle])

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      setBannerError(null)
      try {
        const fetched = await fetchGalleryDetail(gallery.gid, gallery.token, {
          host: settings.host,
          showAllComments: true,
        })
        setDetail(fetched)
        const mergedGallery: Gallery = {
          ...gallery,
          title: fetched.title || gallery.title,
          jpnTitle: fetched.jpnTitle ?? gallery.jpnTitle,
          coverUrl: fetched.coverUrl ?? gallery.coverUrl,
          pageCount: fetched.pageCount || gallery.pageCount,
          rating: fetched.rating || gallery.rating,
          uploader: fetched.uploader || gallery.uploader,
          language: fetched.language ?? gallery.language,
        }
        recordGalleryVisit(mergedGallery)
      } catch (err: any) {
        const msg = formatEhError(err)
        if (detail) {
          setBannerError(msg)
        } else {
          setError(msg)
        }
      } finally {
        setLoading(false)
      }
    },
    [gallery, settings.host]
  )

  useEffect(() => {
    recordGalleryVisit(gallery)
    void loadDetail(false)
  }, [gallery.gid, gallery.token, settings.host])

  const effectiveGallery: Gallery = useMemo(() => {
    if (!detail) return gallery
    return {
      ...gallery,
      title: detail.title || gallery.title,
      jpnTitle: detail.jpnTitle ?? gallery.jpnTitle,
      category: detail.category || gallery.category,
      uploader: detail.uploader || gallery.uploader,
      rating: detail.rating,
      pageCount: detail.pageCount || gallery.pageCount,
      postedDate: detail.postedDate || gallery.postedDate,
      coverUrl: detail.coverUrl ?? gallery.coverUrl,
      galleryUrl: detail.galleryUrl || gallery.galleryUrl,
      language: detail.language ?? gallery.language,
      favoriteIndex: detail.favoriteIndex ?? gallery.favoriteIndex,
      favoriteName: detail.favoriteName ?? gallery.favoriteName,
    }
  }, [gallery, detail])

  const openReaderAt = useCallback(
    (page?: number) => {
      if (onOpenReader) {
        onOpenReader(effectiveGallery, page)
      } else {
        setInternalReaderPage(page ?? progress?.currentPage ?? 1)
      }
    },
    [onOpenReader, effectiveGallery, progress?.currentPage]
  )

  const handleLoadPreviewPage = useCallback(
    async (previewPage: number) => {
      if (loadingPreviewPage !== null) return
      setLoadingPreviewPage(previewPage)
      setBannerError(null)
      try {
        const items = await fetchGalleryPreviews(
          gallery.gid,
          gallery.token,
          previewPage,
          { host: settings.host }
        )
        setDetail((prev) => {
          if (!prev) return prev
          const loaded = prev.loadedPreviewPages.includes(previewPage)
            ? prev.loadedPreviewPages
            : [...prev.loadedPreviewPages, previewPage].sort((a, b) => a - b)
          return {
            ...prev,
            previews: mergePreviews(prev.previews, items),
            loadedPreviewPages: loaded,
          }
        })
      } catch (err: any) {
        setBannerError(formatEhError(err))
      } finally {
        setLoadingPreviewPage(null)
      }
    },
    [gallery.gid, gallery.token, settings.host, loadingPreviewPage]
  )

  const handleFavor = useCallback(
    async (folderIndex: number) => {
      if (isMutatingFavorite) return
      setIsMutatingFavorite(true)
      setBannerError(null)
      try {
        await addGalleryToFavorites(
          gallery.gid,
          gallery.token,
          folderIndex,
          "",
          settings.host
        )
        triggerHaptic("success")
        const folderName = getFavoriteFolderName(folderIndex)
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                isFavorited: true,
                favoriteIndex: folderIndex,
                favoriteName: folderName,
                favoritedCount: prev.isFavorited
                  ? prev.favoritedCount
                  : prev.favoritedCount + 1,
              }
            : prev
        )
      } catch (err: any) {
        triggerHaptic("error")
        setBannerError(formatEhError(err))
      } finally {
        setIsMutatingFavorite(false)
      }
    },
    [gallery.gid, gallery.token, settings.host, isMutatingFavorite]
  )

  const handleUnfavor = useCallback(async () => {
    if (isMutatingFavorite) return
    setIsMutatingFavorite(true)
    setBannerError(null)
    try {
      await removeGalleryFromFavorites(gallery.gid, settings.host)
      triggerHaptic("success")
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              isFavorited: false,
              favoriteIndex: null,
              favoriteName: null,
              favoritedCount: Math.max(0, prev.favoritedCount - 1),
            }
          : prev
      )
    } catch (err: any) {
      triggerHaptic("error")
      setBannerError(formatEhError(err))
    } finally {
      setIsMutatingFavorite(false)
    }
  }, [gallery.gid, settings.host, isMutatingFavorite])

  const handleSubmitRating = useCallback(
    async (rating: number) => {
      if (!detail?.apiKey) {
        setBannerError("当前画廊未提供评分密钥，请确认已登录并下拉刷新。")
        return
      }
      setIsSubmittingRating(true)
      setBannerError(null)
      try {
        const res = await rateGallery({
          gid: gallery.gid,
          token: gallery.token,
          rating,
          apiKey: detail.apiKey,
          apiUid: detail.apiUid,
          host: settings.host,
        })
        triggerHaptic("success")
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                userRating: rating,
                rating: res.ratingAvg ?? prev.rating,
                ratingCount: res.ratingCount ?? prev.ratingCount,
              }
            : prev
        )
      } catch (err: any) {
        triggerHaptic("error")
        setBannerError(formatEhError(err))
      } finally {
        setIsSubmittingRating(false)
      }
    },
    [detail?.apiKey, detail?.apiUid, gallery.gid, gallery.token, settings.host]
  )

  const handlePostComment = useCallback(
    async (content: string): Promise<boolean> => {
      setIsPostingComment(true)
      setBannerError(null)
      try {
        await postGalleryComment(gallery.gid, gallery.token, content, settings.host)
        triggerHaptic("success")
        await loadDetail(true)
        return true
      } catch (err: any) {
        triggerHaptic("error")
        setBannerError(formatEhError(err))
        return false
      } finally {
        setIsPostingComment(false)
      }
    },
    [gallery.gid, gallery.token, settings.host, loadDetail]
  )

  const handleVoteComment = useCallback(
    async (commentId: string, vote: 1 | -1) => {
      if (!detail?.apiKey || votingCommentId) return
      setVotingCommentId(commentId)
      setBannerError(null)
      try {
        const res = await voteGalleryComment({
          gid: gallery.gid,
          token: gallery.token,
          commentId,
          vote,
          apiKey: detail.apiKey,
          apiUid: detail.apiUid,
          host: settings.host,
        })
        triggerHaptic("success")
        setDetail((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            comments: prev.comments.map((c) => {
              if (c.id !== commentId) return c
              const formattedScore =
                res.score > 0 ? `+${res.score}` : String(res.score)
              return {
                ...c,
                score: formattedScore,
                votedUp: res.vote === 1,
                votedDown: res.vote === -1,
              }
            }),
          }
        })
      } catch (err: any) {
        triggerHaptic("error")
        setBannerError(formatEhError(err))
      } finally {
        setVotingCommentId(null)
      }
    },
    [detail?.apiKey, detail?.apiUid, gallery.gid, gallery.token, settings.host, votingCommentId]
  )

  const handleShare = useCallback(() => {
    void ShareSheet.present([effectiveGallery.galleryUrl])
  }, [effectiveGallery.galleryUrl])

  const handleOpenBrowser = useCallback(() => {
    void Safari.present(effectiveGallery.galleryUrl, false)
  }, [effectiveGallery.galleryUrl])

  const tagGroups = useMemo(() => {
    if (detail && detail.tagGroups.length > 0) return detail.tagGroups
    if (gallery.tags && gallery.tags.length > 0) {
      return groupTagsByNamespace(gallery.tags)
    }
    return []
  }, [detail, gallery.tags])

  const navTitle = getDisplayTitle(effectiveGallery, localPreferJpn)
  const topBar = unifiedTopBar()

  if (!onOpenReader && internalReaderPage !== null) {
    return (
      <GalleryReaderView
        gallery={effectiveGallery}
        initialPage={internalReaderPage}
        onDismiss={() => setInternalReaderPage(null)}
      />
    )
  }

  return (
    <ScrollView
      navigationTitle={navTitle}
      navigationBarTitleDisplayMode="inline"
      toolbarBackground={topBar.toolbarBackground}
      toolbarBackgroundVisibility={topBar.toolbarBackgroundVisibility}
      scrollEdgeEffectStyle={topBar.scrollEdgeEffectStyle}
      scrollEdgeEffectHidden={topBar.scrollEdgeEffectHidden}
      scrollIndicator="hidden"
      refreshable={async () => {
        await loadDetail(true)
      }}
      toolbar={{
        topBarTrailing: (
          <HStack spacing={12} alignment="center">
            <Button
              buttonStyle="plain"
              action={() => {
                triggerHaptic("light")
                handleShare()
              }}
            >
              <Image systemName="square.and.arrow.up" font="body" />
            </Button>
            <Button
              buttonStyle="plain"
              action={() => {
                triggerHaptic("light")
                setShowInfoSheet(true)
              }}
            >
              <Image systemName="info.circle" font="body" />
            </Button>
          </HStack>
        ),
      }}
      sheet={{
        isPresented: showInfoSheet,
        onChanged: setShowInfoSheet,
        content: (
          <GalleryInfoSheet
            gallery={effectiveGallery}
            detail={detail}
            onClose={() => setShowInfoSheet(false)}
          />
        ),
      }}
    >
      <VStack
        alignment="leading"
        spacing={SPACING.lg}
        padding={{ horizontal: SPACING.md, top: SPACING.sm, bottom: 96 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {/* Blurred Cover Backdrop + Liquid Glass Hero Header */}
        <DetailHeroHeader
          gallery={effectiveGallery}
          detail={detail}
          host={settings.host}
          preferJapaneseTitle={localPreferJpn}
          onToggleTitleLanguage={() => {
            const next = !localPreferJpn
            setLocalPreferJpn(next)
            patchSettings({ displayJapaneseTitle: next })
          }}
          onUploaderTap={(uploader) => {
            if (onUploaderTap) {
              onUploaderTap(uploader)
            } else if (onTagTap) {
              const quoted = uploader.includes(" ") ? `"${uploader}"` : uploader
              onTagTap(`uploader:${quoted}`)
            }
          }}
          onCoverTap={() => openReaderAt(progress?.currentPage ?? 1)}
        />

        {/* Inline error banner when detail exists or action fails */}
        {bannerError ? (
          <ErrorBanner
            message={bannerError}
            onRetry={() => void loadDetail(true)}
            onDismiss={() => setBannerError(null)}
          />
        ) : null}

        {/* Primary & Secondary Liquid Glass Action Bar */}
        <DetailActionBar
          gallery={effectiveGallery}
          detail={detail}
          progress={progress}
          downloadTask={downloadTask}
          isMutatingFavorite={isMutatingFavorite}
          isSubmittingRating={isSubmittingRating}
          onRead={() => openReaderAt(progress?.currentPage ?? 1)}
          onFavor={(idx) => void handleFavor(idx)}
          onUnfavor={() => void handleUnfavor()}
          onStartDownload={() => {
            void startGalleryDownload(effectiveGallery, {
              detail,
              host: settings.host,
            })
          }}
          onPauseDownload={() => pauseGalleryDownload(gallery.gid)}
          onResumeDownload={() => void resumeGalleryDownload(gallery.gid)}
          onDeleteDownload={() => deleteGalleryDownload(gallery.gid)}
          onSubmitRating={(rating) => void handleSubmitRating(rating)}
          onFindSimilar={
            onTagTap
              ? () => onTagTap(buildSimilarQuery(effectiveGallery.title))
              : undefined
          }
          onShare={handleShare}
          onOpenBrowser={handleOpenBrowser}
        />

        {/* Horizontal Liquid Glass Metadata Strip */}
        <DetailMetaStrip
          gallery={effectiveGallery}
          detail={detail}
          onShowInfo={() => setShowInfoSheet(true)}
        />

        {/* Loading or Full Error State for Detail Body */}
        {loading && !detail ? (
          <LoadingView label="正在加载画廊详情…" compact={true} />
        ) : error && !detail ? (
          <ErrorStateView
            title="详情加载失败"
            message={error}
            onRetry={() => void loadDetail(false)}
            secondaryActionTitle="在浏览器中打开"
            onSecondaryAction={handleOpenBrowser}
            bottomInset={20}
          />
        ) : null}

        {/* Visibility warning if gallery is expunged / restricted */}
        {detail && !detail.visibility.visible ? (
          <ErrorBanner
            message={`该画廊当前受限：${detail.visibility.reason || "已下架或不可见"}`}
          />
        ) : null}

        {/* Namespace-Grouped Tags with Chinese Translation */}
        <DetailTagsSection
          tagGroups={tagGroups}
          onTagTap={onTagTap}
        />

        {/* Preview Thumbnails Grid + Multi-page Selector */}
        {detail ? (
          <DetailPreviewsSection
            previews={detail.previews}
            totalPages={detail.pageCount}
            previewPageCount={detail.previewPageCount}
            loadedPreviewPages={detail.loadedPreviewPages}
            loadingPreviewPage={loadingPreviewPage}
            onSelectPage={(pageIndex) => openReaderAt(pageIndex)}
            onLoadPreviewPage={(pg) => void handleLoadPreviewPage(pg)}
          />
        ) : null}

        {/* Comments Section + Post Comment Sheet */}
        {detail ? (
          <DetailCommentsSection
            comments={detail.comments}
            isPostingComment={isPostingComment}
            votingCommentId={votingCommentId}
            onPostComment={handlePostComment}
            onVoteComment={
              detail.apiKey
                ? (commentId, vote) => void handleVoteComment(commentId, vote)
                : undefined
            }
          />
        ) : null}
      </VStack>
    </ScrollView>
  )
}
