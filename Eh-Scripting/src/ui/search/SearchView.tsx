import {
  Button,
  Divider,
  HStack,
  Image,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { searchGalleries } from "../../api/galleries"
import { triggerHaptic } from "../../platform/haptics"
import {
  addSearchHistory,
  clearSearchHistory,
  removeSearchHistory,
  suggestTags,
  useFilter,
  useSearchHistory,
  useSettings,
} from "../../store"
import {
  isFilterActive,
  type Gallery,
  type PageCursor,
  type SearchFilter,
  type TagSuggestion,
} from "../../types"
import {
  GlassCard,
  GlassPill,
  GlassSection,
} from "../components"
import {
  ehAccentColor,
  SPACING,
  tagNamespaceLabel,
  unifiedTopBar,
} from "../theme"
import { GalleryFeedView } from "../home/GalleryFeedView"
import { FilterSheetView } from "./FilterSheetView"

export interface ExternalSearchTrigger {
  query: string
  nonce: number
}

export interface SearchViewProps {
  externalTrigger?: ExternalSearchTrigger | null
  onSelectGallery: (gallery: Gallery) => void
  onReadGallery: (gallery: Gallery) => void
  onTagTap: (tagQuery: string) => void
  onUploaderTap: (uploader: string) => void
  onClose?: () => void
}

const QUICK_TAG_SHORTCUTS: ReadonlyArray<{ label: string; query: string }> = [
  { label: "中文", query: "l:chinese$" },
  { label: "全彩", query: 'o:"full color$"' },
  { label: "无修正", query: "o:uncensored$" },
  { label: "原创", query: "p:original$" },
  { label: "单女主", query: 'f:"sole female$"' },
  { label: "单男主", query: 'm:"sole male$"' },
  { label: "纯爱", query: "x:wholesome$" },
  { label: "单行本", query: "o:tankoubon$" },
  { label: "碧蓝档案", query: 'p:"blue archive$"' },
  { label: "原神", query: 'p:"genshin impact$"' },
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

/** Extracts the active token being typed at the end of the search query for autocomplete */
function extractTailToken(input: string): { prefix: string; token: string } {
  const trimmedEnd = input
  const lastSpace = trimmedEnd.lastIndexOf(" ")
  if (lastSpace < 0) {
    return { prefix: "", token: trimmedEnd.trim() }
  }
  return {
    prefix: trimmedEnd.slice(0, lastSpace + 1),
    token: trimmedEnd.slice(lastSpace + 1).trim(),
  }
}

export function SearchView(props: SearchViewProps) {
  const {
    externalTrigger,
    onSelectGallery,
    onReadGallery,
    onTagTap,
    onUploaderTap,
    onClose,
  } = props

  const [settings, updateSettings] = useSettings()
  const [searchFilter] = useFilter("search")
  const historyItems = useSearchHistory()

  const [keyword, setKeyword] = useState("")
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null)
  const [showFilterSheet, setShowFilterSheet] = useState(false)

  const [galleries, setGalleries] = useState<Gallery[]>([])
  const [cursor, setCursor] = useState<PageCursor>({ hasMore: false })
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  const seqRef = useRef(0)
  const loadingMoreRef = useRef(false)
  const lastTriggerNonceRef = useRef<number>(-1)

  const filterIsActive = isFilterActive(searchFilter)

  const suggestions = useMemo<TagSuggestion[]>(() => {
    if (!settings.showTagSuggestions) return []
    const { token } = extractTailToken(keyword)
    if (token.length < 1) return []
    return suggestTags(token, 12)
  }, [keyword, settings.showTagSuggestions, settings.translateTags])

  const executeSearch = useCallback(
    async (rawQuery: string, filterOverride?: SearchFilter) => {
      const q = rawQuery.trim()
      const activeFilter = filterOverride ?? searchFilter
      if (q.length > 0) {
        addSearchHistory(q)
      }
      setSubmittedQuery(q)

      const seq = ++seqRef.current
      loadingMoreRef.current = false
      setLoading(true)
      setLoadingMore(false)
      setError(null)
      setLoadMoreError(null)

      try {
        const result = await searchGalleries(q, {
          host: settings.host,
          filter: activeFilter,
        })
        if (seq !== seqRef.current) return
        setGalleries(result.galleries)
        setCursor(result.cursor)
      } catch (err: any) {
        if (seq !== seqRef.current) return
        setError(err instanceof Error ? err.message : "搜索失败，请稍后重试。")
      } finally {
        if (seq === seqRef.current) {
          setLoading(false)
        }
      }
    },
    [searchFilter, settings.host]
  )

  // Handle cross-tab search triggers (e.g. tapping a tag or uploader in GalleryDetail)
  useEffect(() => {
    if (!externalTrigger) return
    if (externalTrigger.nonce === lastTriggerNonceRef.current) return
    lastTriggerNonceRef.current = externalTrigger.nonce
    const q = externalTrigger.query.trim()
    setKeyword(q)
    void executeSearch(q)
  }, [externalTrigger, executeSearch])

  // Re-run current search if host changes while viewing results
  const prevHostRef = useRef(settings.host)
  useEffect(() => {
    if (prevHostRef.current !== settings.host) {
      prevHostRef.current = settings.host
      if (submittedQuery !== null) {
        void executeSearch(submittedQuery)
      }
    }
  }, [settings.host, submittedQuery, executeSearch])

  const handleLoadMore = useCallback(async () => {
    if (
      submittedQuery === null ||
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
      const result = await searchGalleries(submittedQuery, {
        host: settings.host,
        filter: searchFilter,
        next: cursor.next,
      })
      if (seq !== seqRef.current) return
      setGalleries((prev) => dedupeGalleries(prev, result.galleries))
      setCursor(result.cursor)
    } catch (err: any) {
      if (seq !== seqRef.current) return
      setLoadMoreError(err instanceof Error ? err.message : "加载更多结果失败")
    } finally {
      if (seq === seqRef.current) {
        loadingMoreRef.current = false
        setLoadingMore(false)
      }
    }
  }, [submittedQuery, loading, cursor, settings.host, searchFilter])

  function handleApplySuggestion(item: TagSuggestion) {
    triggerHaptic("selection")
    const { prefix } = extractTailToken(keyword)
    const nextQuery = `${prefix}${item.query}`.trim()
    setKeyword(nextQuery)
    void executeSearch(nextQuery)
  }

  function handleClearResults() {
    triggerHaptic("light")
    seqRef.current += 1
    setSubmittedQuery(null)
    setGalleries([])
    setCursor({ hasMore: false })
    setError(null)
    setLoadMoreError(null)
    setLoading(false)
  }

  function handleToggleDisplayMode() {
    triggerHaptic("selection")
    updateSettings({
      displayMode: settings.displayMode === "card" ? "grid" : "card",
    })
  }

  const showingResults = submittedQuery !== null

  const resultsHeader = (
    <VStack
      alignment="leading"
      spacing={SPACING.sm}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      padding={{ horizontal: SPACING.md, top: 4 }}
    >
      <HStack alignment="center" spacing={SPACING.sm}>
        <GlassPill
          title={submittedQuery ? `「${submittedQuery}」` : "全部结果（按筛选）"}
          systemImage="magnifyingglass"
          selected={true}
          compact={true}
        />
        <GlassPill
          title={filterIsActive ? "筛选已启用" : "筛选"}
          systemImage={
            filterIsActive
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease.circle"
          }
          selected={filterIsActive}
          compact={true}
          onPress={() => setShowFilterSheet(true)}
        />
        <Spacer />
        <Button
          title="返回"
          systemImage="xmark.circle"
          buttonStyle="glass"
          controlSize="mini"
          action={handleClearResults}
        />
      </HStack>
    </VStack>
  )

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle="搜索"
      navigationBarTitleDisplayMode="inline"
      {...unifiedTopBar()}
      searchable={{
        value: keyword,
        onChanged: (val: string) => {
          setKeyword(val)
          if (val.trim().length === 0 && submittedQuery && !filterIsActive) {
            handleClearResults()
          }
        },
        placement: "navigationBarDrawerAlwaysDisplay",
        prompt: "搜索标题、标签（支持中文）或画师…",
      }}
      submitLabel="search"
      onSubmit={{
        triggers: "search",
        action: () => {
          void executeSearch(keyword)
        },
      }}
      toolbar={{
        topBarLeading: onClose
          ? [
              <Button
                key="search-close"
                title="关闭"
                systemImage="xmark"
                action={onClose}
              />,
            ]
          : undefined,
        topBarTrailing: [
          <Button
            key="search-layout-mode"
            title={settings.displayMode === "card" ? "切换网格" : "切换卡片"}
            systemImage={
              settings.displayMode === "card"
                ? "square.grid.2x2"
                : "rectangle.grid.1x2"
            }
            action={handleToggleDisplayMode}
          />,
          <Button
            key="search-filter"
            title="高级筛选"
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
            initialScope="search"
            onClose={() => setShowFilterSheet(false)}
            onApplied={(scope, nextFilter) => {
              if (scope === "search" && submittedQuery !== null) {
                void executeSearch(submittedQuery, nextFilter)
              }
            }}
          />
        ),
      }}
    >
      {showingResults ? (
        <GalleryFeedView
          galleries={galleries}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={cursor.hasMore}
          error={error}
          loadMoreError={loadMoreError}
          header={resultsHeader}
          emptyTitle="未找到匹配的画廊"
          emptySubtitle="尝试更换关键词、缩短搜索标签，或放宽高级筛选条件。"
          emptySystemImage="magnifyingglass"
          emptyActionTitle="调整筛选"
          onEmptyAction={() => setShowFilterSheet(true)}
          onRefresh={() => executeSearch(submittedQuery)}
          onLoadMore={() => void handleLoadMore()}
          onRetry={() => void executeSearch(submittedQuery)}
          onSelectGallery={onSelectGallery}
          onReadGallery={onReadGallery}
          onTagTap={(q) => {
            setKeyword(q)
            void executeSearch(q)
            onTagTap(q)
          }}
          onUploaderTap={onUploaderTap}
        />
      ) : (
        <ScrollView scrollDismissesKeyboard="interactively">
          <VStack
            alignment="leading"
            spacing={SPACING.lg}
            padding={{ horizontal: SPACING.md, vertical: SPACING.sm, bottom: 32 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {/* Quick Action Bar */}
            <HStack spacing={SPACING.sm} alignment="center">
              <GlassPill
                title={filterIsActive ? "已配置筛选条件" : "高级筛选"}
                systemImage={
                  filterIsActive
                    ? "line.3.horizontal.decrease.circle.fill"
                    : "slider.horizontal.3"
                }
                selected={filterIsActive}
                onPress={() => setShowFilterSheet(true)}
              />
              {keyword.trim().length > 0 || filterIsActive ? (
                <GlassPill
                  title="立即搜索"
                  systemImage="magnifyingglass"
                  selected={true}
                  onPress={() => void executeSearch(keyword)}
                />
              ) : null}
              <Spacer />
            </HStack>

            {/* Live Tag Autocomplete Suggestions */}
            {suggestions.length > 0 ? (
              <GlassSection
                title="标签建议"
                systemImage="tag.fill"
                iconColor={ehAccentColor()}
              >
                <VStack alignment="leading" spacing={0}>
                  {suggestions.map((item, idx) => (
                    <VStack key={`sug-${item.namespace}-${item.key}`} spacing={0}>
                      <Button
                        buttonStyle="plain"
                        action={() => handleApplySuggestion(item)}
                      >
                        <HStack
                          alignment="center"
                          spacing={SPACING.sm}
                          padding={{ vertical: 8 }}
                          frame={{ maxWidth: "infinity", alignment: "leading" }}
                        >
                          <Text
                            font="caption2"
                            fontWeight="semibold"
                            foregroundStyle="secondaryLabel"
                            padding={{ horizontal: 6, vertical: 2 }}
                            background={{
                              style: "tertiarySystemFill",
                              shape: "capsule",
                            }}
                            fixedSize={{ horizontal: true, vertical: false }}
                          >
                            {tagNamespaceLabel(item.namespace, true)}
                          </Text>
                          <VStack alignment="leading" spacing={2}>
                            <Text
                              font="subheadline"
                              fontWeight="medium"
                              foregroundStyle="label"
                              lineLimit={1}
                            >
                              {item.translatedName || item.key}
                            </Text>
                            {item.translatedName ? (
                              <Text
                                font="caption2"
                                foregroundStyle="tertiaryLabel"
                                lineLimit={1}
                              >
                                {item.namespace}:{item.key}
                              </Text>
                            ) : null}
                          </VStack>
                          <Spacer />
                          <Image
                            systemName="arrow.up.left"
                            font="caption"
                            foregroundStyle="tertiaryLabel"
                          />
                        </HStack>
                      </Button>
                      {idx < suggestions.length - 1 ? <Divider /> : null}
                    </VStack>
                  ))}
                </VStack>
              </GlassSection>
            ) : null}

            {/* Popular Tag Shortcuts */}
            <GlassSection
              title="热门标签快搜"
              systemImage="sparkles"
              iconColor="systemOrange"
            >
              <ScrollView axes="horizontal" scrollIndicator="hidden">
                <HStack spacing={SPACING.sm} padding={{ vertical: 2 }}>
                  {QUICK_TAG_SHORTCUTS.map((item) => (
                    <GlassPill
                      key={item.query}
                      title={item.label}
                      compact={true}
                      onPress={() => {
                        setKeyword(item.query)
                        void executeSearch(item.query)
                      }}
                    />
                  ))}
                </HStack>
              </ScrollView>
            </GlassSection>

            {/* Search History */}
            <GlassSection
              title="搜索历史"
              systemImage="clock.arrow.circlepath"
              trailing={
                historyItems.length > 0 ? (
                  <Button
                    title="清空"
                    buttonStyle="plain"
                    foregroundStyle="systemRed"
                    font="footnote"
                    action={() => {
                      triggerHaptic("warning")
                      clearSearchHistory()
                    }}
                  />
                ) : null
              }
            >
              {historyItems.length === 0 ? (
                <HStack
                  alignment="center"
                  spacing={8}
                  padding={{ vertical: 10 }}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                >
                  <Image
                    systemName="magnifyingglass"
                    font="subheadline"
                    foregroundStyle="tertiaryLabel"
                  />
                  <Text font="footnote" foregroundStyle="secondaryLabel">
                    输入关键词或中文标签即可开始搜索
                  </Text>
                </HStack>
              ) : (
                <VStack alignment="leading" spacing={0}>
                  {historyItems.slice(0, 20).map((entry, idx) => (
                    <VStack key={`hist-${entry.query}-${entry.timestamp}`} spacing={0}>
                      <HStack
                        alignment="center"
                        spacing={SPACING.sm}
                        padding={{ vertical: 7 }}
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                      >
                        <Button
                          buttonStyle="plain"
                          frame={{ maxWidth: "infinity", alignment: "leading" }}
                          action={() => {
                            triggerHaptic("light")
                            setKeyword(entry.query)
                            void executeSearch(entry.query)
                          }}
                        >
                          <HStack
                            alignment="center"
                            spacing={SPACING.sm}
                            frame={{ maxWidth: "infinity", alignment: "leading" }}
                          >
                            <Image
                              systemName="clock"
                              font="caption"
                              foregroundStyle="tertiaryLabel"
                            />
                            <Text
                              font="subheadline"
                              foregroundStyle="label"
                              lineLimit={1}
                            >
                              {entry.query}
                            </Text>
                            <Spacer />
                          </HStack>
                        </Button>
                        <Button
                          buttonStyle="plain"
                          action={() => {
                            triggerHaptic("light")
                            removeSearchHistory(entry.query)
                          }}
                        >
                          <Image
                            systemName="xmark"
                            font="caption"
                            foregroundStyle="tertiaryLabel"
                            padding={4}
                          />
                        </Button>
                      </HStack>
                      {idx < Math.min(historyItems.length, 20) - 1 ? <Divider /> : null}
                    </VStack>
                  ))}
                </VStack>
              )}
            </GlassSection>

            {/* Syntax Tip Card */}
            <GlassCard cornerRadius={14} contentPadding={12} spacing={4} showShadow={false}>
              <HStack spacing={6} alignment="center">
                <Image
                  systemName="info.circle"
                  font="caption"
                  foregroundStyle="secondaryLabel"
                />
                <Text font="caption" fontWeight="semibold" foregroundStyle="secondaryLabel">
                  E-Hentai 搜索语法提示
                </Text>
              </HStack>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                支持精确标签（如 f:"sole female$"）、上传者（uploader:"名称"）、排除标签（-l:english）以及直接输入中文标签自动补全。
              </Text>
            </GlassCard>
          </VStack>
        </ScrollView>
      )}
    </ZStack>
  )
}
