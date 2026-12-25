import {
  Button,
  HStack,
  Menu,
  Picker,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { fetchFavorites } from "../../api/galleries"
import { triggerHaptic } from "../../platform/haptics"
import {
  getFavoriteFolderName,
  useAuth,
  useSettings,
} from "../../store"
import type {
  FavoriteFolderIndex,
  FavoritesSortOrder,
  Gallery,
  PageCursor,
} from "../../types"
import {
  EmptyStateView,
  GlassPill,
} from "../components"
import {
  ehAccentColor,
  SPACING,
  unifiedTopBar,
} from "../theme"
import { GalleryFeedView } from "../home/GalleryFeedView"

export interface FavoritesViewProps {
  onSelectGallery: (gallery: Gallery) => void
  onReadGallery: (gallery: Gallery) => void
  onTagTap: (tagQuery: string) => void
  onUploaderTap: (uploader: string) => void
  onOpenLogin: () => void
  onClose?: () => void
}

const FOLDER_INDICES: readonly FavoriteFolderIndex[] = [
  -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
]

const SORT_LABELS: Record<FavoritesSortOrder, string> = {
  favoritedTime: "按收藏时间",
  publishedTime: "按发布时间",
}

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

export function FavoritesView(props: FavoritesViewProps) {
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

  const [folderIndex, setFolderIndex] = useState<FavoriteFolderIndex>(-1)
  const [keyword, setKeyword] = useState("")
  const [submittedKeyword, setSubmittedKeyword] = useState("")
  const [favoriteCounts, setFavoriteCounts] = useState<Record<number, number>>({})

  const [galleries, setGalleries] = useState<Gallery[]>([])
  const [cursor, setCursor] = useState<PageCursor>({ hasMore: false })
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  const seqRef = useRef(0)
  const loadingMoreRef = useRef(false)

  const sortOrder: FavoritesSortOrder = settings.favoritesSortOrder

  const loadFavorites = useCallback(
    async (
      targetFolder: FavoriteFolderIndex = folderIndex,
      targetKeyword: string = submittedKeyword,
      targetSort: FavoritesSortOrder = sortOrder
    ) => {
      if (!auth.isSignedIn) {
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
        const result = await fetchFavorites(targetFolder, {
          host: settings.host,
          keyword: targetKeyword.trim() || undefined,
          sortOrder: targetSort,
        })
        if (seq !== seqRef.current) return
        setGalleries(result.galleries)
        setCursor(result.cursor)
        if (result.favoriteCounts) {
          setFavoriteCounts(result.favoriteCounts)
        }
      } catch (err: any) {
        if (seq !== seqRef.current) return
        setError(err instanceof Error ? err.message : "加载收藏夹失败，请重试。")
      } finally {
        if (seq === seqRef.current) {
          setLoading(false)
        }
      }
    },
    [auth.isSignedIn, folderIndex, submittedKeyword, sortOrder, settings.host]
  )

  useEffect(() => {
    void loadFavorites(folderIndex, submittedKeyword, sortOrder)
  }, [auth.isSignedIn, folderIndex, submittedKeyword, sortOrder, settings.host])

  const handleLoadMore = useCallback(async () => {
    if (
      !auth.isSignedIn ||
      loading ||
      loadingMoreRef.current ||
      !cursor.hasMore ||
      !cursor.next
    ) {
      return
    }
    const seq = seqRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(null)

    try {
      const result = await fetchFavorites(folderIndex, {
        host: settings.host,
        keyword: submittedKeyword.trim() || undefined,
        sortOrder,
        next: cursor.next,
      })
      if (seq !== seqRef.current) return
      setGalleries((prev) => dedupeGalleries(prev, result.galleries))
      setCursor(result.cursor)
    } catch (err: any) {
      if (seq !== seqRef.current) return
      setLoadMoreError(err instanceof Error ? err.message : "加载更多收藏失败")
    } finally {
      if (seq === seqRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [auth.isSignedIn, loading, cursor, folderIndex, settings.host, submittedKeyword, sortOrder])

  function handleSortChange(next: FavoritesSortOrder) {
    triggerHaptic("selection")
    updateSettings({ favoritesSortOrder: next })
  }

  function handleToggleDisplayMode() {
    triggerHaptic("selection")
    updateSettings({
      displayMode: settings.displayMode === "card" ? "grid" : "card",
    })
  }

  const currentFolderTitle = getFavoriteFolderName(folderIndex)

  const folderHeader = (
    <VStack
      alignment="leading"
      spacing={SPACING.xs}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      padding={{ top: 4 }}
    >
      <ScrollView axes="horizontal" scrollIndicator="hidden">
        <HStack spacing={SPACING.sm} padding={{ horizontal: SPACING.md, vertical: 2 }}>
          {FOLDER_INDICES.map((idx) => {
            const baseName = getFavoriteFolderName(idx)
            const count = idx >= 0 ? favoriteCounts[idx] : undefined
            const label =
              typeof count === "number" ? `${baseName} (${count})` : baseName
            return (
              <GlassPill
                key={`fav-folder-${idx}`}
                title={label}
                systemImage={idx === -1 ? "heart.fill" : "folder.fill"}
                selected={folderIndex === idx}
                tint={folderIndex === idx ? ehAccentColor() : undefined}
                compact={true}
                onPress={() => {
                  if (folderIndex !== idx) {
                    setFolderIndex(idx)
                  }
                }}
              />
            )
          })}
        </HStack>
      </ScrollView>

      {submittedKeyword ? (
        <HStack
          alignment="center"
          spacing={8}
          padding={{ horizontal: SPACING.md, top: 2 }}
        >
          <Text font="caption" foregroundStyle="secondaryLabel">
            收藏内筛选：「{submittedKeyword}」
          </Text>
          <Spacer />
          <Button
            title="清除"
            buttonStyle="plain"
            font="caption"
            foregroundStyle={ehAccentColor()}
            action={() => {
              setKeyword("")
              setSubmittedKeyword("")
            }}
          />
        </HStack>
      ) : null}
    </VStack>
  )

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle={folderIndex === -1 ? "收藏" : currentFolderTitle}
      navigationBarTitleDisplayMode="inline"
      {...unifiedTopBar()}
      searchable={
        auth.isSignedIn
          ? {
              value: keyword,
              onChanged: (val: string) => {
                setKeyword(val)
                if (val.trim().length === 0 && submittedKeyword.length > 0) {
                  setSubmittedKeyword("")
                }
              },
              placement: "navigationBarDrawer",
              prompt: `在「${currentFolderTitle}」中搜索…`,
            }
          : undefined
      }
      submitLabel="search"
      onSubmit={{
        triggers: "search",
        action: () => {
          setSubmittedKeyword(keyword.trim())
        },
      }}
      toolbar={{
        topBarLeading: onClose
          ? [
              <Button
                key="fav-close"
                title="关闭"
                systemImage="xmark"
                action={onClose}
              />,
            ]
          : undefined,
        topBarTrailing: auth.isSignedIn
          ? [
              <Button
                key="fav-layout-mode"
                title={settings.displayMode === "card" ? "切换网格" : "切换卡片"}
                systemImage={
                  settings.displayMode === "card"
                    ? "square.grid.2x2"
                    : "rectangle.grid.1x2"
                }
                action={handleToggleDisplayMode}
              />,
              <Menu
                key="fav-sort-menu"
                title="排序"
                systemImage="arrow.up.arrow.down.circle"
              >
                <Picker
                  title="排序方式"
                  pickerStyle="inline"
                  value={sortOrder}
                  onChanged={(val: string) =>
                    handleSortChange(val as FavoritesSortOrder)
                  }
                >
                  <Text key="fav-time" tag="favoritedTime">
                    {SORT_LABELS.favoritedTime}
                  </Text>
                  <Text key="pub-time" tag="publishedTime">
                    {SORT_LABELS.publishedTime}
                  </Text>
                </Picker>
              </Menu>,
            ]
          : undefined,
      }}
    >
      {!auth.isSignedIn ? (
        <EmptyStateView
          title="尚未登录 E-Hentai 账号"
          subtitle="登录后即可同步和管理 10 个自定义云端收藏夹、按时间排序并在收藏中检索。"
          systemImage="heart.slash"
          actionTitle="前往登录"
          onAction={onOpenLogin}
        />
      ) : (
        <GalleryFeedView
          galleries={galleries}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={cursor.hasMore}
          error={error}
          loadMoreError={loadMoreError}
          header={folderHeader}
          emptyTitle={`「${currentFolderTitle}」暂无画廊`}
          emptySubtitle={
            submittedKeyword
              ? "当前搜索关键词没有匹配到收藏内容。"
              : "在画廊详情页点击收藏按钮，即可将喜欢的作品保存到此分类。"
          }
          emptySystemImage="heart"
          onRefresh={() => loadFavorites()}
          onLoadMore={() => void handleLoadMore()}
          onRetry={() => void loadFavorites()}
          onSelectGallery={onSelectGallery}
          onReadGallery={onReadGallery}
          onTagTap={onTagTap}
          onUploaderTap={onUploaderTap}
        />
      )}
    </ZStack>
  )
}
