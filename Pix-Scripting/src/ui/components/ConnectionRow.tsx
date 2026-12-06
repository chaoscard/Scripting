import {
  Button,
  Circle,
  Group,
  HStack,
  Image,
  NavigationLink,
  Spacer,
  Text,
  useEffect,
  useMemo,
  useState,
  VStack,
  ZStack,
} from "scripting"
import { appGlass, appGlassFlag, appInteractiveGlass, appThemeColor } from "./glass"
import { AppNavigationLink } from "../DualRouteContext"
import { useNavigationZoom } from "../NavigationZoomContext"
import { session } from "../../api/session"
import { followUser, unfollowUser } from "../../api/pixiv"
import { loadSettings, onSettingsChanged } from "../../store/settings"
import { loadBlocklist, onBlocklistChanged } from "../../store/blocklist"
import { isIllustContentVisible, isNovelContentVisible } from "../../store/contentFilter"
import { isUserFollowed } from "../../store/userFollow"
import { novelThumbUrlOf, thumbUrlOf } from "../../image/imageLoader"
import { triggerHaptic } from "../../platform/haptics"
import { useUserFollow } from "../Hooks"
import { AvatarImage, CachedImage } from "./CachedImage"
import type { PixivIllustration, PixivNovel, PixivUserPreview } from "../../types"

export const CONNECTION_PREVIEW_GAP = 6
export const NOVEL_PREVIEW_COVER_RATIO = 0.71
export const CONNECTION_LIST_HORIZONTAL_PADDING = 8
export const CONNECTION_CARD_HORIZONTAL_PADDING = 10
/** 缩略图条的槽位数：弹性排版下靠它维持「恒定三等分」，单件作品也不会被拉成整行大图 */
export const CONNECTION_PREVIEW_SLOT_COUNT = 3

/**
 * 创作者行缩略图槽位边长 —— **全工程唯一真源**。
 *
 * 口径：容器实宽 −（列表内边距 + 卡片内边距）×2 − 间隙 ×(槽位数 − 1)，再按槽位数等分。
 * 必须用**实测容器宽**，绝不回落到设备屏宽（屏宽在 sheet / 分栏 / 台前调度里都不等于容器宽）。
 *
 * 两条硬约束：
 * · 向下取整，避免亚像素把整行顶宽；
 * · 槽位永远不得吃掉超过容器宽的 1/3 —— 实测值异常（0 / NaN / 负数 / 过大）时宁可不出框，
 *   也不允许把整行撑到容器之外（1.8.41 「iPad 作品信息面板超宽」的形态）。
 *
 * @param containerWidth 宿主实测的容器宽度（GeometryReader 的 proxy.size.width）
 * @param listPadding 宿主列表的横向内边距；自带 padding 的组件（如详情页创作者行）传 8
 */
export function connectionPreviewSide(
  containerWidth: number,
  listPadding: number = CONNECTION_LIST_HORIZONTAL_PADDING
): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 0
  const available =
    containerWidth -
    (listPadding + CONNECTION_CARD_HORIZONTAL_PADDING) * 2 -
    CONNECTION_PREVIEW_GAP * (CONNECTION_PREVIEW_SLOT_COUNT - 1)
  const side = Math.floor(available / CONNECTION_PREVIEW_SLOT_COUNT)
  if (!Number.isFinite(side) || side <= 0) return 0
  return Math.min(side, Math.floor(containerWidth / CONNECTION_PREVIEW_SLOT_COUNT))
}

export type PreviewWorkItem =
  | { kind: "illust"; item: PixivIllustration }
  | { kind: "novel"; item: PixivNovel }

export function getVisiblePreviewItems(
  preview: PixivUserPreview,
  hideNovels: boolean,
  isFollowed: boolean
): PreviewWorkItem[] {
  const settings = loadSettings()
  const blocklist = loadBlocklist()
  const isExempt =
    settings.exemptFilterForPersonal &&
    (isFollowed || isUserFollowed(preview.user.id) === true || preview.user.is_followed === true)

  const visibleIllusts: PreviewWorkItem[] = (preview.illusts ?? [])
    .filter((illustration) =>
      isIllustContentVisible(illustration, settings, blocklist, {
        exemptRestrictions: isExempt,
      })
    )
    .map((illustration) => ({
      kind: "illust" as const,
      item: illustration,
    }))

  const visibleNovels: PreviewWorkItem[] = hideNovels
    ? []
    : (preview.novels ?? [])
        .filter((novel) =>
          isNovelContentVisible(novel, settings, blocklist, {
            exemptRestrictions: isExempt,
          })
        )
        .map((novel) => ({
          kind: "novel" as const,
          item: novel,
        }))

  return [...visibleIllusts, ...visibleNovels].slice(0, 3)
}

export function connectionPreviewImageURLs(preview: PixivUserPreview): (string | null)[] {
  const hideNovels = loadSettings().hideNovels
  const items = getVisiblePreviewItems(preview, hideNovels, preview.user.is_followed ?? false)
  return items.map((it) =>
    it.kind === "illust" ? thumbUrlOf(it.item) : novelThumbUrlOf(it.item)
  )
}

export function ConnectionRow(props: {
  preview: PixivUserPreview
  showFollowControl?: boolean
  previewSide?: number
  hideNovels?: boolean
  priority?: number
  isSprint?: boolean
  onNavigate?: (route: string) => void
  loading?: boolean
  onFollowSuccess?: (restrict: "public" | "private") => void
}) {
  const {
    preview,
    hideNovels = false,
    showFollowControl = true,
    priority,
    isSprint,
    onFollowSuccess,
  } = props
  const isSprintRow = isSprint ?? (priority === 0)
  const [followed, setFollowed, followRestrict, setFollowRestrict] = useUserFollow(
    preview.user.id,
    preview.user.is_followed ?? false
  )
  const [followBusy, setFollowBusy] = useState(false)
  const [filterVersion, setFilterVersion] = useState(0)

  // 缩略图边长只有两个来源：
  // · 调用方给：feed / 列表里由外层实测容器宽算好后传进来，保持既有像素级外观；
  // · 不给：交给布局自己等分（方形 + 三槽恒定），**绝不**回落到设备屏宽——
  //   屏宽在 sheet / 分栏 / 台前调度里都不等于容器宽，回落到它会把这一行顶宽，
  //   进而把整列撑到容器之外，表现就是「内容两侧被裁掉」（iPad 作品信息面板的病灶）。
  const previewSide = props.previewSide

  useEffect(() => {
    const unsubSettings = onSettingsChanged(() => setFilterVersion((v) => v + 1))
    const unsubBlocklist = onBlocklistChanged(() => setFilterVersion((v) => v + 1))
    return () => {
      unsubSettings()
      unsubBlocklist()
    }
  }, [])

  const previewItems = useMemo(() => {
    void filterVersion
    return getVisiblePreviewItems(preview, hideNovels, followed)
  }, [preview, hideNovels, followed, filterVersion])

  const { getSource } = useNavigationZoom()

  // 弹性等分（调用方没给边长）时恒定 3 槽：作品不足 3 件就补透明占位，
  // 这样单件作品仍旧只占 1/3，不会因为「吃满整行」把卡片拔高。
  const previewSlots: any[] = previewItems.map((item) =>
    item.kind === "illust" ? (
      <ConnectionIllustThumbnail
        key={`illust:${item.item.id}`}
        illustration={item.item}
        side={previewSide}
        priority={priority}
        isSprint={isSprintRow}
        onNavigate={props.onNavigate}
      />
    ) : (
      <ConnectionNovelThumbnail
        key={`novel:${item.item.id}`}
        novel={item.item}
        side={previewSide}
        priority={priority}
        isSprint={isSprintRow}
        onNavigate={props.onNavigate}
      />
    )
  )
  if (previewSide == null && previewSlots.length > 0) {
    for (let index = previewSlots.length; index < CONNECTION_PREVIEW_SLOT_COUNT; index++) {
      previewSlots.push(
        <VStack key={`preview-empty:${index}`} frame={{ maxWidth: "infinity" }} />
      )
    }
  }
  const previewStripFrame = previewSide == null ? { maxWidth: "infinity" as const } : undefined

  async function followWithVisibility(restrict: "public" | "private") {
    if (followBusy) return
    triggerHaptic("medium")
    setFollowBusy(true)
    try {
      await session.call((token) => followUser(preview.user.id, restrict, token))
      setFollowed(true, restrict)
      onFollowSuccess?.(restrict)
    } catch {
      // ignore
    } finally {
      setFollowBusy(false)
    }
  }

  async function toggleFollow() {
    if (followBusy) return
    triggerHaptic("light")
    setFollowBusy(true)
    const nextFollowed = !followed
    setFollowed(nextFollowed, nextFollowed ? "public" : null)
    try {
      if (nextFollowed) {
        await session.call((token) => followUser(preview.user.id, "public", token))
        onFollowSuccess?.("public")
      } else {
        await session.call((token) => unfollowUser(preview.user.id, token))
      }
    } catch {
      setFollowed(!nextFollowed)
    } finally {
      setFollowBusy(false)
    }
  }

  const userHeaderContent = (
    <HStack
      spacing={8}
      alignment="center"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
    >
      <ZStack
        frame={{ width: 38, height: 38 }}
        matchedTransitionSource={getSource(`user:${preview.user.id}`)}
      >
        <Circle
          fill="rgba(255, 255, 255, 0.16)"
          glassEffect={appGlassFlag()}
          frame={{ width: 38, height: 38 }}
        />
        <AvatarImage
          url={preview.user.profile_image_urls?.medium ?? null}
          size={32}
          priority={priority}
          isSprint={isSprintRow}
        />
      </ZStack>
      <VStack alignment="leading" spacing={2}>
        <Text font="body" fontWeight="semibold" lineLimit={1}>
          {preview.user.name}
        </Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
          @{preview.user.account}
        </Text>
      </VStack>
      <Spacer />
    </HStack>
  )

  return (
    <VStack
      alignment="leading"
      spacing={8}
      padding={10}
      glassEffect={appGlass({ type: "rect", cornerRadius: 8 })}
      glassEffectTransition="materialize"
      frame={{ maxWidth: "infinity" }}
    >
      <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }}>
        {props.onNavigate ? (
          <Button
            buttonStyle="plain"
            action={() => props.onNavigate!(`user:${preview.user.id}`)}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape="rect"
          >
            {userHeaderContent}
          </Button>
        ) : (
          <AppNavigationLink
            value={`user:${preview.user.id}`}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape="rect"
          >
            {userHeaderContent}
          </AppNavigationLink>
        )}
        {showFollowControl ? (
          <Button
            buttonStyle="plain"
            glassEffect={appInteractiveGlass("circle")}
            disabled={followBusy}
            frame={{ width: 38, height: 38 }}
            contentShape="rect"
            action={toggleFollow}
            contextMenu={{
              menuItems: (
                <Group>
                  {followed ? (
                    followRestrict === "private" ? (
                      <Button
                        title="设为公开关注"
                        systemImage="globe"
                        disabled={followBusy}
                        action={() => void followWithVisibility("public")}
                      />
                    ) : (
                      <Button
                        title="设为私密关注"
                        systemImage="lock"
                        disabled={followBusy}
                        action={() => void followWithVisibility("private")}
                      />
                    )
                  ) : (
                    <Button
                      title="私密关注"
                      systemImage="lock"
                      disabled={followBusy}
                      action={() => void followWithVisibility("private")}
                    />
                  )}
                </Group>
              ),
            }}
          >
            <Image
              systemName={
                followed
                  ? (followRestrict === "private"
                      ? "person.badge.shield.checkmark"
                      : "person.fill.checkmark")
                  : "person.badge.plus"
              }
              font="body"
              foregroundStyle={followed ? "secondaryLabel" : appThemeColor("systemBlue")}
              frame={{ width: 38, height: 38 }}
            />
          </Button>
        ) : null}
      </HStack>
      {previewItems.length > 0 ? (
        <HStack spacing={CONNECTION_PREVIEW_GAP} frame={previewStripFrame}>
          {previewSlots}
        </HStack>
      ) : props.loading ? (
        <HStack spacing={CONNECTION_PREVIEW_GAP} frame={previewStripFrame}>
          {[0, 1, 2].map((idx) => (
            <VStack
              key={`placeholder-${idx}`}
              background="tertiarySystemFill"
              clipShape={{ type: "rect", cornerRadius: 6 }}
              frame={
                previewSide == null
                  ? { maxWidth: "infinity" }
                  : { width: previewSide, height: previewSide }
              }
              aspectRatio={
                previewSide == null ? { value: 1, contentMode: "fill" } : undefined
              }
            />
          ))}
        </HStack>
      ) : null}
    </VStack>
  )
}

export function ConnectionIllustThumbnail(props: {
  illustration: PixivIllustration
  /** 给定边长则固定方框；不传则宽度吃满父级等分、1:1 自长（sheet 里的纯布局路径） */
  side?: number
  onNavigate?: (route: string) => void
  priority?: number
  isSprint?: boolean
}) {
  const { getSource } = useNavigationZoom()
  const side = props.side
  // 给了边长：严格按方框排版（feed / 列表的老路径，外观不变）；
  // 没给：只声明「宽度吃满 + 1:1」，尺寸完全由父级等分决定，不参考任何设备宽度。
  const boxFrame = side != null ? { width: side, height: side } : { maxWidth: "infinity" }
  const squareAspect = side != null ? undefined : { value: 1, contentMode: "fill" as const }
  const imageElement = (
    <ZStack
      frame={boxFrame}
      aspectRatio={squareAspect}
      clipShape={{ type: "rect", cornerRadius: 6 }}
      matchedTransitionSource={getSource(`illust:${props.illustration.id}`)}
    >
      <CachedImage
        url={thumbUrlOf(props.illustration)}
        aspectRatioValue={1}
        centerCropSquare={side == null}
        useIntrinsicAspectRatio={false}
        cornerRadius={6}
        priority={props.priority}
        isSprint={props.isSprint}
        frame={
          side != null
            ? { width: side, height: side }
            : { maxWidth: "infinity", maxHeight: "infinity" }
        }
      />
    </ZStack>
  )

  if (props.onNavigate) {
    return (
      <Button
        buttonStyle="plain"
        action={() => props.onNavigate!(`illust:${props.illustration.id}`)}
        frame={boxFrame}
      >
        {imageElement}
      </Button>
    )
  }

  return (
    <AppNavigationLink value={`illust:${props.illustration.id}`} frame={boxFrame}>
      {imageElement}
    </AppNavigationLink>
  )
}

export function ConnectionNovelThumbnail(props: {
  novel: PixivNovel
  /** 给定边长则固定方框；不传则宽度吃满父级等分、1:1 自长（sheet 里的纯布局路径） */
  side?: number
  onNavigate?: (route: string) => void
  priority?: number
  isSprint?: boolean
}) {
  const { getSource } = useNavigationZoom()
  const side = props.side
  const boxFrame = side != null ? { width: side, height: side } : { maxWidth: "infinity" }
  const squareAspect = side != null ? undefined : { value: 1, contentMode: "fill" as const }
  // 封面在槽位里始终是一根居中的竖条（宽 = 槽宽 × 0.71）：
  // 固定边长时直接把尺寸算好；弹性时把「0.71 装被比例」交给 aspectRatio + fit 自己居中，
  // 这样一根竖条在不知槽宽多少的情况下也能自己长对。
  const novelElement = (
    <ZStack
      alignment="bottom"
      clipShape={{ type: "rect", cornerRadius: 6 }}
      frame={boxFrame}
      aspectRatio={squareAspect}
      matchedTransitionSource={getSource(`novel:${props.novel.id}`)}
    >
      <CachedImage
        url={novelThumbUrlOf(props.novel)}
        aspectRatioValue={NOVEL_PREVIEW_COVER_RATIO}
        centerCropAspect={NOVEL_PREVIEW_COVER_RATIO}
        useIntrinsicAspectRatio={false}
        contentMode={side != null ? "fill" : "fit"}
        cornerRadius={0}
        priority={props.priority}
        isSprint={props.isSprint}
        frame={
          side != null
            ? { width: side * NOVEL_PREVIEW_COVER_RATIO, height: side }
            : { maxWidth: "infinity", maxHeight: "infinity" }
        }
      />
      <Text
        font="caption2"
        fontWeight="semibold"
        foregroundStyle="white"
        multilineTextAlignment="leading"
        lineLimit={4}
        padding={{ horizontal: 5, vertical: 3 }}
        frame={
          side != null
            ? { width: side, alignment: "leading" }
            : { maxWidth: "infinity", alignment: "leading" }
        }
        background="rgba(0, 0, 0, 0.58)"
      >
        {props.novel.title}
      </Text>
    </ZStack>
  )

  if (props.onNavigate) {
    return (
      <Button
        buttonStyle="plain"
        action={() => props.onNavigate!(`novel:${props.novel.id}`)}
        frame={boxFrame}
      >
        {novelElement}
      </Button>
    )
  }

  return (
    <AppNavigationLink value={`novel:${props.novel.id}`} frame={boxFrame}>
      {novelElement}
    </AppNavigationLink>
  )
}
