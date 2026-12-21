import {
  Button,
  Device,
  HStack,
  Image,
  Label,
  LazyVStack,
  Menu,
  Picker,
  ScrollView,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
  ZStack,
} from "scripting"
import { useDualRoute } from "./DualRouteContext"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import {
  bookmarkTags,
  bookmarks,
  nextIllustrations,
  nextNovels,
  novelBookmarkTags,
  userNovelBookmarks,
} from "../api/pixiv"
import { session } from "../api/session"
import { cardThumbUrlOf, novelThumbUrlOf, prefetch } from "../image/imageLoader"
import {
  loadSettings,
  onSettingsChanged,
} from "../store/settings"
import {
  isIllustContentVisible,
  isNovelContentVisible,
} from "../store/contentFilter"
import {
  getCachedIllustBookmark,
  getCachedNovelBookmark,
} from "../store/bookmarkSync"
import { useAsyncGuard, useLatest, usePagedList, currentBatchSize, useLayoutMetrics, IPAD_WIDE_MIN_WIDTH } from "./Hooks"
import { useExperimentalAmbientPalette, getLastActiveAmbientImageUrl, recordActiveAmbientImageUrl } from "./ambient"
import type { PixivBookmarkTag, PixivIllustration, PixivNovel } from "../types"
import {
  BatchBookmarkSheet,
  EmptyView,
  ErrorView,
  FilteredContentNotice,
  FloatingSelectionDock,
  LoadingView,
  LoadMoreTrigger,
  IllustFlowFeed,
  NovelCard,
  RefreshableScrollView,
  alertBatchResult,
  batchApplyBookmarks,
  batchDownloadIllusts,
  batchDownloadNovels,
  batchRemoveBookmarks,
  confirmBatchAction,
  selectionToolbar,
  type BatchBookmarkOptions,
} from "./components"

import { TagFilterBar } from "./TagFilterBar"
import {
  getActiveTabKind,
  onActiveTabChanged,
  requestPixivRoute,
  type PixivTabKind,
} from "../store/routeNavigation"
import {
  DockActionBar,
  DockSegmentedBar,
  librarySegmentedItems,
  useRegisterBottomAccessory,
  type DockActionItem,
} from "./bottomAccessory"
import { PixivisionBookmarksContent } from "./PixivisionBookmarks"
import {
  removePixivisionBookmarks,
  type PixivisionBookmarkItem,
} from "../store/pixivisionBookmarks"
import { triggerHaptic } from "../platform/haptics"

declare const ShareSheet: any

type Visibility = "public" | "private"
type LibraryKind = "illustration" | "novel" | "pixivision"

const MAX_TAG_CHIPS = 20

export function LibraryView(props?: { initialKind?: LibraryKind }) {
  const [hideNovels, setHideNovels] = useState(() => loadSettings().hideNovels)
  const [kind, setKind] = useState<LibraryKind>(() => props?.initialKind ?? "illustration")
  const [restrict, setRestrict] = useState<Visibility>("public")
  const [isAscending, setIsAscending] = useState(false)
  const [pageLayout, setPageLayout] = useState(() => loadSettings().pageLayout)
  const isAppleMusic = pageLayout === "appleMusic"
  const [ambientImageUrl, setAmbientImageUrl] = useState<string | null>(
    () => getLastActiveAmbientImageUrl()
  )
  const [visitedKinds, setVisitedKinds] = useState<Set<LibraryKind>>(() => new Set([kind]))

  useEffect(() => {
    if (ambientImageUrl) {
      recordActiveAmbientImageUrl(ambientImageUrl)
    }
  }, [ambientImageUrl])

  useEffect(() => {
    setVisitedKinds((prev) => {
      if (prev.has(kind)) return prev
      const next = new Set(prev)
      next.add(kind)
      return next
    })
  }, [kind])
  const { ambientBackground } = useExperimentalAmbientPalette(ambientImageUrl)
  const refreshHandlerRef = useRef<() => Promise<void>>(() => Promise.resolve())
  const illustRefreshRef = useRef<() => Promise<void>>(() => Promise.resolve())
  const novelRefreshRef = useRef<() => Promise<void>>(() => Promise.resolve())
  const illustReapplyRef = useRef<() => void>(() => {})
  const novelReapplyRef = useRef<() => void>(() => {})

  // 多选模式状态
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [batchBusyText, setBatchBusyText] = useState<string | null>(null)
  const [showBatchBookmarkSheet, setShowBatchBookmarkSheet] = useState(false)
  const showBatchBookmarkSheetRef = useLatest(showBatchBookmarkSheet)
  const [batchSheetSeq, setBatchSheetSeq] = useState(0)
  const sheetDismissGuardUntilRef = useRef(0)
  const ownerTabRef = useRef<PixivTabKind>(getActiveTabKind())
  const illustItemsRef = useRef<PixivIllustration[]>([])
  const novelItemsRef = useRef<PixivNovel[]>([])
  const pixivisionItemsRef = useRef<PixivisionBookmarkItem[]>([])
  const illustActiveTagSnapshotRef = useRef<string | null>(null)
  const novelActiveTagSnapshotRef = useRef<string | null>(null)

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

  // 切换分类或公开/私密范围时退出多选，避免跨列表误操作
  useEffect(() => {
    exitSelectionMode()
  }, [kind, restrict, exitSelectionMode])

  // 切走底栏 Tab 时清除已选并退出多选
  useEffect(() => {
    return onActiveTabChanged((nextTab: PixivTabKind) => {
      if (nextTab !== ownerTabRef.current) {
        exitSelectionMode()
      }
    })
  }, [exitSelectionMode])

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

  const handleIllustItemsSnapshot = useCallback((items: PixivIllustration[]) => {
    illustItemsRef.current = items
  }, [])

  const handleNovelItemsSnapshot = useCallback((items: PixivNovel[]) => {
    novelItemsRef.current = items
  }, [])

  const handlePixivisionItemsSnapshot = useCallback((items: PixivisionBookmarkItem[]) => {
    pixivisionItemsRef.current = items
  }, [])

  const selectedSampleTags = useMemo(() => {
    if (!showBatchBookmarkSheet) return undefined
    if (kind === "illustration") {
      return illustItemsRef.current
        .filter((it) => selectedIds.has(it.id))
        .flatMap((it) => it.tags ?? [])
    }
    if (kind === "novel") {
      return novelItemsRef.current
        .filter((it) => selectedIds.has(it.id))
        .flatMap((it) => it.tags ?? [])
    }
    return undefined
  }, [showBatchBookmarkSheet, kind, selectedIds])

  const handleBatchDownload = useCallback(() => {
    if (isBusy || selectedIds.size === 0) return
    if (kind === "illustration") {
      const targets = illustItemsRef.current.filter((it) => selectedIds.has(it.id))
      if (targets.length === 0) return
      triggerHaptic("medium")
      exitSelectionMode()
      void batchDownloadIllusts(targets, "我的收藏").catch((e: any) => {
        if (e?.name !== "TaskAbortError") {
          void alertBatchResult("批量下载失败", e?.message || "请检查网络或相册权限后重试")
        }
      })
    } else if (kind === "novel") {
      const targets = novelItemsRef.current.filter((it) => selectedIds.has(it.id))
      if (targets.length === 0) return
      triggerHaptic("medium")
      exitSelectionMode()
      void batchDownloadNovels(targets, "我的收藏").catch((e: any) => {
        if (e?.name !== "TaskAbortError") {
          void alertBatchResult("批量导出失败", e?.message || "请检查网络后重试")
        }
      })
    }
  }, [isBusy, selectedIds, kind, exitSelectionMode])

  const buildWebContext = useCallback(
    (targetKind: "illustration" | "novel", ids: ReadonlyArray<number>) => {
      const idSet = new Set(ids)
      const list = targetKind === "illustration" ? illustItemsRef.current : novelItemsRef.current
      const indexHints: number[] = []
      for (let i = 0; i < list.length; i++) {
        if (idSet.has(list[i].id)) indexHints.push(i)
      }
      return {
        currentRestrict: restrict,
        activeTag:
          targetKind === "illustration"
            ? illustActiveTagSnapshotRef.current
            : novelActiveTagSnapshotRef.current,
        indexHints,
      }
    },
    [restrict]
  )

  const handleApplyBatchBookmark = useCallback(
    async (options: BatchBookmarkOptions) => {
      if (kind === "pixivision") return
      const ids = Array.from(selectedIds)
      if (ids.length === 0) return
      setBatchBusyText(`保存中 0/${ids.length}`)
      try {
        const res = await batchApplyBookmarks({
          kind,
          ids,
          restrict: options.restrict,
          tags: options.tags,
          tagMode: options.tagMode,
          webContext: buildWebContext(kind, ids),
          onProgress: (done, total) => setBatchBusyText(`保存中 ${done}/${total}`),
        })
        triggerHaptic(res.failedCount === 0 ? "success" : "warning")
        sheetDismissGuardUntilRef.current = Date.now() + 450
        exitSelectionMode()
        if (res.successCount > 0) {
          setTimeout(() => {
            if (kind === "illustration") {
              void illustRefreshRef.current()
            } else {
              void novelRefreshRef.current()
            }
          }, 300)
        }
        if (res.failedCount > 0) {
          const detail = res.firstError ? `（${res.firstError}）` : ""
          void alertBatchResult(
            "部分收藏更新失败",
            `已完成 ${res.successCount}/${res.totalCount} 项，${res.failedCount} 项失败${detail}。`
          )
        }
      } finally {
        setBatchBusyText(null)
      }
    },
    [kind, selectedIds, buildWebContext, exitSelectionMode]
  )

  const handleBatchRemoveBookmarks = useCallback(async () => {
    if (isBusy || selectedIds.size === 0) return
    const ids = Array.from(selectedIds)
    const confirmed = await confirmBatchAction(
      "取消收藏",
      `确定取消收藏已选中的 ${ids.length} 项吗？`,
      "取消收藏"
    )
    if (!confirmed) return
    triggerHaptic("warning")

    if (kind === "pixivision") {
      removePixivisionBookmarks(ids)
      exitSelectionMode()
      return
    }

    setBatchBusyText(`取消中 0/${ids.length}`)
    try {
      const res = await batchRemoveBookmarks({
        kind,
        ids,
        webContext: buildWebContext(kind, ids),
        onProgress: (done, total) => setBatchBusyText(`取消中 ${done}/${total}`),
      })
      triggerHaptic(res.failedCount === 0 ? "success" : "warning")
      exitSelectionMode()
      if (kind === "illustration") {
        illustReapplyRef.current()
      } else {
        novelReapplyRef.current()
      }
      if (res.failedCount > 0) {
        const detail = res.firstError ? `（${res.firstError}）` : ""
        void alertBatchResult(
          "部分取消收藏失败",
          `已取消 ${res.successCount}/${res.totalCount} 项，${res.failedCount} 项失败${detail}。`
        )
      }
    } finally {
      setBatchBusyText(null)
    }
  }, [isBusy, selectedIds, kind, buildWebContext, exitSelectionMode])

  const handleBatchSharePixivision = useCallback(() => {
    if (isBusy || selectedIds.size === 0) return
    const urls = pixivisionItemsRef.current
      .filter((it) => selectedIds.has(it.id))
      .map((it) => `https://www.pixivision.net/zh/a/${it.id}`)
    if (urls.length === 0) return
    triggerHaptic("selection")
    void ShareSheet.present(urls)
  }, [isBusy, selectedIds])

  const selectionActions = useMemo<DockActionItem[]>(() => {
    const disabled = isBusy || selectedCount === 0
    if (kind === "pixivision") {
      return [
        {
          key: "batch-share",
          label: "分享",
          icon: "square.and.arrow.up",
          disabled,
          action: handleBatchSharePixivision,
        },
        {
          key: "batch-unbookmark",
          label: "取消收藏",
          icon: "heart.slash",
          color: "systemRed",
          disabled,
          action: () => void handleBatchRemoveBookmarks(),
        },
      ]
    }
    return [
      {
        key: "batch-download",
        label: "下载",
        icon: "square.and.arrow.down",
        disabled,
        action: handleBatchDownload,
      },
      {
        key: "batch-tags",
        label: "改标签",
        icon: "tag",
        disabled,
        action: () => {
          triggerHaptic("selection")
          openBatchBookmarkSheet()
        },
      },
      {
        key: "batch-unbookmark",
        label: "取消收藏",
        icon: "heart.slash",
        color: "systemRed",
        disabled,
        action: () => void handleBatchRemoveBookmarks(),
      },
    ]
  }, [
    isBusy,
    selectedCount,
    kind,
    handleBatchDownload,
    openBatchBookmarkSheet,
    handleBatchRemoveBookmarks,
    handleBatchSharePixivision,
  ])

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

  const libraryItems = useMemo<Array<{ tag: LibraryKind; label: string }>>(
    () => librarySegmentedItems<LibraryKind>(hideNovels),
    [hideNovels]
  )

  const layoutMetrics = useLayoutMetrics()
  const { isSplitViewActive } = useDualRoute()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layoutMetrics.width >= IPAD_WIDE_MIN_WIDTH

  useRegisterBottomAccessory(
    "library",
    selectionMode ? (
      <DockActionBar items={selectionActions} />
    ) : libraryItems.length <= 1 ? null : (
      <DockSegmentedBar
        items={libraryItems}
        value={kind}
        onChanged={setKind}
      />
    ),
    isAppleMusic
  )

  return (
    <ZStack
      alignment="bottom"
      navigationBarTitleDisplayMode="inline"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      background={ambientBackground}
      onDisappear={() => {
        if (!showBatchBookmarkSheetRef.current) {
          exitSelectionMode()
        }
      }}
      toolbar={
        selectionMode
          ? selectionToolbar({
              selectedCount,
              busyText: batchBusyText,
              onCancel: handleCancelSelection,
              onDone: exitSelectionMode,
            })
          : libraryToolbar({
              kind,
              hideNovels,
              isAppleMusic,
              restrict,
              isAscending,
              isFullScreenPad,
              onKindChange: setKind,
              onRestrictChange: setRestrict,
              onAscendingChange: setIsAscending,
            })
      }
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    >
      {/* 1. 插画·漫画收藏 */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        opacity={kind === "illustration" ? 1 : 0}
        zIndex={kind === "illustration" ? 1 : 0}
        allowsHitTesting={kind === "illustration"}
      >
        <RefreshableScrollView refreshable={() => refreshHandlerRef.current()}>
          <VStack alignment="leading" spacing={8}>
            <LibraryFeed
              key={`library-illust:${restrict}`}
              kind="illustration"
              restrict={restrict}
              selectionMode={selectionMode && kind === "illustration"}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onEnterSelection={handleEnterSelection}
              onTagChanged={exitSelectionMode}
              onActiveTagSnapshot={(tag) => {
                illustActiveTagSnapshotRef.current = tag
              }}
              onIllustItemsSnapshot={handleIllustItemsSnapshot}
              onFirstImageUrlChange={(url) => {
                if (kind === "illustration") setAmbientImageUrl(url)
              }}
              onRegisterRefresh={(fn) => {
                illustRefreshRef.current = fn
                if (kind === "illustration") refreshHandlerRef.current = fn
              }}
              onRegisterReapplyFilter={(fn) => {
                illustReapplyRef.current = fn
              }}
            />
          </VStack>
        </RefreshableScrollView>
      </VStack>

      {/* 2. 小说收藏 */}
      {!hideNovels && visitedKinds.has("novel") ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          opacity={kind === "novel" ? 1 : 0}
          zIndex={kind === "novel" ? 1 : 0}
          allowsHitTesting={kind === "novel"}
        >
          <RefreshableScrollView refreshable={() => refreshHandlerRef.current()}>
            <VStack alignment="leading" spacing={8}>
              <LibraryFeed
                key={`library-novel:${restrict}`}
                kind="novel"
                restrict={restrict}
                selectionMode={selectionMode && kind === "novel"}
                selectedIds={selectedIds}
                onToggleSelect={handleToggleSelect}
                onEnterSelection={handleEnterSelection}
                onTagChanged={exitSelectionMode}
                onActiveTagSnapshot={(tag) => {
                  novelActiveTagSnapshotRef.current = tag
                }}
                onNovelItemsSnapshot={handleNovelItemsSnapshot}
                onFirstImageUrlChange={(url) => {
                  if (kind === "novel") setAmbientImageUrl(url)
                }}
                onRegisterRefresh={(fn) => {
                  novelRefreshRef.current = fn
                  if (kind === "novel") refreshHandlerRef.current = fn
                }}
                onRegisterReapplyFilter={(fn) => {
                  novelReapplyRef.current = fn
                }}
              />
            </VStack>
          </RefreshableScrollView>
        </VStack>
      ) : null}

      {/* 3. 特辑收藏 */}
      {visitedKinds.has("pixivision") ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          opacity={kind === "pixivision" ? 1 : 0}
          zIndex={kind === "pixivision" ? 1 : 0}
          allowsHitTesting={kind === "pixivision"}
        >
          <PixivisionBookmarksContent
            isAscending={isAscending}
            selectionMode={selectionMode && kind === "pixivision"}
            selectedIds={selectedIds}
            onToggleSelect={handleToggleSelect}
            onEnterSelection={handleEnterSelection}
            onItemsSnapshot={handlePixivisionItemsSnapshot}
            onFirstImageUrlChange={(url) => {
              if (kind === "pixivision") setAmbientImageUrl(url)
            }}
          />
        </VStack>
      ) : null}

      {/* 仅在未开启苹果音乐样式（经典布局）下绘制底部液态玻璃浮动操作胶囊 */}
      {selectionMode && !isAppleMusic ? (
        <VStack zIndex={20} frame={{ maxWidth: "infinity" }}>
          <FloatingSelectionDock items={selectionActions} />
        </VStack>
      ) : null}

      {/* 批量编辑标签 Sheet（独立占位节点挂载，与主 ZStack toolbar 彻底隔离，防止关闭误触「全选」） */}
      <VStack
        frame={{ width: 0, height: 0 }}
        sheet={{
          isPresented: showBatchBookmarkSheet && kind !== "pixivision",
          onChanged: handleBatchSheetChanged,
          content: (
            <BatchBookmarkSheet
              key={`library-batch-sheet-${batchSheetSeq}`}
              kind={kind === "novel" ? "novel" : "illustration"}
              mode="edit"
              selectedCount={selectedCount}
              initialRestrict={restrict}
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

function libraryToolbar(props: {
  kind: LibraryKind
  hideNovels: boolean
  isAppleMusic?: boolean
  restrict: Visibility
  isAscending: boolean
  isFullScreenPad?: boolean
  onKindChange: (kind: LibraryKind) => void
  onRestrictChange: (restrict: Visibility) => void
  onAscendingChange: (isAscending: boolean) => void
}) {
  const isClassic = !props.isAppleMusic
  const kindLabel =
    props.kind === "illustration"
      ? "插画·漫画"
      : props.kind === "novel"
      ? "小说"
      : "特辑"

  const fullTitle = `我的收藏 · ${kindLabel}`

  const scopeLabel =
    props.kind === "pixivision"
      ? "我的收藏"
      : props.restrict === "private"
      ? "私密收藏"
      : "公开收藏"

  const wideMenuTitle = `${scopeLabel} · ${kindLabel}`

  const trailingMenuLabel = props.isFullScreenPad ? (
    <HStack alignment="center" spacing={4}>
      <Text font="subheadline" fontWeight="semibold">
        {wideMenuTitle}
      </Text>
      <Image
        systemName="chevron.down"
        font="caption2"
        foregroundStyle="secondaryLabel"
      />
    </HStack>
  ) : (
    <Image systemName="ellipsis.circle" />
  )

  const showKindPicker = isClassic || props.isFullScreenPad

  return {
    principal: props.isFullScreenPad ? undefined : (
      <Text font="title2" fontWeight="bold">
        {isClassic ? fullTitle : "我的收藏"}
      </Text>
    ),
    topBarTrailing: [
      <Menu key="more-menu" label={trailingMenuLabel}>
        {showKindPicker && (
          <Picker
            title="收藏类型"
            value={props.kind}
            onChanged={(value: string) => props.onKindChange(value as LibraryKind)}
          >
            <Label tag="illustration" title="插画·漫画" systemImage="photo.on.rectangle" />
            {!props.hideNovels && (
              <Label tag="novel" title="小说" systemImage="book" />
            )}
            <Label tag="pixivision" title="特辑" systemImage="rectangle.stack" />
          </Picker>
        )}
        {props.kind === "pixivision" ? (
          <Picker
            title="排序方式"
            value={props.isAscending ? "asc" : "desc"}
            onChanged={(value: string) => props.onAscendingChange(value === "asc")}
          >
            <Label tag="desc" title="最新在前" systemImage="arrow.down" />
            <Label tag="asc" title="最早在前" systemImage="arrow.up" />
          </Picker>
        ) : (
          <Picker
            title="收藏范围"
            value={props.restrict}
            onChanged={(value: string) => props.onRestrictChange(value as Visibility)}
          >
            <Label tag="public" title="公开收藏" systemImage="globe" />
            <Label tag="private" title="私密收藏" systemImage="lock" />
          </Picker>
        )}
      </Menu>,
    ],
  }
}

// 收藏标签筛选已由统一的 TagFilterBar 承载（数据源 = 官方 App API，与官方 App「我的收藏」口径一致）



function LibraryFeed(props: {
  kind: LibraryKind
  restrict: Visibility
  selectionMode?: boolean
  selectedIds?: ReadonlySet<number>
  onToggleSelect?: (id: number) => void
  onEnterSelection?: (id: number) => void
  onTagChanged?: () => void
  onActiveTagSnapshot?: (tag: string | null) => void
  onIllustItemsSnapshot?: (items: PixivIllustration[]) => void
  onNovelItemsSnapshot?: (items: PixivNovel[]) => void
  onFirstImageUrlChange?: (url: string | null) => void
  onRegisterRefresh?: (fn: () => Promise<void>) => void
  onRegisterReapplyFilter?: (fn: () => void) => void
}) {
  const {
    kind,
    restrict,
    selectionMode = false,
    selectedIds,
    onToggleSelect,
    onEnterSelection,
    onTagChanged,
    onActiveTagSnapshot,
    onIllustItemsSnapshot,
    onNovelItemsSnapshot,
    onFirstImageUrlChange,
    onRegisterRefresh,
    onRegisterReapplyFilter,
  } = props

  const [illustTags, setIllustTags] = useState<PixivBookmarkTag[]>([])
  const [illustActiveTag, setIllustActiveTag] = useState<string | null>(null)
  const illustActiveTagRef = useLatest(illustActiveTag)
  const illustGuard = useAsyncGuard()

  const [novelTags, setNovelTags] = useState<PixivBookmarkTag[]>([])
  const [novelActiveTag, setNovelActiveTag] = useState<string | null>(null)
  const novelActiveTagRef = useLatest(novelActiveTag)
  const novelGuard = useAsyncGuard()

  useEffect(() => {
    onActiveTagSnapshot?.(kind === "illustration" ? illustActiveTag : novelActiveTag)
  }, [kind, illustActiveTag, novelActiveTag, onActiveTagSnapshot])

  async function loadIllustTags(curRestrict: Visibility): Promise<PixivBookmarkTag[] | null> {
    const userID = session.userID
    if (!userID) return null
    const g = illustGuard()
    try {
      const page = await session.call((token) => bookmarkTags(userID, curRestrict, token))
      if (g.isCurrent()) {
        setIllustTags(page.items)
        // 若当前选中的筛选标签已被清空或迁移而消失，自动退回「全部」避免后续请求携带失效标签
        const curActive = illustActiveTagRef.current
        if (curActive && !page.items.some((t) => t.name === curActive)) {
          setIllustActiveTag(null)
        }
      }
      return page.items
    } catch {
      if (g.isCurrent()) setIllustTags([])
      return null
    }
  }

  async function loadNovelTags(curRestrict: Visibility): Promise<PixivBookmarkTag[] | null> {
    const userID = session.userID
    if (!userID) return null
    const g = novelGuard()
    try {
      const page = await session.call((token) => novelBookmarkTags(curRestrict, token))
      if (g.isCurrent()) {
        setNovelTags(page.items)
        const curActive = novelActiveTagRef.current
        if (curActive && !page.items.some((t) => t.name === curActive)) {
          setNovelActiveTag(null)
        }
      }
      return page.items
    } catch {
      if (g.isCurrent()) setNovelTags([])
      return null
    }
  }

  const illustPaged = usePagedList<PixivIllustration>({
    first: async (token) => {
      const userID = session.userID
      if (!userID) throw new Error("未登录")
      try {
        return await bookmarks(userID, restrict, illustActiveTag, token)
      } catch (err: any) {
        console.log("[Library] bookmarks error:", err?.status, err?.message, { restrict, illustActiveTag })
        // 若携带标签筛选时服务端返回 400（例如该标签刚被清空/变更失效），自动回退到全部收藏重试一次
        if (illustActiveTag && err?.status === 400) {
          setIllustActiveTag(null)
          return bookmarks(userID, restrict, null, token)
        }
        throw err
      }
    },
    more: (nextURL, token) => nextIllustrations(nextURL, token),
    filter: filterIllustrationBookmarks,
    deps: [restrict, illustActiveTag],
    enabled: kind === "illustration",
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(cardThumbUrlOf)).cancel,
  })

  const novelPaged = usePagedList<PixivNovel>({
    first: async (token) => {
      const userID = session.userID
      if (!userID) throw new Error("未登录")
      try {
        return await userNovelBookmarks(userID, restrict, novelActiveTag, token)
      } catch (err: any) {
        console.log("[Library] novelBookmarks error:", err?.status, err?.message, { restrict, novelActiveTag })
        if (novelActiveTag && err?.status === 400) {
          setNovelActiveTag(null)
          return userNovelBookmarks(userID, restrict, null, token)
        }
        throw err
      }
    },
    more: (nextURL, token) => nextNovels(nextURL, token),
    filter: filterNovelBookmarks,
    deps: [restrict, novelActiveTag],
    enabled: kind === "novel",
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(novelThumbUrlOf)).cancel,
  })

  const illustPagedRef = useLatest(illustPaged)
  const novelPagedRef = useLatest(novelPaged)

  useEffect(() => {
    return onSettingsChanged(() => {
      illustPagedRef.current.reapplyFilter()
      novelPagedRef.current.reapplyFilter()
    })
  }, [])

  useEffect(() => {
    if (kind === "illustration") {
      void loadIllustTags(restrict)
    } else {
      void loadNovelTags(restrict)
    }
  }, [kind, restrict])

  useEffect(() => {
    if (kind === "illustration") {
      const first = illustPaged.items[0]
      if (first) {
        onFirstImageUrlChange?.(cardThumbUrlOf(first))
      } else if (!illustPaged.initialLoading && illustPaged.items.length === 0) {
        onFirstImageUrlChange?.(null)
      }
    } else {
      const first = novelPaged.items[0]
      if (first) {
        onFirstImageUrlChange?.(novelThumbUrlOf(first))
      } else if (!novelPaged.initialLoading && novelPaged.items.length === 0) {
        onFirstImageUrlChange?.(null)
      }
    }
  }, [
    kind,
    illustPaged.items[0]?.id,
    illustPaged.initialLoading,
    illustPaged.items.length,
    novelPaged.items[0]?.id,
    novelPaged.initialLoading,
    novelPaged.items.length,
    onFirstImageUrlChange,
  ])

  const activeRefresh = useCallback(async () => {
    if (kind === "illustration") {
      const prevActive = illustActiveTagRef.current
      const latestTags = await loadIllustTags(restrict)
      // 若原选中的标签已不存在，loadIllustTags 会将 illustActiveTag 置为 null 并由 deps 自动重载，无需再用旧标签多刷一次
      if (prevActive && latestTags && !latestTags.some((t) => t.name === prevActive)) {
        return
      }
      await illustPaged.refresh()
    } else {
      const prevActive = novelActiveTagRef.current
      const latestTags = await loadNovelTags(restrict)
      if (prevActive && latestTags && !latestTags.some((t) => t.name === prevActive)) {
        return
      }
      await novelPaged.refresh()
    }
  }, [kind, restrict, illustPaged.refresh, novelPaged.refresh])

  useEffect(() => {
    onRegisterRefresh?.(activeRefresh)
  }, [activeRefresh, onRegisterRefresh])

  useEffect(() => {
    onRegisterReapplyFilter?.(() => {
      if (kind === "illustration") {
        illustPagedRef.current.reapplyFilter()
      } else {
        novelPagedRef.current.reapplyFilter()
      }
    })
  }, [kind, onRegisterReapplyFilter])

  useEffect(() => {
    if (kind === "illustration") {
      onIllustItemsSnapshot?.(illustPaged.items)
    } else if (kind === "novel") {
      onNovelItemsSnapshot?.(novelPaged.items)
    }
  }, [kind, illustPaged.items, novelPaged.items, onIllustItemsSnapshot, onNovelItemsSnapshot])

  const handleToggleIllustSelect = useCallback(
    (illust: PixivIllustration) => onToggleSelect?.(illust.id),
    [onToggleSelect]
  )
  const handleEnterIllustSelection = useCallback(
    (illust: PixivIllustration) => onEnterSelection?.(illust.id),
    [onEnterSelection]
  )

  if (kind === "illustration") {
    return (
      <VStack alignment="leading" spacing={10}>
        <TagFilterBar
          tags={illustTags}
          selectedTag={illustActiveTag}
          onSelectTag={(tag) => {
            onTagChanged?.()
            setIllustActiveTag(tag)
          }}
        />
        {illustPaged.initialLoading ? (
          <LoadingView />
        ) : illustPaged.error && illustPaged.items.length === 0 ? (
          <ErrorView message={illustPaged.error} onRetry={activeRefresh} />
        ) : illustPaged.items.length === 0 ? (
          <EmptyView
            text={
              illustPaged.hasFilteredContent
                ? "当前页面部分作品被内容显示设置过滤，暂时无法显示"
                : "暂无收藏作品"
            }
            systemImage={illustPaged.hasFilteredContent ? "eye.slash" : "photo.on.rectangle"}
          />
        ) : (
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            {illustPaged.hasFilteredContent ? <FilteredContentNotice isNovel={false} /> : null}
            <IllustFlowFeed
              items={illustPaged.items}
              onLoadMore={illustPaged.loadMore}
              hasMore={illustPaged.hasMore}
              isLoading={illustPaged.loadingMore}
              loadMoreError={illustPaged.loadMoreError}
              onRetryLoadMore={illustPaged.retryLoadMore}
              selectionMode={selectionMode}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleIllustSelect}
              onEnterSelection={handleEnterIllustSelection}
            />
          </VStack>
        )}
      </VStack>
    )
  }

  return (
    <VStack alignment="leading" spacing={10}>
      <TagFilterBar
        tags={novelTags}
        selectedTag={novelActiveTag}
        onSelectTag={(tag) => {
          onTagChanged?.()
          setNovelActiveTag(tag)
        }}
      />
      {novelPaged.initialLoading ? (
        <LoadingView />
      ) : novelPaged.error && novelPaged.items.length === 0 ? (
        <ErrorView message={novelPaged.error} onRetry={activeRefresh} />
      ) : novelPaged.items.length === 0 ? (
        <EmptyView
          text={
            novelPaged.hasFilteredContent
              ? "当前页面部分小说被内容显示设置过滤，暂时无法显示"
              : "暂无收藏小说"
          }
          systemImage={novelPaged.hasFilteredContent ? "eye.slash" : "book"}
        />
      ) : (
        <LazyVStack alignment="leading" spacing={8} padding={{ horizontal: 8 }}>
          {novelPaged.hasFilteredContent ? <FilteredContentNotice isNovel={true} /> : null}
          {novelPaged.items.map((novel, index) => (
            <NovelCard
              key={novel.id}
              novel={novel}
              priority={index}
              selectionMode={selectionMode}
              multiSelected={selectionMode ? Boolean(selectedIds?.has(novel.id)) : false}
              onToggleSelect={() => onToggleSelect?.(novel.id)}
              onEnterSelection={() => onEnterSelection?.(novel.id)}
            />
          ))}
          <LoadMoreTrigger
            anchor={novelPaged.items[novelPaged.items.length - 1]?.id}
            onLoadMore={novelPaged.loadMore}
            hasMore={novelPaged.hasMore}
            isLoading={novelPaged.loadingMore}
            loadMoreError={novelPaged.loadMoreError}
            onRetry={novelPaged.retryLoadMore}
          />
        </LazyVStack>
      )}
    </VStack>
  )
}

export function filterIllustrationBookmarks(items: PixivIllustration[]): PixivIllustration[] {
  const settings = loadSettings()
  return items.filter((item) => {
    if (getCachedIllustBookmark(item.id) === false) return false
    return isIllustContentVisible(item, settings, undefined, {
      exemptRestrictions: settings.exemptFilterForPersonal,
    })
  })
}

export function filterNovelBookmarks(items: PixivNovel[]): PixivNovel[] {
  const settings = loadSettings()
  return items.filter((item) => {
    if (getCachedNovelBookmark(item.id) === false) return false
    return isNovelContentVisible(item, settings, undefined, {
      exemptRestrictions: settings.exemptFilterForPersonal,
    })
  })
}
