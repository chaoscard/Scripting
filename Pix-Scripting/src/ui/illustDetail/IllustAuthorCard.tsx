import {
  GeometryReader,
  Rectangle,
  Text,
  VStack,
  useEffect,
  useState,
} from "scripting"
import {
  ConnectionRow,
  connectionPreviewSide,
} from "../components/ConnectionRow"
import { session } from "../../api/session"
import { userWorks } from "../../api/pixiv"
import { cardThumbUrlOf, prefetch } from "../../image/imageLoader"
import { loadSettings, onSettingsChanged } from "../../store/settings"
import type { PixivIllustration, PixivUser, PixivUserPreview } from "../../types"

export interface IllustAuthorCardProps {
  user: PixivUser
  illustType?: "illust" | "manga" | "ugoira"
  priority?: number
  isSprint?: boolean
  onFollowSuccess?: (restrict: "public" | "private") => void
}

/**
 * 插画详情页作者展示卡片
 * 复用 ConnectionRow 视觉规范（毛玻璃底板、头像、昵称、@账号、圆形关注切换），
 * 首帧先画出 3 个纯净占位灰框避免布局跳动，后台异步拉取该创作者最新的真实代表作并平滑淡入。
 * 绝不人为过滤隐藏当前作品，确保作品数恒 >= 1，彻底避免单篇作品时的卡片高度坍塌跳变。
 *
 * 缩略图槽位走**实测容器宽**（与「我的关注」同一条 A 路径）：首帧就有确定尺寸的灰框，
 * 图淡入进去零布局跳变。**绝不**回落到设备屏宽——iPad 分栏右栏 / 台前调度窄窗里屏宽
 * 会把这一行顶宽，进而把整列撑到容器之外（1.8.41「iPad 作品信息面板超宽」的形态）。
 *
 * 本组件位于详情页 ScrollView 的滚动内容里，宽度测量放在 background 层：
 * 背景不参与布局尺寸计算，既拿到实测宽度又不影响排版。
 */
export function IllustAuthorCard(props: IllustAuthorCardProps) {
  const {
    user,
    illustType = "illust",
    priority,
    isSprint,
    onFollowSuccess,
  } = props

  const [illusts, setIllusts] = useState<PixivIllustration[]>([])
  const [loading, setLoading] = useState(true)
  const [hideNovels, setHideNovels] = useState(() => loadSettings().hideNovels)
  // 容器实测宽度：0 表示尚未量到，此时 connectionPreviewSide 返回 0（不出框），绝不猜屏宽。
  const [containerWidth, setContainerWidth] = useState(0)

  useEffect(() => {
    return onSettingsChanged(() => setHideNovels(loadSettings().hideNovels))
  }, [])

  useEffect(() => {
    let ok = true
    setLoading(true)
    const type = illustType === "manga" ? "manga" : "illust"
    void session.call((t: string) => userWorks(user.id, type, t)).then(async (r) => {
      if (!ok) return
      let list = r.items ?? []
      if (!list.length && type === "illust") {
        const mr = await session.call((t: string) => userWorks(user.id, "manga", t)).catch(() => null)
        if (mr) list = mr.items ?? []
      }
      if (!ok) return
      setIllusts(list)
      setLoading(false)
      if (list.length) prefetch(list.slice(0, 3).map(cardThumbUrlOf))
    }).catch(() => {
      if (ok) setLoading(false)
    })
    return () => { ok = false }
  }, [user.id, illustType])

  const preview: PixivUserPreview = { user, illusts, is_muted: false }

  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={{ horizontal: 8 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={
        <GeometryReader>
          {(proxy) => {
            const measured = proxy.size.width
            // 测量发生在渲染期，必须延后到下一个 tick 再写 state（否则触发「渲染中更新」告警）；
            // 变化超过 1pt 才更新，避免无谓重渲染。
            setTimeout(() => {
              setContainerWidth((prev) =>
                Math.abs(prev - measured) < 1 ? prev : measured
              )
            }, 0)
            return <Rectangle fill="clear" />
          }}
        </GeometryReader>
      }
    >
      <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">
        创作者
      </Text>
      <ConnectionRow
        preview={preview}
        loading={loading}
        // 本组件自带 horizontal 8 内边距，所以公式里的「列表内边距」也按 8 扣一次。
        previewSide={connectionPreviewSide(containerWidth, 8)}
        hideNovels={hideNovels}
        priority={priority}
        isSprint={isSprint}
        onFollowSuccess={onFollowSuccess}
      />
    </VStack>
  )
}
