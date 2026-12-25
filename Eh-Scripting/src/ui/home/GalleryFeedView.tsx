import {
  Button,
  HStack,
  LazyVGrid,
  LazyVStack,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useMemo,
  type GridItem,
  type VirtualNode,
} from "scripting"
import { getAdaptiveLayoutMetrics } from "../../platform/capabilities"
import { triggerHaptic } from "../../platform/haptics"
import { useSettings } from "../../store"
import type { Gallery, GalleryListDisplayMode } from "../../types"
import {
  EmptyStateView,
  ErrorBanner,
  ErrorStateView,
  LoadingCardSkeleton,
  LoadingGridSkeleton,
} from "../components"
import { SPACING } from "../theme"
import { GalleryCardCell } from "./GalleryCardCell"
import { GalleryGridCell } from "./GalleryGridCell"

export interface GalleryFeedViewProps {
  galleries: Gallery[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  error?: string | null
  loadMoreError?: string | null
  displayMode?: GalleryListDisplayMode
  header?: VirtualNode | null
  emptyTitle?: string
  emptySubtitle?: string
  emptySystemImage?: string
  emptyActionTitle?: string
  onEmptyAction?: () => void
  onRefresh: () => Promise<void>
  onLoadMore?: () => void
  onRetry?: () => void
  onSelectGallery: (gallery: Gallery) => void
  onReadGallery?: (gallery: Gallery) => void
  onTagTap?: (tagQuery: string) => void
  onUploaderTap?: (uploader: string) => void
}

export function GalleryFeedView(props: GalleryFeedViewProps) {
  const {
    galleries,
    loading,
    loadingMore,
    hasMore,
    error,
    loadMoreError,
    displayMode,
    header,
    emptyTitle = "暂无画廊",
    emptySubtitle = "下拉刷新或调整筛选条件重试",
    emptySystemImage = "books.vertical",
    emptyActionTitle,
    onEmptyAction,
    onRefresh,
    onLoadMore,
    onRetry,
    onSelectGallery,
    onReadGallery,
    onTagTap,
    onUploaderTap,
  } = props

  const [settings] = useSettings()
  const activeMode = displayMode ?? settings.displayMode
  const metrics = getAdaptiveLayoutMetrics()

  const gridColumns = useMemo<GridItem[]>(() => {
    const count = Math.max(2, metrics.gridColumns)
    return Array.from({ length: count }, () => ({
      size: { type: "flexible" as const },
      spacing: SPACING.sm,
      alignment: "top" as const,
    }))
  }, [metrics.gridColumns])

  async function handleRefresh() {
    try {
      await onRefresh()
    } catch {}
  }

  return (
    <ScrollView
      refreshable={handleRefresh}
      scrollDismissesKeyboard="interactively"
    >
      <VStack
        alignment="leading"
        spacing={SPACING.md}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        padding={{ bottom: 28 }}
      >
        {header ?? null}

        {error && galleries.length > 0 ? (
          <VStack padding={{ horizontal: SPACING.md }}>
            <ErrorBanner
              message={error}
              onRetry={onRetry}
            />
          </VStack>
        ) : null}

        {loading && galleries.length === 0 ? (
          activeMode === "grid" ? (
            <LoadingGridSkeleton count={6} />
          ) : (
            <LoadingCardSkeleton count={4} />
          )
        ) : error && galleries.length === 0 ? (
          <ErrorStateView
            title="加载失败"
            message={error}
            onRetry={onRetry ?? (() => void handleRefresh())}
          />
        ) : galleries.length === 0 ? (
          <EmptyStateView
            title={emptyTitle}
            subtitle={emptySubtitle}
            systemImage={emptySystemImage}
            actionTitle={emptyActionTitle}
            onAction={onEmptyAction}
          />
        ) : activeMode === "grid" ? (
          <LazyVGrid
            columns={gridColumns}
            spacing={SPACING.sm}
            padding={{ horizontal: SPACING.md }}
          >
            {galleries.map((gallery, index) => (
              <GalleryGridCell
                key={`grid-${gallery.gid}-${gallery.token}`}
                gallery={gallery}
                priority={index < 4 ? 0 : 1}
                onSelect={onSelectGallery}
                onRead={onReadGallery}
                onUploaderTap={onUploaderTap}
              />
            ))}
          </LazyVGrid>
        ) : (
          <LazyVStack
            spacing={SPACING.sm}
            padding={{ horizontal: SPACING.md }}
          >
            {galleries.map((gallery, index) => (
              <GalleryCardCell
                key={`card-${gallery.gid}-${gallery.token}`}
                gallery={gallery}
                priority={index < 3 ? 0 : 1}
                onSelect={onSelectGallery}
                onRead={onReadGallery}
                onTagTap={onTagTap}
                onUploaderTap={onUploaderTap}
              />
            ))}
          </LazyVStack>
        )}

        {galleries.length > 0 ? (
          <VStack
            alignment="center"
            spacing={SPACING.sm}
            frame={{ maxWidth: "infinity", alignment: "center" }}
            padding={{ horizontal: SPACING.md, vertical: SPACING.sm }}
          >
            {loadMoreError ? (
              <ErrorBanner
                message={loadMoreError}
                onRetry={onLoadMore}
              />
            ) : loadingMore ? (
              <HStack spacing={8} alignment="center" padding={{ vertical: 8 }}>
                <Spacer />
                <ProgressView progressViewStyle="circular" />
                <Text font="footnote" foregroundStyle="secondaryLabel">
                  正在加载更多画廊…
                </Text>
                <Spacer />
              </HStack>
            ) : hasMore && onLoadMore ? (
              <Button
                title="加载更多"
                systemImage="arrow.down.circle"
                buttonStyle="glass"
                controlSize="small"
                onAppear={() => {
                  onLoadMore()
                }}
                action={() => {
                  triggerHaptic("light")
                  onLoadMore()
                }}
              />
            ) : (
              <Text
                font="caption"
                foregroundStyle="tertiaryLabel"
                padding={{ vertical: 6 }}
              >
                — 已到达底部 · 共 {galleries.length} 部画廊 —
              </Text>
            )}
          </VStack>
        ) : null}
      </VStack>
    </ScrollView>
  )
}
