import {
  Button,
  HStack,
  ScrollView,
  Spacer,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Color,
} from "scripting"
import {
  fetchFrontPage,
  fetchPopular,
  fetchToplists,
  fetchWatched,
} from "../../api/galleries"
import { triggerHaptic } from "../../platform/haptics"
import {
  useAuth,
  useFilter,
  useSettings,
} from "../../store"
import {
  FILTERABLE_CATEGORIES,
  isFilterActive,
  type FilterScope,
  type Gallery,
  type GalleryCategory,
  type HomeFeedType,
  type PageCursor,
  type SearchFilter,
  type ToplistsRange,
} from "../../types"
import {
  EmptyStateView,
  GlassPill,
} from "../components"
import {
  categoryColor,
  categoryLabel,
  ehAccentColor,
  SPACING,
  TOPLISTS_LABELS_ZH,
  unifiedTopBar,
} from "../theme"
import { FilterSheetView } from "../search/FilterSheetView"
import { GalleryFeedView } from "./GalleryFeedView"

export interface HomeViewProps {
  onSelectGallery: (gallery: Gallery) => void
  onReadGallery: (gallery: Gallery) => void
  onTagTap: (tagQuery: string) => void
  onUploaderTap: (uploader: string) => void
  onOpenLogin: () => void
  onClose?: () => void
}

const FEED_ITEMS: ReadonlyArray<{
  id: HomeFeedType
  title: string
  icon: string
}> = [
  { id: "frontpage", title: "首页", icon: "house.fill" },
  { id: "popular", title: "热门", icon: "flame.fill" },
  { id: "watched", title: "关注", icon: "eye.fill" },
  { id: "toplists", title: "排行", icon: "trophy.fill" },
]

const TOPLISTS_RANGES: readonly ToplistsRange[] = [
  "yesterday",
  "pastMonth",
  "pastYear",
  "allTime",
]

function dedupeGalleries(existing: Gallery[], incoming: Gallery[]): Gallery[] {
  const seen = new Set(existing.map((g) => g.gid))
  const merged = [...existing]
  for (const item of incoming) {
    if (!seen.has(item.gid)) {
      seen.add(item.gid)
      merged.push(item)
    }
  }
  return merged
}

export function HomeView(props: HomeViewProps) {
  const {
    onSelectGallery,
    onReadGallery,
    onTagTap,
    onUploaderTap,
    onOpenLogin,
    onClose,
  } = props

  const [settings, updateSettings] = useSettings()
  const auth = useAuth()
  const [globalFilter, setGlobalFilter] = useFilter("global")
  const [watchedFilter, setWatchedFilter] = useFilter("watched")

  const [feed, setFeed] = useState<HomeFeedType>("frontpage")
  const [toplistsRange, setToplistsRange] = useState<ToplistsRange>("yesterday")
  const [showFilterSheet, setShowFilterSheet] = useState(false)

  const [galleries, setGalleries] = useState<Gallery[]>([])
  const [cursor, setCursor] = useState<PageCursor>({ hasMore: false })
  const [toplistsPage, setToplistsPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  const seqRef = useRef(0)
  const loadingMoreRef = useRef(false)

  const activeScope: FilterScope = feed === "watched" ? "watched" : "global"
  const activeFilter: SearchFilter =
    feed === "watched" ? watchedFilter : globalFilter
  const filterIsActive = isFilterActive(activeFilter)

  // Determine whether a single category is currently focused (all other 9 excluded)
  const focusedCategory = useMemo<GalleryCategory | null>(() => {
    const excluded = activeFilter.excludedCategories
    const included = FILTERABLE_CATEGORIES.filter((c) => !excluded[c])
    return included.length === 1 ? included[0] : null
  }, [activeFilter.excludedCategories])

  const loadInitial = useCallback(
    async (
      targetFeed: HomeFeedType = feed,
      targetRange: ToplistsRange = toplistsRange,
      targetFilter: SearchFilter = activeFilter
    ) => {
      if (targetFeed === "watched" && !auth.isSignedIn) {
        setGalleries([])
        setCursor({ hasMore: false })
        setLoading(false)
        setError(null)
        return
      }

      const seq = ++seqRef.current
      loadingMoreRef.current = false
      setLoading(true)
      setLoadingMore(false)
      setError(null)
      setLoadMoreError(null)

      try {
        let result
        if (targetFeed === "frontpage") {
          result = await fetchFrontPage({
            host: settings.host,
            filter: targetFilter,
          })
        } else if (targetFeed === "popular") {
          result = await fetchPopular({
            host: settings.host,
            filter: targetFilter,
          })
        } else if (targetFeed === "watched") {
          result = await fetchWatched({
            host: settings.host,
            filter: targetFilter,
          })
        } else {
          result = await fetchToplists(targetRange, {
            host: "ehentai",
            pageNum: 0,
          })
        }

        if (seq !== seqRef.current) return
        setGalleries(result.galleries)
        setCursor(result.cursor)
        setToplistsPage(0)
      } catch (err: any) {
        if (seq !== seqRef.current) return
        setError(err instanceof Error ? err.message : "加载画廊列表失败，请检查网络连接。")
      } finally {
        if (seq === seqRef.current) {
          setLoading(false)
        }
      }
    },
    [feed, toplistsRange, activeFilter, settings.host, auth.isSignedIn]
  )

  useEffect(() => {
    void loadInitial(feed, toplistsRange, activeFilter)
  }, [
    feed,
    toplistsRange,
    settings.host,
    auth.isSignedIn,
    JSON.stringify(activeFilter),
  ])

  const handleLoadMore = useCallback(async () => {
    if (loading || loadingMoreRef.current || !cursor.hasMore) return
    if (feed === "popular") return

    const seq = seqRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(null)

    try {
      let result
      if (feed === "frontpage") {
        if (!cursor.next) return
        result = await fetchFrontPage({
          host: settings.host,
          filter: activeFilter,
          next: cursor.next,
        })
      } else if (feed === "watched") {
        if (!cursor.next) return
        result = await fetchWatched({
          host: settings.host,
          filter: activeFilter,
          next: cursor.next,
        })
      } else {
        const nextPage = toplistsPage + 1
        result = await fetchToplists(toplistsRange, {
          host: "ehentai",
          pageNum: nextPage,
        })
        if (seq === seqRef.current) {
          setToplistsPage(nextPage)
        }
      }

      if (seq !== seqRef.current) return
      setGalleries((prev) => dedupeGalleries(prev, result.galleries))
      setCursor(result.cursor)
    } catch (err: any) {
      if (seq !== seqRef.current) return
      setLoadMoreError(err instanceof Error ? err.message : "加载下一页失败")
    } finally {
      if (seq === seqRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [
    loading,
    cursor,
    feed,
    settings.host,
    activeFilter,
    toplistsPage,
    toplistsRange,
  ])

  function handleQuickCategoryTap(category: GalleryCategory | "all") {
    triggerHaptic("selection")
    const updater = feed === "watched" ? setWatchedFilter : setGlobalFilter
    if (category === "all" || focusedCategory === category) {
      updater({
        ...activeFilter,
        excludedCategories: {},
      })
      return
    }
    const excluded: Partial<Record<GalleryCategory, boolean>> = {}
    for (const c of FILTERABLE_CATEGORIES) {
      if (c !== category) excluded[c] = true
    }
    updater({
      ...activeFilter,
      excludedCategories: excluded,
    })
  }

  function handleToggleHost() {
    triggerHaptic("selection")
    if (settings.host === "ehentai") {
      if (auth.exHentaiAccessible) {
        updateSettings({ host: "exhentai" })
      } else {
        onOpenLogin()
      }
    } else {
      updateSettings({ host: "ehentai" })
    }
  }

  function handleToggleDisplayMode() {
    triggerHaptic("selection")
    updateSettings({
      displayMode: settings.displayMode === "card" ? "grid" : "card",
    })
  }

  const navTitle =
    feed === "frontpage"
      ? "首页"
      : feed === "popular"
        ? "热门"
        : feed === "watched"
          ? "关注"
          : `排行 · ${TOPLISTS_LABELS_ZH[toplistsRange]}`

  const feedHeader = (
    <VStack
      alignment="leading"
      spacing={SPACING.sm}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      padding={{ top: 4 }}
    >
      {/* Primary Feed Switcher */}
      <ScrollView axes="horizontal" scrollIndicator="hidden">
        <HStack spacing={SPACING.sm} padding={{ horizontal: SPACING.md, vertical: 2 }}>
          {FEED_ITEMS.map((item) => (
            <GlassPill
              key={item.id}
              title={item.title}
              systemImage={item.icon}
              selected={feed === item.id}
              onPress={() => {
                if (feed !== item.id) {
                  setFeed(item.id)
                }
              }}
            />
          ))}
        </HStack>
      </ScrollView>

      {/* Toplists Range Switcher */}
      {feed === "toplists" ? (
        <ScrollView axes="horizontal" scrollIndicator="hidden">
          <HStack spacing={6} padding={{ horizontal: SPACING.md, vertical: 2 }}>
            {TOPLISTS_RANGES.map((range) => (
              <GlassPill
                key={range}
                title={TOPLISTS_LABELS_ZH[range]}
                selected={toplistsRange === range}
                compact={true}
                onPress={() => setToplistsRange(range)}
              />
            ))}
          </HStack>
        </ScrollView>
      ) : null}

      {/* Quick Category Chips for Frontpage / Watched */}
      {feed === "frontpage" || feed === "watched" ? (
        <ScrollView axes="horizontal" scrollIndicator="hidden">
          <HStack spacing={6} padding={{ horizontal: SPACING.md, vertical: 2 }}>
            <GlassPill
              title="全部分类"
              selected={!focusedCategory && Object.keys(activeFilter.excludedCategories).length === 0}
              compact={true}
              onPress={() => handleQuickCategoryTap("all")}
            />
            {FILTERABLE_CATEGORIES.map((cat) => {
              const isSelected = focusedCategory === cat
              const isExcluded = Boolean(activeFilter.excludedCategories[cat]) && !focusedCategory
              return (
                <GlassPill
                  key={cat}
                  title={categoryLabel(cat, true)}
                  selected={isSelected}
                  tint={
                    isSelected
                      ? categoryColor(cat, settings.host)
                      : isExcluded
                        ? "tertiaryLabel"
                        : undefined
                  }
                  compact={true}
                  onPress={() => handleQuickCategoryTap(cat)}
                />
              )
            })}
          </HStack>
        </ScrollView>
      ) : null}
    </VStack>
  )

  const isEx = settings.host === "exhentai"

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle={navTitle}
      navigationBarTitleDisplayMode="inline"
      {...unifiedTopBar()}
      toolbar={{
        topBarLeading: [
          ...(onClose
            ? [
                <Button
                  key="home-close"
                  title="关闭"
                  systemImage="xmark"
                  action={onClose}
                />,
              ]
            : []),
          <Button
            key="home-host-switch"
            title={isEx ? "ExHentai" : "E-Hentai"}
            systemImage={isEx ? "sparkles" : "globe"}
            tint={isEx ? ("systemPurple" as Color) : ehAccentColor()}
            action={handleToggleHost}
          />,
        ],
        topBarTrailing: [
          <Button
            key="home-layout-mode"
            title={settings.displayMode === "card" ? "切换网格" : "切换卡片"}
            systemImage={
              settings.displayMode === "card"
                ? "square.grid.2x2"
                : "rectangle.grid.1x2"
            }
            action={handleToggleDisplayMode}
          />,
          <Button
            key="home-filter"
            title="筛选"
            systemImage={
              filterIsActive
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease.circle"
            }
            tint={filterIsActive ? ehAccentColor() : undefined}
            action={() => {
              triggerHaptic("light")
              setShowFilterSheet(true)
            }}
          />,
        ],
      }}
      sheet={{
        isPresented: showFilterSheet,
        onChanged: setShowFilterSheet,
        content: (
          <FilterSheetView
            initialScope={activeScope}
            onClose={() => setShowFilterSheet(false)}
          />
        ),
      }}
    >
      {feed === "watched" && !auth.isSignedIn ? (
        <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          {feedHeader}
          <Spacer />
          <EmptyStateView
            title="需要登录账号"
            subtitle="登录 E-Hentai 账号即可浏览你订阅的标签与画师更新（Watched）。"
            systemImage="eye.slash"
            actionTitle="登录账号"
            onAction={onOpenLogin}
          />
          <Spacer />
        </VStack>
      ) : (
        <GalleryFeedView
          galleries={galleries}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={cursor.hasMore}
          error={error}
          loadMoreError={loadMoreError}
          header={feedHeader}
          emptyTitle={feed === "watched" ? "暂无关注更新" : "暂无画廊"}
          emptySubtitle={
            filterIsActive
              ? "当前筛选条件较为严格，尝试放宽或重置筛选。"
              : "下拉刷新重新加载画廊列表。"
          }
          emptyActionTitle={filterIsActive ? "管理筛选" : "重新加载"}
          onEmptyAction={
            filterIsActive
              ? () => setShowFilterSheet(true)
              : () => void loadInitial()
          }
          onRefresh={() => loadInitial()}
          onLoadMore={() => void handleLoadMore()}
          onRetry={() => void loadInitial()}
          onSelectGallery={onSelectGallery}
          onReadGallery={onReadGallery}
          onTagTap={onTagTap}
          onUploaderTap={onUploaderTap}
        />
      )}
    </ZStack>
  )
}
