import {
  Button,
  Device,
  Group,
  HStack,
  NavigationLink,
  Rectangle,
  RoundedRectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useCallback,
  useMemo,
  useState,
  type CommonViewProps,
} from "scripting"
import { appGlass } from "./glass"
import { shadowCard, shadowSelected } from "./shadow"
import { AppNavigationLink, useDualRoute } from "../DualRouteContext"
import { useNavigationZoom } from "../NavigationZoomContext"
import { CachedImage } from "./CachedImage"
import { TagChip } from "./TagChip"
import { useLayoutMetrics } from "../Hooks"
import { recordPixivisionCoverUrl } from "../../image/imageLoader"
import { loadSettings } from "../../store/settings"
import { triggerHaptic } from "../../platform/haptics"
import type { PixivisionArticle } from "../../types"

const FLOW_HORIZONTAL_PADDING = 12
const DEFAULT_ARTICLE_RATIO = 1200 / 630

export function PixivisionCard(props: {
  article: PixivisionArticle
  cardWidth?: number
  onAppear?: () => void
  priority?: number
  isSprint?: boolean
  contextMenu?: CommonViewProps["contextMenu"]
  selectionMode?: boolean
  multiSelected?: boolean
  onToggleSelect?: () => void
  onEnterSelection?: () => void
}) {
  const {
    article,
    cardWidth: customCardWidth,
    onAppear,
    priority,
    isSprint,
    contextMenu,
    selectionMode = false,
    multiSelected = false,
    onToggleSelect,
    onEnterSelection,
  } = props
  const { width: screenWidth } = useLayoutMetrics()
  const [isAppeared, setIsAppeared] = useState(false)
  const { isItemActive } = useDualRoute()
  const { getSource } = useNavigationZoom()
  const isSelected = selectionMode ? Boolean(multiSelected) : isItemActive("pixivision", article.id)
  const targetCardWidth = customCardWidth ?? Math.floor(screenWidth - FLOW_HORIZONTAL_PADDING * 2)

  const handleToggleSelect = useCallback(() => {
    triggerHaptic("selection")
    onToggleSelect?.()
  }, [onToggleSelect])

  const resolvedContextMenu = useMemo(() => {
    if (selectionMode) return undefined
    if (!onEnterSelection) return contextMenu
    const selectMoreItem = (
      <Button
        title="选择更多"
        systemImage="checkmark.circle"
        action={() => {
          triggerHaptic("selection")
          onEnterSelection()
        }}
      />
    )
    if (!contextMenu) {
      return { menuItems: <Group>{selectMoreItem}</Group> }
    }
    const existingItems = (contextMenu as any).menuItems ?? contextMenu
    return {
      ...(contextMenu as any),
      menuItems: (
        <Group>
          {existingItems}
          {selectMoreItem}
        </Group>
      ),
    }
  }, [selectionMode, contextMenu, onEnterSelection])

  const handleAppear = () => {
    if (!isAppeared) setIsAppeared(true)
    onAppear?.()
  }

  const effectivePriority = useMemo(() => {
    if (priority == null) return priority
    const enablePreemption = loadSettings().enableViewportPreemption ?? true
    if (enablePreemption && isAppeared) {
      return priority - 10000
    }
    return priority
  }, [priority, isAppeared])

  if (article.id && article.imageURL) {
    recordPixivisionCoverUrl(article.id, article.imageURL)
  }
  // 遵循 Pixivision 官方标准卡片设计规范：所有特辑封面统一采用官方标准横幅比例（1200/630），
  // 非标封面自动居中裁切填充（object-fit: cover），确保信息流卡片高度规整一致且零排版跳变
  const imageRatio = DEFAULT_ARTICLE_RATIO
  const cardFrame = { width: targetCardWidth }
  const imageFrame = {
    width: targetCardWidth,
    height: Math.round(targetCardWidth / imageRatio),
  }

  return (
    <ZStack alignment="topTrailing" frame={cardFrame}>
      <VStack
        alignment="leading"
        spacing={4}
        frame={cardFrame}
        onAppear={handleAppear}
        padding={4}
        glassEffect={appGlass({ type: "rect", cornerRadius: 16 })}
        contextMenu={resolvedContextMenu}
        shadow={isSelected ? shadowSelected : shadowCard}
        overlay={
          isSelected ? (
            // 分栏下的选中指示器。环用 maxWidth/maxHeight: infinity 撑满「卡片外层」，
            // **不能**复用 cardFrame（那是内容层宽度 = targetCardWidth），否则会被卡片 padding 内缩。
            // 写法与 NovelCard / WatchlistSeriesCard 保持一致。
            <RoundedRectangle
              cornerRadius={16}
              stroke={{
                shapeStyle: "accentColor",
                strokeStyle: { lineWidth: 2.5 },
              }}
              frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            />
          ) : undefined
        }
      >
        {/* 1. 封面图片区（完全遵循先画框后绘图规范，支持自适应比例与零布局跳动） */}
        <ZStack alignment="bottomTrailing" frame={cardFrame}>
          {selectionMode ? (
            <Button buttonStyle="plain" frame={cardFrame} action={handleToggleSelect}>
              <ZStack alignment="topLeading" frame={cardFrame}>
                <ZStack
                  alignment="topLeading"
                  frame={imageFrame}
                  clipShape={{ type: "rect", cornerRadius: 12 }}
                  clipped={true}
                >
                  <CachedImage
                    url={article.imageURL}
                    aspectRatioValue={imageRatio}
                    centerCropAspect={imageRatio}
                    cropAnchor="top"
                    contentMode="fill"
                    cornerRadius={12}
                    frame={imageFrame}
                    priority={effectivePriority}
                    isSprint={isSprint || priority === 0}
                  />
                </ZStack>
              </ZStack>
            </Button>
          ) : (
            <AppNavigationLink value={`pixivision:${article.id}`} frame={cardFrame}>
              <ZStack alignment="topLeading" frame={cardFrame}>
                <ZStack
                  alignment="topLeading"
                  frame={imageFrame}
                  clipShape={{ type: "rect", cornerRadius: 12 }}
                  clipped={true}
                  matchedTransitionSource={getSource(`pixivision:${article.id}`)}
                >
                  <CachedImage
                    url={article.imageURL}
                    aspectRatioValue={imageRatio}
                    centerCropAspect={imageRatio}
                    cropAnchor="top"
                    contentMode="fill"
                    cornerRadius={12}
                    frame={imageFrame}
                    priority={effectivePriority}
                    isSprint={isSprint || priority === 0}
                  />
                </ZStack>
              </ZStack>
            </AppNavigationLink>
          )}
        </ZStack>

        {/* 2. 分类与发布日期 */}
        <HStack
          spacing={8}
          padding={{ horizontal: 6, top: 4 }}
          frame={{ maxWidth: "infinity" }}
        >
          <Text
            font="caption"
            fontWeight="semibold"
            foregroundStyle="systemBlue"
          >
            {article.category || "特辑"}
          </Text>
          <Spacer />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            {formatPixivisionDate(article.date)}
          </Text>
        </HStack>

        {/* 3. 特辑标题 */}
        {selectionMode ? (
          <Button buttonStyle="plain" action={handleToggleSelect}>
            <Text
              font="headline"
              fontWeight="bold"
              lineLimit={2}
              multilineTextAlignment="leading"
              padding={{ horizontal: 6, bottom: article.tags?.length ? 2 : 6 }}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              {article.title}
            </Text>
          </Button>
        ) : (
          <AppNavigationLink value={`pixivision:${article.id}`}>
            <Text
              font="headline"
              fontWeight="bold"
              lineLimit={2}
              multilineTextAlignment="leading"
              padding={{ horizontal: 6, bottom: article.tags?.length ? 2 : 6 }}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              {article.title}
            </Text>
          </AppNavigationLink>
        )}

        {/* 4. 特辑标签 */}
        {article.tags && article.tags.length > 0 ? (
          <ScrollView
            axes="horizontal"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            allowsHitTesting={!selectionMode}
          >
            <HStack spacing={4} padding={{ horizontal: 6, bottom: 4 }}>
              {article.tags.map((tag) => {
                const tagName = typeof tag === "string" ? tag : tag.name
                const tagId = typeof tag === "string" ? undefined : tag.id
                const route = tagId
                  ? `pixivision-tag:${tagId}?name=${encodeURIComponent(tagName)}`
                  : `pixivision-tag:${encodeURIComponent(tagName)}`
                return (
                  <TagChip
                    key={`${tagId ?? tagName}`}
                    name={tagName}
                    tagName={tagName}
                    value={route}
                    compact={true}
                  />
                )
              })}
            </HStack>
          </ScrollView>
        ) : null}
      </VStack>
    </ZStack>
  )
}

function formatPixivisionDate(value: string): string {
  const parts = value.split("-")
  if (parts.length !== 3) return value
  return `${parts[0]}.${parts[1]}.${parts[2]}`
}
