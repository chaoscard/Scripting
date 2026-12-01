import {
  Button,
  FlowLayout,
  HStack,
  Image,
  LazyVStack,
  Rectangle,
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
import {
  ExpandableIntroduction,
  formatDate,
  formatNumber,
  formatWordCount,
  LoadMoreTrigger,
  NovelCard,
  RelatedSection,
  TagChip,
} from "./components"
import { ConnectionRow } from "./components/ConnectionRow"
import { appGlass, appThemeColor } from "./components/glass"
import { sheetTopBar } from "./components/pageChrome"
import { SheetScaffold } from "./components/SheetScaffold"
import {
  AppNavigationLink,
  DualRouteContext,
  useDualRoute,
  type DualRouteContextValue,
} from "./DualRouteContext"
import {
  currentBatchSize,
  useEffectiveIsDark,
  useLatest,
  usePagedList,
  waitForNovelLoadingFeedback,
} from "./Hooks"
import { renderAmbientBackground } from "./ambient"
import { nextNovels, relatedNovels, userNovels } from "../api/pixiv"
import { session } from "../api/session"
import { triggerHaptic } from "../platform/haptics"
import { novelThumbUrlOf, prefetch } from "../image/imageLoader"
import { isNovelContentVisible } from "../store/contentFilter"
import {
  getActiveTabKind,
  onPixivRouteRequested,
  renderDestination,
} from "../store/routeNavigation"
import {
  loadSettings,
  onSettingsChanged,
  type AmbientAlgorithm,
  type AmbientIntensity,
} from "../store/settings"
import type { IllustAmbientPalette } from "../image/colorExtractor"
import type { PixivNovel, PixivNovelDetail, PixivUser, PixivUserPreview } from "../types"

export interface NovelInfoSheetProps {
  novel: PixivNovelDetail
  /** 正文字数（接口没给 text_length 时由调用方用已加载正文兜底） */
  textLength: number
  seriesID: number | null
  seriesTitle: string | null
  ambientEnabled: boolean
  ambientPalette: IllustAmbientPalette | null
  ambientAlgorithm: AmbientAlgorithm
  ambientIntensity: AmbientIntensity
  /** 正文引擎就绪后才放行相关作品请求，避免与正文抢网络 */
  readerReady: boolean
  onClose: () => void
  /** 评论要由详情页统一弹出（同时只能有一个 sheet），先关本面板再开它 */
  onOpenComments: () => void
  onFollowSuccess: () => void
  /** 面板内的任何跳转都走「关闭面板 + 全局路由」，这里只负责把面板关掉 */
  onNavigateAway: () => void
}

/**
 * 「作品信息」面板：原生大号 Sheet（.large），承载原本正文之外的全部内容。
 *
 * 与评论区（CommentsSheet）同一套壳：
 * · SheetScaffold → presentationDetents + 多任务隐私遮罩 PrivacyShield；
 * · sheetTopBar() → 顶栏过渡（clear + hidden + 用户设置的滚动边缘效果）；
 * · 顶栏「关闭」按钮 + principal 标题，拖拽手柄可见。
 *
 * 环境光：正文页那套调色板在这里再渲染一次，但 active=false —— Gemini 系会自动
 * 停掉换色定时器，只留一帧静态底，既保证观感连续，又不和正文页抢动画开销。
 *
 * 导航：与评论区一致——**不在 sheet 内压栈**。面板内所有 AppNavigationLink 被强制走
 * 编程式全局路由（新页面压在下面的栈上），同时订阅 onPixivRouteRequested，路由一发出
 * 就把面板收起，效果就是「点一下就退出面板、进到新页面」。
 */
export function NovelInfoSheet(props: NovelInfoSheetProps) {
  const {
    novel,
    textLength,
    seriesID,
    seriesTitle,
    ambientEnabled,
    ambientPalette,
    ambientAlgorithm,
    ambientIntensity,
    readerReady,
    onClose,
    onOpenComments,
    onFollowSuccess,
    onNavigateAway,
  } = props

  const isDark = useEffectiveIsDark()
  const ambientNode = useMemo(
    () =>
      ambientEnabled && ambientPalette
        ? renderAmbientBackground({
            ambientPalette,
            ambientAlgorithm,
            isDark,
            ambientIntensity,
            active: false,
          })
        : undefined,
    [ambientEnabled, ambientPalette, ambientAlgorithm, isDark, ambientIntensity]
  )

  // 导航栏下方那一段由 sheet 的 presentationBackground 承担，取环境光最靠上的颜色，
  // 与内容层渐变首色相同，避免顶栏和内容之间出现一条色差。
  const ambientTopColor = useMemo(() => {
    if (!ambientEnabled || !ambientPalette) return undefined
    if (
      ambientAlgorithm === "transcend" ||
      ambientAlgorithm === "ultimate" ||
      ambientAlgorithm === "geminiA" ||
      ambientAlgorithm === "geminiB"
    ) {
      return ambientPalette.ultimateLeadingColor ?? ambientPalette.topColor
    }
    if (ambientAlgorithm === "explore") {
      return ambientPalette.exploreTopColor ?? ambientPalette.topColor
    }
    return ambientPalette.topColor
  }, [ambientEnabled, ambientPalette, ambientAlgorithm])

  // sheet 内的 AppNavigationLink 一律改走「全局路由」：分栏开关置假、强制编程式压栈，
  // 目标页压在下面的导航栈上（iPad 分栏仍由全局分发器决定去右栏还是左栏）。
  const dualRoute = useDualRoute()
  const sheetRouteContext = useMemo<DualRouteContextValue>(
    () => ({
      ...dualRoute,
      isSplitViewActive: false,
      preferProgrammaticPush: true,
      pushTabKind: getActiveTabKind(),
    }),
    [dualRoute]
  )

  // 路由一发就把面板收起来，避免新页面被 sheet 盖住（评论区也是先关再跳）
  const onNavigateAwayRef = useRef(onNavigateAway)
  onNavigateAwayRef.current = onNavigateAway
  useEffect(
    () => onPixivRouteRequested(() => onNavigateAwayRef.current()),
    []
  )

  return (
    <SheetScaffold detents={["large"]}>
      <DualRouteContext.Provider value={sheetRouteContext}>
      <ZStack
        alignment="top"
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        presentationBackground={ambientTopColor ?? "systemBackground"}
      >
        {ambientNode ? (
          ambientNode
        ) : (
          <Rectangle fill="systemBackground" ignoresSafeArea={true} />
        )}

        <VStack
          alignment="leading"
          spacing={0}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          {...sheetTopBar()}
          navigationTitle="作品信息"
          navigationBarTitleDisplayMode="inline"
          toolbar={{
            topBarLeading: (
              <Button title="关闭" systemImage="xmark" action={onClose} />
            ),
            principal: (
              <Text font="headline" fontWeight="bold">
                作品信息
              </Text>
            ),
          }}
        >
          <ScrollView
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            presentationContentInteraction="scrolls"
            scrollIndicator={{ visibility: "visible", axes: "vertical" }}
          >
            {/* 结构与 1.8.28 完全对齐：标题 / 统计 / 系列 / 简介 / 标签同属 header 区块 */}
            <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity" }}>
              <VStack
                alignment="leading"
                spacing={12}
                padding={{ horizontal: 8, top: 12 }}
              >
                <VStack alignment="leading" spacing={8}>
                  <Text
                    font="subheadline"
                    fontWeight="semibold"
                    foregroundStyle="secondaryLabel"
                  >
                    {novel.title}
                  </Text>

                  <HStack spacing={10}>
                    <HStack spacing={3}>
                      <Image systemName="eye" font="footnote" />
                      <Text font="footnote">{formatNumber(novel.total_view)}</Text>
                    </HStack>
                    <HStack spacing={3}>
                      <Image systemName="heart" font="footnote" />
                      <Text font="footnote">{formatNumber(novel.total_bookmarks)}</Text>
                    </HStack>
                    <Button
                      buttonStyle="plain"
                      action={() => {
                        triggerHaptic("selection")
                        onOpenComments()
                      }}
                    >
                      <HStack spacing={3}>
                        <Image
                          systemName="bubble.left"
                          font="footnote"
                          foregroundStyle={appThemeColor("systemBlue")}
                        />
                        <Text font="footnote">{formatNumber(novel.total_comments)}</Text>
                      </HStack>
                    </Button>
                    {Boolean(textLength) && (
                      <HStack spacing={3}>
                        <Image systemName="character.cursor.ibeam" font="footnote" />
                        <Text font="footnote">{formatWordCount(textLength)}</Text>
                      </HStack>
                    )}
                    <Text font="footnote">{formatDate(novel.create_date)}</Text>
                  </HStack>
                </VStack>

                {/* 系列：1.8.28 的玻璃卡片容器原样保留，只去掉上一话 / 下一话 */}
                {Boolean(seriesID) ? (
                  <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      foregroundStyle="secondaryLabel"
                    >
                      系列
                    </Text>
                    <VStack
                      alignment="leading"
                      spacing={10}
                      padding={{ top: 12, horizontal: 12, bottom: 12 }}
                      glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
                      frame={{ maxWidth: "infinity" }}
                      contentShape="rect"
                    >
                      <AppNavigationLink
                        value={`novelSeries:${seriesID}`}
                        frame={{ maxWidth: "infinity" }}
                      >
                        <HStack alignment="center" spacing={8} frame={{ maxWidth: "infinity" }}>
                          <Text
                            font="subheadline"
                            fontWeight="semibold"
                            foregroundStyle="tintColor"
                            lineLimit={2}
                          >
                            {seriesTitle || "系列详情"}
                          </Text>
                          <Spacer />
                          <Image
                            systemName="chevron.right"
                            font="footnote"
                            fontWeight="semibold"
                            foregroundStyle="secondaryLabel"
                          />
                        </HStack>
                      </AppNavigationLink>
                    </VStack>
                  </VStack>
                ) : null}

                <ExpandableIntroduction
                  title="简介"
                  caption={novel.caption}
                  routeDestination={renderDestination}
                />

                {novel.tags.length > 0 ? (
                  <VStack alignment="leading" spacing={6}>
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      foregroundStyle="secondaryLabel"
                    >
                      标签
                    </Text>
                    <FlowLayout spacing={4}>
                      {novel.tags.map((tag) => (
                        <TagChip
                          key={tag.name}
                          name={tag.name}
                          tagName={tag.name}
                          translatedName={tag.translated_name ?? undefined}
                          value={`novelTag:${encodeURIComponent(tag.name)}`}
                          compact
                        />
                      ))}
                    </FlowLayout>
                  </VStack>
                ) : null}
              </VStack>

              <NovelAuthorCard user={novel.user} onFollowSuccess={onFollowSuccess} />

              <VStack key={`novel-related-${novel.id}`}>
                <RelatedNovelsSection
                  key={`related-novels-${novel.id}`}
                  novelID={novel.id}
                  ready={readerReady}
                />
              </VStack>
            </VStack>
          </ScrollView>
        </VStack>
      </ZStack>
      </DualRouteContext.Provider>
    </SheetScaffold>
  )
}

function NovelAuthorCard(props: {
  user: PixivUser
  onFollowSuccess?: (restrict: "public" | "private") => void
}) {
  const { user, onFollowSuccess } = props
  const [novels, setNovels] = useState<PixivNovel[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let ok = true
    setLoading(true)
    void session.call((t: string) => userNovels(user.id, t)).then((r) => {
      if (!ok) return
      const list = r.items ?? []
      setNovels(list)
      setLoading(false)
      if (list.length) prefetch(list.slice(0, 3).map(novelThumbUrlOf))
    }).catch(() => {
      if (ok) setLoading(false)
    })
    return () => { ok = false }
  }, [user.id])

  const preview: PixivUserPreview = { user, illusts: [], novels, is_muted: false }

  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={{ horizontal: 8 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">
        创作者
      </Text>
      <ConnectionRow preview={preview} loading={loading} onFollowSuccess={onFollowSuccess} />
    </VStack>
  )
}

function RelatedNovelsSection(props: {
  novelID: number
  ready?: boolean
}) {
  const { novelID, ready = true } = props

  // 1. 网络层：主正文就绪后后台请求相关作品，避免与正文抢占网络带宽和调度队列
  const paged = usePagedList<PixivNovel>({
    first: (token) => relatedNovels(novelID, token),
    more: (nextURL, token) => nextNovels(nextURL, token),
    filter: (items) => filterRelatedNovels(items, novelID),
    deps: [novelID],
    enabled: ready,
    onBatchPublished: (_, pendingItems) =>
      prefetch(pendingItems.slice(0, currentBatchSize()).map(novelThumbUrlOf)).cancel,
  })
  const pagedRef = useLatest(paged)

  // 2. UI交互层：列表触底后播放加载动画，人为提供缓冲防止手势滚过
  const [revealed, setRevealed] = useState(false)
  const [animating, setAnimating] = useState(false)
  const animatingTaskRef = useRef<number>(0)

  useEffect(() => {
    return onSettingsChanged(() => {
      pagedRef.current.reapplyFilter()
    })
  }, [])

  const handleBottomAppear = useCallback(() => {
    if (revealed || animating) return
    const taskId = ++animatingTaskRef.current
    setAnimating(true)
    void waitForNovelLoadingFeedback().then(() => {
      if (animatingTaskRef.current === taskId) {
        setAnimating(false)
        setRevealed(true)
      }
    })
  }, [revealed, animating])

  if (!ready) {
    return null
  }

  // 尚未触底：列表末尾放置 LazyVStack 触底哨兵，不提前渲染卡片列表，防止用户惯性滚过
  if (!revealed && !animating) {
    return (
      <LazyVStack alignment="leading" spacing={0} frame={{ maxWidth: "infinity" }}>
        <VStack
          key={`novel-related-trigger:${novelID}`}
          spacing={0}
          frame={{ height: 44, maxWidth: "infinity" }}
          onAppear={handleBottomAppear}
        />
      </LazyVStack>
    )
  }

  // 触底动画播放中（展示设置中的 novelLoadingDuration，默认 2000ms）或数据仍在后台加载中
  const showLoading = animating || paged.initialLoading

  return (
    <RelatedSection
      initialLoading={showLoading}
      error={paged.error}
      items={paged.items}
      onRetry={() => {
        handleBottomAppear()
        paged.refresh()
      }}
      renderContent={(items) => (
        <LazyVStack alignment="leading" spacing={8} padding={{ horizontal: 8 }}>
          {items.map((novel, index) => (
            <NovelCard key={novel.id} novel={novel} priority={index} />
          ))}
          <LoadMoreTrigger
            anchor={items[items.length - 1].id}
            onLoadMore={paged.loadMore}
            hasMore={paged.hasMore}
            isLoading={paged.loadingMore}
            loadMoreError={paged.loadMoreError}
            onRetry={paged.retryLoadMore}
            bottomInset={0}
          />
        </LazyVStack>
      )}
    />
  )
}

function filterRelatedNovels(
  items: PixivNovel[],
  currentNovelID?: number
): PixivNovel[] {
  const settings = loadSettings()
  return items.filter(
    (item) =>
      item.id !== currentNovelID &&
      isNovelContentVisible(item, settings)
  )
}
