import {
  Button,
  Color,
  Device,
  Divider,
  Group,
  HStack,
  Image,
  Label,
  LazyVStack,
  Menu,
  Picker,
  ScrollView,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
  ZStack,
} from "scripting"
import { searchAutocomplete } from "../api/pixiv"
import { session } from "../api/session"
import type { PixivAutocompleteTag } from "../types"
import { appGlass } from "./components/glass"
import { shadowCard } from "./components/shadow"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import {
  BatchBookmarkSheet,
  EmptyView,
  FilteredContentNotice,
  FloatingSelectionDock,
  formatDate,
  IllustFlowFeed,
  LoadMoreTrigger,
  NovelCard,
  RefreshableScrollView,
  alertBatchResult,
  batchApplyBookmarks,
  batchDownloadIllusts,
  batchDownloadNovels,
  confirmBatchAction,
  selectionToolbar,
  type BatchBookmarkOptions,
} from "./components"
import {
  DockActionBar,
  DockSegmentedBar,
  historySegmentedItems,
  useRegisterBottomAccessory,
  type DockActionItem,
} from "./bottomAccessory"
import {
  checkAndConsumeViewingHistoryDetail,
  checkAndResetHistoryDirty,
  clearHistoryKind,
  getHistory,
  markHistoryRevisitDirty,
  onHistoryChanged,
  onHistoryEntryRecorded,
  refreshHistoryFromCloud,
  removeHistoryEntries,
  removeHistoryEntry,
  type HistoryContentKind,
  type HistoryEntry,
} from "../store/history"
import {
  loadSettings,
  onSettingsChanged,
  updateSettings,
} from "../store/settings"
import {
  isIllustContentVisible,
  isNovelContentVisible,
} from "../store/contentFilter"
import { cacheIllust } from "../store/illustCache"
import { cacheNovel } from "../store/novelCache"
import { cardThumbUrlOf, novelThumbUrlOf, prefetch } from "../image/imageLoader"
import { currentBatchSize, useLatest, usePagedList, useLayoutMetrics, IPAD_WIDE_MIN_WIDTH } from "./Hooks"
import { useExperimentalAmbientPalette, getLastActiveAmbientImageUrl, recordActiveAmbientImageUrl } from "./ambient"
import { useDualRoute } from "./DualRouteContext"
import { getActiveTabKind, onActiveTabChanged, requestPixivRoute, useIsCurrentTab, type PixivTabKind } from "../store/routeNavigation"
import { HistoryAnalyticsView } from "./HistoryAnalytics"
import type { PixivIllustration, PixivNovel } from "../types"

export type HistoryKind = HistoryContentKind

declare const Dialog: any
import { triggerHaptic } from "../platform/haptics"

export interface HistoryIllustItem extends PixivIllustration {
  viewedAt: number
}

export interface HistoryNovelItem extends PixivNovel {
  viewedAt: number
}

function parseHistoryQuery(query: string): ReadonlyArray<string> {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

export function matchesHistoryQuery(item: HistoryIllustItem | HistoryNovelItem, query: string): boolean {
  return matchesHistoryWords(item, parseHistoryQuery(query))
}

function matchesHistoryWords(item: HistoryIllustItem | HistoryNovelItem, words: ReadonlyArray<string>): boolean {
  return words.every((word) => {
    // 1. 作品 ID
    if (String(item.id).includes(word)) return true

    // 2. 作品标题
    if (item.title && item.title.toLowerCase().includes(word)) return true

    // 3. 作者昵称与 UID
    if (item.user) {
      if (item.user.name && item.user.name.toLowerCase().includes(word)) return true
      if (String(item.user.id).includes(word)) return true
    }

    // 4. 所属系列名称与 ID
    if (item.series) {
      if (item.series.title && item.series.title.toLowerCase().includes(word)) return true
      if (String(item.series.id).includes(word)) return true
    }

    // 5. 标签原文与官方翻译名
    if (item.tags && item.tags.length > 0) {
      for (const tag of item.tags) {
        if (tag.name && tag.name.toLowerCase().includes(word)) return true
        if (tag.translated_name && tag.translated_name.toLowerCase().includes(word)) return true
      }
    }

    return false
  })
}

export function loadHistoryIllusts(kind: "illustration" | "manga"): HistoryIllustItem[] {
  return getHistory(kind)
    .filter((entry): entry is Extract<HistoryEntry, { kind: "illust" }> => entry.kind === "illust")
    .map((entry) => {
      return {
        ...entry.illustration,
        viewedAt: entry.viewedAt,
      }
    })
}

export function loadHistoryNovels(): HistoryNovelItem[] {
  return getHistory("novel")
    .filter((entry): entry is Extract<HistoryEntry, { kind: "novel" }> => entry.kind === "novel")
    .map((entry) => {
      return {
        ...entry.novel,
        viewedAt: entry.viewedAt,
      }
    })
}

// 每个保活流只保留一份展开快照；变更事件仅失效，不驱动列表刷新/重排。
// 回看、收藏、删除、云端 replace 与账号 clear 都会 emitChanged；再校验原始数组引用，
// 覆盖冷读/重载。不能使用当前恒为 1 的 getHistoryVersion 充当 revision。
function useHistorySearchItems<T>(kind: HistoryKind, loader: () => T[]): () => T[] {
  const loaderRef = useLatest(loader)
  const snapshotRef = useRef<{ entries: HistoryEntry[]; items: T[] } | null>(null)
  useEffect(() => onHistoryChanged(() => {
    snapshotRef.current = null
  }), [])
  return useCallback(() => {
    const entries = getHistory(kind)
    const snapshot = snapshotRef.current
    if (snapshot?.entries === entries) return snapshot.items
    const items = loaderRef.current()
    snapshotRef.current = { entries, items }
    return items
  }, [kind])
}

export function filterHistoryIllusts(items: HistoryIllustItem[]): HistoryIllustItem[] {
  const settings = loadSettings()
  return items.filter((item) =>
    isIllustContentVisible(item, settings, undefined, {
      exemptRestrictions: settings.exemptFilterForPersonal,
    })
  )
}

export function filterHistoryNovels(items: HistoryNovelItem[]): HistoryNovelItem[] {
  const settings = loadSettings()
  return items.filter((item) =>
    isNovelContentVisible(item, settings, undefined, {
      exemptRestrictions: settings.exemptFilterForPersonal,
    })
  )
}

export function HistoryView() {
  const [hideNovels, setHideNovels] = useState(() => loadSettings().hideNovels)
  const [kind, setKind] = useState<HistoryKind>("illustration")
  const [searchQuery, setSearchQuery] = useState("")
  const searchWords = useMemo(() => parseHistoryQuery(searchQuery), [searchQuery])
  const [tagSuggestions, setTagSuggestions] = useState<PixivAutocompleteTag[]>([])
  const [tagSuggestionsLoading, setTagSuggestionsLoading] = useState(false)
  const tagSeqRef = useRef(0)
  const debounceTimerRef = useRef<any>(null)

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
    }
  }, [])

  const handleSearchQueryChanged = (val: string) => {
    setSearchQuery(val)
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }

    const trimmed = val.trim()
    if (!trimmed) {
      tagSeqRef.current++
      setTagSuggestions([])
      setTagSuggestionsLoading(false)
      return
    }

    const seq = ++tagSeqRef.current
    debounceTimerRef.current = setTimeout(() => {
      setTagSuggestionsLoading(true)
      session
        .call((authToken) => searchAutocomplete(trimmed, authToken))
        .then((tags) => {
          if (seq === tagSeqRef.current) {
            setTagSuggestions(tags)
            setTagSuggestionsLoading(false)
          }
        })
        .catch(() => {
          if (seq === tagSeqRef.current) {
            setTagSuggestions([])
            setTagSuggestionsLoading(false)
          }
        })
    }, 300)
  }

  const dismissSuggestions = () => {
    tagSeqRef.current++
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    setTagSuggestions([])
    setTagSuggestionsLoading(false)
  }

  const handleApplySuggestion = (tag: string) => {
    try {
      triggerHaptic("selection")
    } catch {}
    setSearchQuery(tag)
    dismissSuggestions()
  }

  const handleSearchSubmit = () => {
    dismissSuggestions()
  }
  const [pageLayout, setPageLayout] = useState(() => loadSettings().pageLayout)
  const isAppleMusic = pageLayout === "appleMusic"
  const [visitedKinds, setVisitedKinds] = useState<Set<HistoryKind>>(() => new Set([kind]))

  useEffect(() => {
    setVisitedKinds((prev) => {
      if (prev.has(kind)) return prev
      const next = new Set(prev)
      next.add(kind)
      return next
    })
  }, [kind])
  const [ambientImageUrl, setAmbientImageUrl] = useState<string | null>(
    () => getLastActiveAmbientImageUrl()
  )
  const { ambientBackground } = useExperimentalAmbientPalette(ambientImageUrl)

  useEffect(() => {
    if (ambientImageUrl) {
      recordActiveAmbientImageUrl(ambientImageUrl)
    }
  }, [ambientImageUrl])
  const refreshHandlersRef = useRef<Map<HistoryKind, () => Promise<void>>>(new Map())
  const [isAnalyticsPresented, setIsAnalyticsPresented] = useState(false)
  const isSelectingFromAnalyticsRef = useRef(false)
  const { isSplitViewActive, openDetailRoute } = useDualRoute()
  const layoutMetrics = useLayoutMetrics()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layoutMetrics.width >= IPAD_WIDE_MIN_WIDTH
  const [showNoticeAlert, setShowNoticeAlert] = useState(false)
  const hasCheckedNoticeRef = useRef(false)

  // 多选模式状态
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [batchBusyText, setBatchBusyText] = useState<string | null>(null)
  const [showBatchBookmarkSheet, setShowBatchBookmarkSheet] = useState(false)
  const showBatchBookmarkSheetRef = useLatest(showBatchBookmarkSheet)
  const [batchSheetSeq, setBatchSheetSeq] = useState(0)
  const sheetDismissGuardUntilRef = useRef(0)
  const illustItemsRef = useRef<Record<"illustration" | "manga", HistoryIllustItem[]>>({
    illustration: [],
    manga: [],
  })
  const novelItemsRef = useRef<HistoryNovelItem[]>([])

  const closeBatchBookmarkSheet = useCallback(() => {
    sheetDismissGuardUntilRef.current = Date.now() + 450
    setShowBatchBookmarkSheet(false)
  }, [])

  const handleBatchSheetChanged = useCallback((presented: boolean) => {
    if (!presented) {
      sheetDismissGuardUntilRef.current = Date.now() + 450
    }
    setShowBatchBookmarkSheet(presented)
  }, [])

  const openBatchBookmarkSheet = useCallback(() => {
    setBatchSheetSeq((seq) => seq + 1)
    setShowBatchBookmarkSheet(true)
  }, [])

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false)
    setSelectedIds(new Set())
    setShowBatchBookmarkSheet(false)
  }, [])

  const handleCancelSelection = useCallback(() => {
    if (Date.now() < sheetDismissGuardUntilRef.current) return
    exitSelectionMode()
  }, [exitSelectionMode])

  // 切换分类或搜索词时退出多选，避免跨结果集误操作
  useEffect(() => {
    exitSelectionMode()
  }, [kind, searchQuery, exitSelectionMode])

  const handleEnterSelection = useCallback((id: number) => {
    setSelectionMode(true)
    setSelectedIds(new Set([id]))
  }, [])

  const handleToggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const selectedCount = selectedIds.size
  const isBusy = Boolean(batchBusyText)

  const handleIllustSnapshot = useCallback(
    (feedKind: "illustration" | "manga", items: HistoryIllustItem[]) => {
      illustItemsRef.current[feedKind] = items
    },
    []
  )

  const handleNovelSnapshot = useCallback((items: HistoryNovelItem[]) => {
    novelItemsRef.current = items
  }, [])

  const selectedSampleTags = useMemo(() => {
    if (!showBatchBookmarkSheet) return undefined
    if (kind === "novel") {
      return novelItemsRef.current
        .filter((it) => selectedIds.has(it.id))
        .flatMap((it) => it.tags ?? [])
    }
    return illustItemsRef.current[kind]
      .filter((it) => selectedIds.has(it.id))
      .flatMap((it) => it.tags ?? [])
  }, [showBatchBookmarkSheet, kind, selectedIds])

  useEffect(() => {
    if (!hasCheckedNoticeRef.current) {
      hasCheckedNoticeRef.current = true
      const settings = loadSettings()
      if (!settings.dismissHistoryNotice) {
        setShowNoticeAlert(true)
      }
    }
  }, [])

  const refreshAllFeeds = useCallback(async () => {
    const activeHandler = refreshHandlersRef.current.get(kind)
    if (activeHandler) {
      await activeHandler()
    }
    for (const [k, handler] of refreshHandlersRef.current.entries()) {
      if (k !== kind) {
        void handler()
      }
    }
  }, [kind])

  const initialTab = useRef(getActiveTabKind()).current
  const isTabActive = useIsCurrentTab(initialTab)
  const tabRef = useRef(initialTab)

  useEffect(() => {
    return () => {
      checkAndConsumeViewingHistoryDetail()
    }
  }, [])

  // 切换 Tab 离开历史页后切回时：若曾有静默回看标脏，执行全量重排刷新
  useEffect(() => {
    return onActiveTabChanged((nextTab: PixivTabKind) => {
      if (nextTab !== tabRef.current) {
        // 切换到其他 Tab 离开历史页：重置搜索关键词与建议，并退出多选
        setSearchQuery("")
        setTagSuggestions([])
        setTagSuggestionsLoading(false)
        exitSelectionMode()
      } else {
        // 切回历史页所属 Tab：若曾有静默回看标脏，执行全量重排刷新
        if (checkAndResetHistoryDirty()) {
          void refreshAllFeeds()
        }
      }
    })
  }, [refreshAllFeeds])

  const handleOpenAnalytics = useCallback(() => {
    triggerHaptic("selection")
    if (isSplitViewActive) {
      openDetailRoute(`historyAnalytics:${kind}`)
    } else {
      setIsAnalyticsPresented(true)
    }
  }, [isSplitViewActive, openDetailRoute, kind])

  useEffect(() => {
    return onSettingsChanged(() => {
      const next = loadSettings()
      setHideNovels(next.hideNovels)
      setPageLayout(next.pageLayout)
      if (next.hideNovels && kind === "novel") {
        setKind("illustration")
      }
    })
  }, [kind])

  const historyItems = useMemo<Array<{ tag: HistoryKind; label: string }>>(
    () => historySegmentedItems<HistoryKind>(hideNovels),
    [hideNovels]
  )

  const handleApplyBatchBookmark = useCallback(
    async (options: BatchBookmarkOptions) => {
      const ids = Array.from(selectedIds)
      if (ids.length === 0) return
      const targetKind: "illustration" | "novel" = kind === "novel" ? "novel" : "illustration"
      setBatchBusyText(`收藏中 0/${ids.length}`)
      try {
        const res = await batchApplyBookmarks({
          kind: targetKind,
          ids,
          restrict: options.restrict,
          tags: options.tags,
          tagMode: "replace",
          onProgress: (done, total) => setBatchBusyText(`收藏中 ${done}/${total}`),
        })
        triggerHaptic(res.failedCount === 0 ? "success" : "warning")
        sheetDismissGuardUntilRef.current = Date.now() + 450
        exitSelectionMode()
        if (res.failedCount > 0) {
          const detail = res.firstError ? `（${res.firstError}）` : ""
          void alertBatchResult(
            "部分收藏失败",
            `已收藏 ${res.successCount}/${res.totalCount} 项，${res.failedCount} 项失败${detail}。`
          )
        }
      } finally {
        setBatchBusyText(null)
      }
    },
    [kind, selectedIds, exitSelectionMode]
  )

  const handleBatchDownload = useCallback(() => {
    if (isBusy || selectedIds.size === 0) return
    if (kind === "novel") {
      const targets = novelItemsRef.current.filter((it) => selectedIds.has(it.id))
      if (targets.length === 0) return
      triggerHaptic("medium")
      exitSelectionMode()
      void batchDownloadNovels(targets, "浏览记录").catch((e: any) => {
        if (e?.name !== "TaskAbortError") {
          void alertBatchResult("批量导出失败", e?.message || "请检查网络后重试")
        }
      })
    } else {
      const targets = illustItemsRef.current[kind].filter((it) => selectedIds.has(it.id))
      if (targets.length === 0) return
      triggerHaptic("medium")
      exitSelectionMode()
      void batchDownloadIllusts(targets, "浏览记录").catch((e: any) => {
        if (e?.name !== "TaskAbortError") {
          void alertBatchResult("批量下载失败", e?.message || "请检查网络或相册权限后重试")
        }
      })
    }
  }, [isBusy, selectedIds, kind, exitSelectionMode])

  const handleBatchDeleteHistory = useCallback(async () => {
    if (isBusy || selectedIds.size === 0) return
    const ids = Array.from(selectedIds)
    const confirmed = await confirmBatchAction(
      "删除浏览记录",
      `确定删除已选中的 ${ids.length} 条${historyKindTitle(kind)}浏览记录吗？`,
      "删除"
    )
    if (!confirmed) return
    triggerHaptic("warning")
    removeHistoryEntries(kind === "novel" ? "novel" : "illust", ids)
    exitSelectionMode()
    void refreshAllFeeds()
  }, [isBusy, selectedIds, kind, exitSelectionMode, refreshAllFeeds])

  const selectionActions = useMemo<DockActionItem[]>(() => {
    const disabled = isBusy || selectedCount === 0
    return [
      {
        key: "history-batch-bookmark",
        label: "收藏",
        icon: "heart",
        color: "systemPink",
        disabled,
        action: () => {
          triggerHaptic("selection")
          openBatchBookmarkSheet()
        },
      },
      {
        key: "history-batch-download",
        label: "下载",
        icon: "square.and.arrow.down",
        disabled,
        action: handleBatchDownload,
      },
      {
        key: "history-batch-delete",
        label: "删除记录",
        icon: "trash",
        color: "systemRed",
        disabled,
        action: () => void handleBatchDeleteHistory(),
      },
    ]
  }, [isBusy, selectedCount, openBatchBookmarkSheet, handleBatchDownload, handleBatchDeleteHistory])

  const historyBottomAccessory = useMemo(
    () =>
      selectionMode ? (
        <DockActionBar items={selectionActions} />
      ) : historyItems.length <= 1 ? null : (
        <DockSegmentedBar
          items={historyItems}
          value={kind}
          onChanged={setKind}
        />
      ),
    [selectionMode, selectionActions, historyItems, kind]
  )
  useRegisterBottomAccessory("history", historyBottomAccessory, isAppleMusic)

  function clearCurrentKind() {
    clearHistoryKind(kind)
    exitSelectionMode()
    void refreshAllFeeds()
  }

  return (
    <ZStack
      alignment="bottom"
      navigationBarTitleDisplayMode="inline"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      background={ambientBackground}
      alert={{
        title: "浏览记录说明",
        message: (
          <Text>
            轻轻下拉可以展开搜索框，快速检索作品、作者或标签；点击右上角图表标志可以查看「我的足迹」统计分析看板。
          </Text>
        ),
        isPresented: showNoticeAlert,
        onChanged: (val: boolean) => setShowNoticeAlert(val),
        actions: (
          <Group>
            <Button
              title="永久关闭"
              action={() => {
                updateSettings({ dismissHistoryNotice: true })
                setShowNoticeAlert(false)
              }}
            />
            <Button
              title="本次关闭"
              action={() => {
                setShowNoticeAlert(false)
              }}
            />
          </Group>
        ),
      }}
      onDisappear={() => {
        if (!showBatchBookmarkSheetRef.current) {
          exitSelectionMode()
        }
      }}
      onAppear={() => {
        if (isSelectingFromAnalyticsRef.current) {
          isSelectingFromAnalyticsRef.current = false
          return
        }
        const fromDetail = checkAndConsumeViewingHistoryDetail()
        if (fromDetail) {
          // 从二级详情页返回历史列表：拦截全量刷新，保持老作品原位不动，新推荐置顶
          return
        }
        // 从上一级页面进入 / 退出历史页后重新进入：清空搜索关键词与建议，恢复全量历史展示
        setSearchQuery("")
        setTagSuggestions([])
        setTagSuggestionsLoading(false)
        // 检测是否有标脏，有则全量重排刷新
        if (checkAndResetHistoryDirty()) {
          void refreshAllFeeds()
        }
      }}
      sheet={{
        isPresented: isAnalyticsPresented,
        onChanged: (val: boolean) => setIsAnalyticsPresented(val),
        content: (
          <HistoryAnalyticsView
            key={`history-analytics-${kind}`}
            initialScope={kind}
            onDismiss={() => setIsAnalyticsPresented(false)}
            onSelectTag={(tag) => {
              isSelectingFromAnalyticsRef.current = true
              setIsAnalyticsPresented(false)
              setSearchQuery(tag)
            }}
            onSelectCreator={(_cId, cName) => {
              isSelectingFromAnalyticsRef.current = true
              setIsAnalyticsPresented(false)
              setSearchQuery(cName)
            }}
            onOpenUserDetail={(userId) => {
              setIsAnalyticsPresented(false)
              setTimeout(() => {
                requestPixivRoute(`user:${userId}`)
              }, 260)
            }}
          />
        ),
      }}
      toolbar={
        selectionMode
          ? selectionToolbar({
              selectedCount,
              busyText: batchBusyText,
              onCancel: handleCancelSelection,
              onDone: exitSelectionMode,
            })
          : historyToolbar({
              kind,
              hideNovels,
              isAppleMusic,
              isSplitViewActive,
              isFullScreenPad,
              onKindChange: setKind,
              onClear: clearCurrentKind,
              onOpenAnalytics: handleOpenAnalytics,
            })
      }
      searchable={{
        value: searchQuery,
        onChanged: handleSearchQueryChanged,
        placement: "navigationBarDrawer",
        prompt: "搜索作者、标题和标签",
      }}
      onSubmit={{
        triggers: "search",
        action: handleSearchSubmit,
      }}
      submitLabel="search"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    >
      {/* 搜索联想建议卡片：带毛玻璃背景、放大镜与官方翻译，点击快速将搜索词填入并过滤本地历史（自然完整展开） */}
      {tagSuggestions.length > 0 ? (
        <ScrollView
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          padding={{ horizontal: 8, top: 1, bottom: 4 }}
          zIndex={10}
        >
          <VStack
            spacing={0}
            glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
            clipShape={{ type: "rect", cornerRadius: 14 }}
            shadow={shadowCard}
            frame={{ maxWidth: "infinity" }}
          >
            {tagSuggestions.map((item, index) => (
              <VStack key={`${item.name}-${index}`} spacing={0} frame={{ maxWidth: "infinity" }}>
                {index > 0 ? <Divider /> : null}
                <Button
                  buttonStyle="plain"
                  action={() => handleApplySuggestion(item.name)}
                  contentShape="rect"
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                >
                  <HStack
                    alignment="center"
                    spacing={10}
                    padding={{ horizontal: 14, vertical: 10 }}
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    contentShape="rect"
                  >
                    <Image
                      systemName="magnifyingglass"
                      font="subheadline"
                      foregroundStyle="secondaryLabel"
                    />
                    <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font="body" foregroundStyle="label" lineLimit={1}>
                        {item.name}
                      </Text>
                      {item.translated_name ? (
                        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                          {item.translated_name}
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
              </VStack>
            ))}
          </VStack>
        </ScrollView>
      ) : null}
      {/* 1. 插画历史保活容器 */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        opacity={kind === "illustration" ? 1 : 0}
        zIndex={kind === "illustration" ? 1 : 0}
        allowsHitTesting={kind === "illustration"}
      >
        <RefreshableScrollView refreshable={() => refreshAllFeeds()}>
          <VStack alignment="leading" spacing={8} padding={{ top: 1 }} frame={{ minHeight: 500, maxWidth: "infinity" }}>
            <HistoryFeed
              kind="illustration"
              enabled={isTabActive && kind === "illustration"}
              searchWords={searchWords}
              searchQuery={searchQuery}
              selectionMode={selectionMode && kind === "illustration"}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onEnterSelection={handleEnterSelection}
              onIllustSnapshot={(items) => handleIllustSnapshot("illustration", items)}
              onFirstImageUrlChange={(url) => {
                if (kind === "illustration") setAmbientImageUrl(url)
              }}
              onRegisterRefresh={(fn) => {
                refreshHandlersRef.current.set("illustration", fn)
              }}
            />
          </VStack>
        </RefreshableScrollView>
      </VStack>

      {/* 2. 漫画历史保活容器 */}
      {visitedKinds.has("manga") ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          opacity={kind === "manga" ? 1 : 0}
          zIndex={kind === "manga" ? 1 : 0}
          allowsHitTesting={kind === "manga"}
        >
          <RefreshableScrollView refreshable={() => refreshAllFeeds()}>
            <VStack alignment="leading" spacing={8} padding={{ top: 1 }} frame={{ minHeight: 500, maxWidth: "infinity" }}>
              <HistoryFeed
                kind="manga"
                enabled={isTabActive && kind === "manga"}
                searchWords={searchWords}
                searchQuery={searchQuery}
                selectionMode={selectionMode && kind === "manga"}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                onEnterSelection={handleEnterSelection}
                onIllustSnapshot={(items) => handleIllustSnapshot("manga", items)}
                onFirstImageUrlChange={(url) => {
                  if (kind === "manga") setAmbientImageUrl(url)
                }}
                onRegisterRefresh={(fn) => {
                  refreshHandlersRef.current.set("manga", fn)
                }}
              />
            </VStack>
          </RefreshableScrollView>
        </VStack>
      ) : null}

      {/* 3. 小说历史保活容器 */}
      {visitedKinds.has("novel") ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          opacity={kind === "novel" ? 1 : 0}
          zIndex={kind === "novel" ? 1 : 0}
          allowsHitTesting={kind === "novel"}
        >
          <RefreshableScrollView refreshable={() => refreshAllFeeds()}>
            <VStack alignment="leading" spacing={8} padding={{ top: 1 }} frame={{ minHeight: 500, maxWidth: "infinity" }}>
              <HistoryFeed
                kind="novel"
                enabled={isTabActive && kind === "novel" && !hideNovels}
                searchWords={searchWords}
                searchQuery={searchQuery}
                selectionMode={selectionMode && kind === "novel"}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                onEnterSelection={handleEnterSelection}
                onNovelSnapshot={handleNovelSnapshot}
                onFirstImageUrlChange={(url) => {
                  if (kind === "novel") setAmbientImageUrl(url)
                }}
                onRegisterRefresh={(fn) => {
                  refreshHandlersRef.current.set("novel", fn)
                }}
              />
            </VStack>
          </RefreshableScrollView>
        </VStack>
      ) : null}

      {/* 仅在未开启苹果音乐样式（经典布局）下绘制底部液态玻璃浮动操作胶囊 */}
      {selectionMode && !isAppleMusic ? (
        <VStack zIndex={20} frame={{ maxWidth: "infinity" }}>
          <FloatingSelectionDock items={selectionActions} />
        </VStack>
      ) : null}

      {/* 批量收藏 Sheet（独立挂载，不与「我的足迹」Sheet 及顶栏 toolbar 冲突） */}
      <VStack
        frame={{ width: 0, height: 0 }}
        sheet={{
          isPresented: showBatchBookmarkSheet,
          onChanged: handleBatchSheetChanged,
          content: (
            <BatchBookmarkSheet
              key={`history-batch-sheet-${batchSheetSeq}`}
              kind={kind === "novel" ? "novel" : "illustration"}
              mode="add"
              selectedCount={selectedCount}
              initialRestrict="public"
              sampleTags={selectedSampleTags}
              onApply={handleApplyBatchBookmark}
              onClose={closeBatchBookmarkSheet}
            />
          ),
        }}
      />
    </ZStack>
  )
}

function historyToolbar(props: {
  kind: HistoryKind
  hideNovels: boolean
  isAppleMusic?: boolean
  isSplitViewActive?: boolean
  isFullScreenPad?: boolean
  onKindChange: (kind: HistoryKind) => void
  onClear: () => void
  onOpenAnalytics?: () => void
}) {
  const isClassic = !props.isAppleMusic
  const kindLabel = historyKindTitle(props.kind)
  const fullTitle = `浏览记录 · ${kindLabel}`
  const settings = loadSettings()
  const customTint =
    settings.glassCustomTintEnabled && settings.glassTintColor
      ? (settings.glassTintColor as Color)
      : undefined

  async function handleClearConfirm() {
    try {
      triggerHaptic("light")
    } catch {}
    const targetLabel = historyKindTitle(props.kind)
    let confirmed = false
    if (typeof Dialog !== "undefined" && typeof Dialog.confirm === "function") {
      confirmed = await Dialog.confirm({
        title: `清空${targetLabel}浏览记录`,
        message: `确定要清空全部${targetLabel}浏览记录吗？`,
        confirmLabel: "清空",
        cancelLabel: "取消",
      })
    } else {
      confirmed = true
    }
    if (confirmed) {
      try {
        triggerHaptic("warning")
      } catch {}
      props.onClear()
    }
  }

  const trailingActions = (() => {
    // 1. iPad 宽屏单栏（isFullScreenPad）：展示大热区全称胶囊菜单，消除双层顶栏并统领分类、足迹与清空
    if (props.isFullScreenPad) {
      return (
        <Menu
          key="history-wide-menu"
          label={
            <HStack alignment="center" spacing={4}>
              <Text font="subheadline" fontWeight="semibold">
                {fullTitle}
              </Text>
              <Image
                systemName="chevron.down"
                font="caption2"
                foregroundStyle="secondaryLabel"
              />
            </HStack>
          }
        >
          {props.onOpenAnalytics ? (
            <Button
              title="我的足迹"
              systemImage="chart.xyaxis.line"
              action={props.onOpenAnalytics}
            />
          ) : null}
          <Picker
            title="记录类型"
            value={props.kind}
            onChanged={(v: string) => props.onKindChange(v as HistoryKind)}
          >
            <Label tag="illustration" title="插画" systemImage="photo" />
            <Label tag="manga" title="漫画" systemImage="photo.on.rectangle" />
            {!props.hideNovels && (
              <Label tag="novel" title="小说" systemImage="book" />
            )}
          </Picker>
          <Button
            title={`清空${kindLabel}记录`}
            systemImage="trash"
            role="destructive"
            action={handleClearConfirm}
          />
        </Menu>
      )
    }

    // 2. 分栏双栏模式（isSplitViewActive）：收拢在更多菜单内，避免向左挤压 Tab 胶囊
    if (props.isSplitViewActive) {
      if (props.isAppleMusic) {
        return (
          <Menu key="apple-music-history-menu" label={<Image systemName="ellipsis.circle" />}>
            {props.onOpenAnalytics ? (
              <Button
                title="我的足迹"
                systemImage="chart.xyaxis.line"
                action={props.onOpenAnalytics}
              />
            ) : null}
            <Button
              title={`清空${kindLabel}记录`}
              systemImage="trash"
              role="destructive"
              action={handleClearConfirm}
            />
          </Menu>
        )
      }
      return (
        <Menu key="more-menu" label={<Image systemName="ellipsis.circle" />}>
          {props.onOpenAnalytics ? (
            <Button
              title="我的足迹"
              systemImage="chart.xyaxis.line"
              action={props.onOpenAnalytics}
            />
          ) : null}
          <Picker
            title="记录类型"
            value={props.kind}
            onChanged={(v: string) => props.onKindChange(v as HistoryKind)}
          >
            <Label tag="illustration" title="插画" systemImage="photo" />
            <Label tag="manga" title="漫画" systemImage="photo.on.rectangle" />
            {!props.hideNovels && (
              <Label tag="novel" title="小说" systemImage="book" />
            )}
          </Picker>
          <Button
            title={`清空${kindLabel}记录`}
            systemImage="trash"
            role="destructive"
            action={handleClearConfirm}
          />
        </Menu>
      )
    }

    // 2. 单栏模式（iPhone 真机 / iPad 台前调度窄窗 / iPad 全屏单栏）：平铺展开按钮
    if (props.isAppleMusic) {
      // 苹果音乐样式：底栏已有配件切换分类，顶栏平铺「我的足迹」和「清空记录」双按钮
      const actions: any[] = []
      if (props.onOpenAnalytics) {
        actions.push(
          <Button
            key="history-analytics-btn"
            action={props.onOpenAnalytics}
          >
            <Image systemName="chart.xyaxis.line" />
          </Button>
        )
      }
      actions.push(
        <Button
          key="history-clear-btn"
          role="destructive"
          tint={customTint ?? "systemRed"}
          action={handleClearConfirm}
        >
          <Image
            systemName="trash"
            foregroundStyle={customTint ?? "systemRed"}
          />
        </Button>
      )
      return actions
    }

    // 经典样式单栏（iPhone / 台前调度窄窗）：收拢为单一更多菜单，避免挤压中间标题「浏览记录 · 分类」
    return (
      <Menu key="history-classic-more-menu" label={<Image systemName="ellipsis.circle" />}>
        {props.onOpenAnalytics ? (
          <Button
            title="我的足迹"
            systemImage="chart.xyaxis.line"
            action={props.onOpenAnalytics}
          />
        ) : null}
        <Picker
          title="记录类型"
          value={props.kind}
          onChanged={(v: string) => props.onKindChange(v as HistoryKind)}
        >
          <Label tag="illustration" title="插画" systemImage="photo" />
          <Label tag="manga" title="漫画" systemImage="photo.on.rectangle" />
          {!props.hideNovels && (
            <Label tag="novel" title="小说" systemImage="book" />
          )}
        </Picker>
        <Button
          title={`清空${kindLabel}记录`}
          systemImage="trash"
          role="destructive"
          action={handleClearConfirm}
        />
      </Menu>
    )
  })()

  return {
    principal: props.isFullScreenPad ? undefined : (
      <Text font="title2" fontWeight="bold">
        {isClassic ? fullTitle : "浏览记录"}
      </Text>
    ),
    topBarTrailing: trailingActions,
  }
}

function historyKindTitle(kind: HistoryKind): string {
  switch (kind) {
    case "illustration":
      return "插画"
    case "manga":
      return "漫画"
    case "novel":
      return "小说"
  }
}



function IllustHistoryFeed(props: {
  kind: "illustration" | "manga"
  enabled?: boolean
  searchQuery?: string
  searchWords?: ReadonlyArray<string>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
  onIllustSnapshot?: (items: HistoryIllustItem[]) => void
  onFirstImageUrlChange?: (url: string | null) => void
  onRegisterRefresh?: (fn: () => Promise<void>) => void
}) {
  const {
    kind,
    enabled = true,
    searchQuery = "",
    searchWords,
    selectionMode = false,
    selectedIds,
    onToggleSelect,
    onEnterSelection,
    onIllustSnapshot,
    onFirstImageUrlChange,
    onRegisterRefresh,
  } = props
  const queryWords = useMemo(() => searchWords ?? parseHistoryQuery(searchQuery), [searchWords, searchQuery])
  const readItems = useHistorySearchItems(kind, () => loadHistoryIllusts(kind))

  const paged = usePagedList<HistoryIllustItem>({
    enabled,
    first: async () => {
      const items = readItems()
      const filtered = queryWords.length > 0
        ? items.filter((item) => matchesHistoryWords(item, queryWords))
        : items
      return {
        items: filtered,
        nextURL: null,
      }
    },
    filter: filterHistoryIllusts,
    deps: ["history", kind, searchQuery],
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(cardThumbUrlOf)).cancel,
  })

  const pagedRef = useLatest(paged)
  const searchWordsRef = useLatest(queryWords)
  const displayedIdsRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    displayedIdsRef.current = new Set(paged.items.map((i) => Number(i.id)))
  }, [paged.items])

  useEffect(() => {
    return onHistoryEntryRecorded((entry) => {
      if (entry.kind !== "illust") return

      const isManga = entry.illustration.type === "manga"
      // 分类精准对齐：漫画容器只收漫画，插画容器只收插画
      if (kind === "manga" ? !isManga : isManga) return

      const illust = entry.illustration
      cacheIllust(illust)
      const currentWords = searchWordsRef.current

      if (displayedIdsRef.current.has(illust.id)) {
        // 老作品安静回看：数据层已落盘并更新 viewedAt，视图保持不动，标记待重排
        markHistoryRevisitDirty()
      } else {
        // 新探索作品：实时增量置顶追加到列表最上方
        const item: HistoryIllustItem = {
          ...illust,
          viewedAt: entry.viewedAt,
        }
        if (matchesHistoryWords(item, currentWords)) {
          displayedIdsRef.current.add(illust.id)
          pagedRef.current.prependItems([item])
        }
      }
    })
  }, [kind])

  useEffect(() => {
    let url: string | null = null
    if (paged.items[0]) url = cardThumbUrlOf(paged.items[0])
    if (url) {
      onFirstImageUrlChange?.(url)
    } else if (!paged.initialLoading && paged.items.length === 0) {
      onFirstImageUrlChange?.(null)
    }
  }, [
    paged.items[0]?.id,
    paged.initialLoading,
    paged.items.length,
    onFirstImageUrlChange,
  ])

  useEffect(() => {
    onRegisterRefresh?.(async () => {
      await refreshHistoryFromCloud()
      await paged.refresh()
    })
  }, [paged.refresh, onRegisterRefresh])

  useEffect(() => {
    onIllustSnapshot?.(paged.items)
  }, [paged.items, onIllustSnapshot])

  return (
    <VStack alignment="leading" spacing={10}>
      <IllustHistoryContent
        paged={paged}
        kind={kind}
        searchQuery={searchQuery}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        onToggleSelect={onToggleSelect}
        onEnterSelection={onEnterSelection}
      />
    </VStack>
  )
}

function NovelHistoryFeed(props: {
  enabled?: boolean
  searchQuery?: string
  searchWords?: ReadonlyArray<string>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
  onNovelSnapshot?: (items: HistoryNovelItem[]) => void
  onFirstImageUrlChange?: (url: string | null) => void
  onRegisterRefresh?: (fn: () => Promise<void>) => void
}) {
  const {
    enabled = true,
    searchQuery = "",
    searchWords,
    selectionMode = false,
    selectedIds,
    onToggleSelect,
    onEnterSelection,
    onNovelSnapshot,
    onFirstImageUrlChange,
    onRegisterRefresh,
  } = props
  const queryWords = useMemo(() => searchWords ?? parseHistoryQuery(searchQuery), [searchWords, searchQuery])
  const readItems = useHistorySearchItems("novel", loadHistoryNovels)

  const paged = usePagedList<HistoryNovelItem>({
    enabled,
    first: async () => {
      const items = readItems()
      const filtered = queryWords.length > 0
        ? items.filter((item) => matchesHistoryWords(item, queryWords))
        : items
      return {
        items: filtered,
        nextURL: null,
      }
    },
    filter: filterHistoryNovels,
    deps: ["history", "novel", searchQuery],
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(novelThumbUrlOf)).cancel,
  })

  const pagedRef = useLatest(paged)
  const searchWordsRef = useLatest(queryWords)
  const displayedIdsRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    displayedIdsRef.current = new Set(paged.items.map((i) => Number(i.id)))
  }, [paged.items])

  useEffect(() => {
    return onHistoryEntryRecorded((entry) => {
      if (entry.kind !== "novel") return

      const novel = entry.novel
      cacheNovel(novel)
      const currentWords = searchWordsRef.current

      if (displayedIdsRef.current.has(novel.id)) {
        // 老小说安静回看：数据层已落盘并更新 viewedAt，视图保持不动，标记待重排
        markHistoryRevisitDirty()
      } else {
        // 新探索小说（包括沉浸阅读器连读新章节）：实时增量置顶追加到列表最上方
        const item: HistoryNovelItem = {
          ...novel,
          viewedAt: entry.viewedAt,
        }
        if (matchesHistoryWords(item, currentWords)) {
          displayedIdsRef.current.add(novel.id)
          pagedRef.current.prependItems([item])
        }
      }
    })
  }, [])

  useEffect(() => {
    let url: string | null = null
    if (paged.items[0]) url = novelThumbUrlOf(paged.items[0])
    if (url) {
      onFirstImageUrlChange?.(url)
    } else if (!paged.initialLoading && paged.items.length === 0) {
      onFirstImageUrlChange?.(null)
    }
  }, [
    paged.items[0]?.id,
    paged.initialLoading,
    paged.items.length,
    onFirstImageUrlChange,
  ])

  useEffect(() => {
    onRegisterRefresh?.(async () => {
      await refreshHistoryFromCloud()
      await paged.refresh()
    })
  }, [paged.refresh, onRegisterRefresh])

  useEffect(() => {
    onNovelSnapshot?.(paged.items)
  }, [paged.items, onNovelSnapshot])

  return (
    <VStack alignment="leading" spacing={10}>
      <NovelHistoryContent
        paged={paged}
        searchQuery={searchQuery}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        onToggleSelect={onToggleSelect}
        onEnterSelection={onEnterSelection}
      />
    </VStack>
  )
}

function HistoryFeed(props: {
  kind: HistoryKind
  enabled?: boolean
  searchQuery?: string
  searchWords?: ReadonlyArray<string>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
  onIllustSnapshot?: (items: HistoryIllustItem[]) => void
  onNovelSnapshot?: (items: HistoryNovelItem[]) => void
  onFirstImageUrlChange?: (url: string | null) => void
  onRegisterRefresh?: (fn: () => Promise<void>) => void
}) {
  if (props.kind === "novel") {
    return (
      <NovelHistoryFeed
        enabled={props.enabled}
        searchQuery={props.searchQuery}
        searchWords={props.searchWords}
        selectionMode={props.selectionMode}
        selectedIds={props.selectedIds}
        onToggleSelect={props.onToggleSelect}
        onEnterSelection={props.onEnterSelection}
        onNovelSnapshot={props.onNovelSnapshot}
        onFirstImageUrlChange={props.onFirstImageUrlChange}
        onRegisterRefresh={props.onRegisterRefresh}
      />
    )
  }

  return (
    <IllustHistoryFeed
      kind={props.kind}
      enabled={props.enabled}
      searchQuery={props.searchQuery}
      searchWords={props.searchWords}
      selectionMode={props.selectionMode}
      selectedIds={props.selectedIds}
      onToggleSelect={props.onToggleSelect}
      onEnterSelection={props.onEnterSelection}
      onIllustSnapshot={props.onIllustSnapshot}
      onFirstImageUrlChange={props.onFirstImageUrlChange}
      onRegisterRefresh={props.onRegisterRefresh}
    />
  )
}

function IllustHistoryContent(props: {
  paged: ReturnType<typeof usePagedList<HistoryIllustItem>>
  kind: "illustration" | "manga"
  searchQuery?: string
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
}) {
  const {
    paged,
    kind,
    searchQuery = "",
    selectionMode = false,
    selectedIds,
    onToggleSelect,
    onEnterSelection,
  } = props

  const handleToggleIllustSelect = useCallback(
    (illust: PixivIllustration) => onToggleSelect?.(illust.id),
    [onToggleSelect]
  )
  const handleEnterIllustSelection = useCallback(
    (illust: PixivIllustration) => onEnterSelection?.(illust.id),
    [onEnterSelection]
  )

  const footerTextOf = useCallback((illust: PixivIllustration) => {
    const viewedAt = (illust as HistoryIllustItem).viewedAt
    return viewedAt ? formatDate(new Date(viewedAt).toISOString()) : undefined
  }, [])

  const contextMenuOf = useCallback((illust: PixivIllustration) => ({
    menuItems: (
      <Group>
        <Button
          title="删除记录"
          systemImage="trash"
          role="destructive"
          action={() => {
            removeHistoryEntry("illust", illust.id)
            paged.refresh()
          }}
        />
      </Group>
    ),
  }), [paged])

  const isSearching = Boolean(searchQuery.trim())

  if (paged.items.length === 0 && !paged.initialLoading) {
    if (paged.hasFilteredContent) {
      return (
        <EmptyView
          text="当前页面部分作品被内容显示设置过滤，暂时无法显示"
          systemImage="eye.slash"
        />
      )
    }
    if (isSearching) {
      return (
        <EmptyView
          text={`未找到与 「${searchQuery.trim()}」 相关的${kind === "manga" ? "漫画" : "插画"}浏览记录`}
          systemImage="magnifyingglass"
        />
      )
    }
    const text =
      kind === "manga"
        ? "暂无漫画浏览记录"
        : "暂无插画浏览记录"
    return (
      <EmptyView
        text={text}
        systemImage={kind === "manga" ? "photo.on.rectangle" : "photo"}
      />
    )
  }

  return (
    <VStack alignment="leading" spacing={8} frame={{ minHeight: 500, maxWidth: "infinity" }}>
      {paged.hasFilteredContent ? <FilteredContentNotice isNovel={false} /> : null}
      <IllustFlowFeed
        items={paged.items}
        onLoadMore={paged.loadMore}
        hasMore={paged.hasMore}
        isLoading={paged.loadingMore}
        loadMoreError={paged.loadMoreError}
        onRetryLoadMore={paged.retryLoadMore}
        footerTextOf={footerTextOf}
        contextMenuOf={contextMenuOf}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleIllustSelect}
        onEnterSelection={handleEnterIllustSelection}
      />
    </VStack>
  )
}

function NovelHistoryContent(props: {
  paged: ReturnType<typeof usePagedList<HistoryNovelItem>>
  searchQuery?: string
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
}) {
  const {
    paged,
    searchQuery = "",
    selectionMode = false,
    selectedIds,
    onToggleSelect,
    onEnterSelection,
  } = props

  const isSearching = Boolean(searchQuery.trim())

  if (paged.items.length === 0 && !paged.initialLoading) {
    if (paged.hasFilteredContent) {
      return (
        <EmptyView
          text="当前页面部分小说被内容显示设置过滤，暂时无法显示"
          systemImage="eye.slash"
        />
      )
    }
    if (isSearching) {
      return (
        <EmptyView
          text={`未找到与 「${searchQuery.trim()}」 相关的小说浏览记录`}
          systemImage="magnifyingglass"
        />
      )
    }
    return (
      <EmptyView
        text="暂无小说浏览记录"
        systemImage="book"
      />
    )
  }

  const lastNovel = paged.items[paged.items.length - 1]

  return (
    <VStack alignment="leading" spacing={8} frame={{ minHeight: 500, maxWidth: "infinity" }}>
      {paged.hasFilteredContent ? <FilteredContentNotice isNovel={true} /> : null}
      <LazyVStack alignment="leading" spacing={8} padding={{ horizontal: 8 }}>
        {paged.items.map((entry, index) => (
          <NovelCard
            key={entry.id}
            novel={entry}
            priority={index}
            footerText={formatDate(new Date(entry.viewedAt).toISOString())}
            selectionMode={selectionMode}
            multiSelected={selectionMode ? Boolean(selectedIds?.has(entry.id)) : false}
            onToggleSelect={() => onToggleSelect?.(entry.id)}
            onEnterSelection={() => onEnterSelection?.(entry.id)}
            contextMenu={{
              menuItems: (
                <Group>
                  <Button
                    title="删除记录"
                    systemImage="trash"
                    role="destructive"
                    action={() => {
                      removeHistoryEntry("novel", entry.id)
                      paged.refresh()
                    }}
                  />
                </Group>
              ),
            }}
          />
        ))}
        {lastNovel ? (
          <LoadMoreTrigger
            anchor={lastNovel.id}
            onLoadMore={paged.loadMore}
            hasMore={paged.hasMore}
            isLoading={paged.loadingMore}
            loadMoreError={paged.loadMoreError}
            onRetry={paged.retryLoadMore}
          />
        ) : null}
      </LazyVStack>
    </VStack>
  )
}
