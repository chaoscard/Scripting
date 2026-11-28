import {
  Button,
  GeometryReader,
  Group,
  HStack,
  Image,
  LongPressGesture,
  Rectangle,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import { session } from "../api/session"
import {
  getCustomAIProviderName,
  loadCustomAIProfile,
} from "../store/customAI"
import { appGlassNoTint } from "./components/glass"
import { shadowFloat } from "./components/shadow"
import {
  addBookmark,
  illustrationDetail,
  removeBookmark,
  followUser,
  unfollowUser,
  addNovelBookmark,
  removeNovelBookmark,
  novelDetail,
  novelViewerData,
  pixivisionDetail,
  addWatchlistSeries,
  deleteWatchlistSeries,
  illustrationSeries,
  novelSeries,
} from "../api/pixiv"
import { cacheIllust, getCachedIllust } from "../store/illustCache"
import { cacheNovel, getCachedNovel } from "../store/novelCache"
import { getCachedSeriesNav } from "../store/seriesCache"
import { updateHistoryBookmark, updateNovelHistoryBookmark } from "../store/history"
import {
  isPixivisionBookmarked,
  onPixivisionBookmarksChanged,
  togglePixivisionBookmark,
} from "../store/pixivisionBookmarks"
import { cachePixivisionDetail, getCachedPixivisionDetail } from "../store/pixivisionCache"
import {
  useIllustBookmark,
  useNovelBookmark,
  useSeriesWatchlist,
  useUserFollow,
  notifyOpenBookmarkDetail,
  notifyOpenRelatedUsers,
} from "./Hooks"
import {
  downloadEntireMangaSeries,
  downloadEntireNovelSeries,
  downloadIllustToAlbum,
  exportIllustToZip,
  exportMangaToCbz,
  exportMangaToEpub,
  exportNovelToEpub,
  exportUgoiraToAlbum,
  exportUgoiraZip,
  presentPixivisionDownloadActionSheet,
} from "../downloader"
import { imageUrlOf } from "../image/imageLoader"
import { requestPixivRoute } from "../store/routeNavigation"
import { renderTagContextMenu } from "./components/TagChip"
import {
  getCustomRankingModesForKind,
  getDownloadImageQuality,
  loadSettings,
  onSettingsChanged,
  updateSettings,
} from "../store/settings"
import type {
  PixivIllustration,
  PixivNovel,
  PixivNovelDetail,
  PixivisionDetail,
} from "../types"
import { triggerHaptic } from "../platform/haptics"

declare const ShareSheet: any
declare const Dialog: any

type ObservableLike<T> = { value: T }
type AccessoryNode = any

const accessoryRegistry = new Map<string, AccessoryNode>()
const listeners = new Set<() => void>()

export function subscribeBottomAccessory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifyBottomAccessory() {
  for (const fn of listeners) {
    try {
      fn()
    } catch {}
  }
}

/* ============================================================================
 * 底部自绘覆盖层高度（苹果音乐浮动胶囊）
 *
 * 为什么不写常量：胶囊是**自绘**的，内部是哪种操作栏（分段栏 / 操作栏 / 信息栏）
 * 会让高度变化，写死的避让值迟早会对不上。
 * 因此由胶囊自己测量并上报，页面按实测值避让。
 * ==========================================================================*/
let floatingCapsuleHeight = 0
const floatingCapsuleListeners = new Set<() => void>()

/** 由胶囊自身在布局时上报（变化时才通知，避免无谓重渲染） */
export function reportFloatingCapsuleHeight(height: number) {
  if (!Number.isFinite(height) || height <= 0) return
  if (Math.abs(floatingCapsuleHeight - height) < 1) return
  floatingCapsuleHeight = height
  // 延后通知：测量发生在渲染期，直接同步 setState 会触发「渲染中更新其它组件」告警
  setTimeout(() => {
    for (const fn of floatingCapsuleListeners) {
      try {
        fn()
      } catch {}
    }
  }, 0)
}

export function getFloatingCapsuleHeight(): number {
  return floatingCapsuleHeight
}

/** 订阅胶囊实测高度（未出现时为 0） */
export function useFloatingCapsuleHeight(): number {
  const [height, setHeight] = useState(floatingCapsuleHeight)
  useEffect(() => {
    const listener = () => setHeight(floatingCapsuleHeight)
    floatingCapsuleListeners.add(listener)
    return () => {
      floatingCapsuleListeners.delete(listener)
    }
  }, [])
  return height
}

export function registerBottomAccessory(key: string, node: AccessoryNode) {
  if (accessoryRegistry.get(key) === node) return
  accessoryRegistry.set(key, node)
  notifyBottomAccessory()
}

export function unregisterBottomAccessory(key: string) {
  if (accessoryRegistry.has(key)) {
    accessoryRegistry.delete(key)
    notifyBottomAccessory()
  }
}

export function useRegisterBottomAccessory(
  key: string,
  node: AccessoryNode,
  enabled: boolean = true
) {
  useEffect(() => {
    if (!enabled || !node) {
      unregisterBottomAccessory(key)
      return
    }
    registerBottomAccessory(key, node)
    /**
     * 延后补一次通知（2026-09-17 根因修复）。
     *
     * 本 effect 属于**页面**，而宿主 GlobalBottomAccessoryHost 是同栏中排在页面之后的
     * 兄弟节点 —— 它的订阅 effect 晚于这里执行，上面那次 notify 无人接收。
     * 若该页面的配件节点是 useMemo 稳定的（不会随渲染换新对象），就不会再有第二次 notify，
     * 宿主便一直停在 renderDefaultRootTabAccessory 的兜底件上：**长得一模一样，
     * 但 onChanged 是空函数** —— 点上去毫无反应，直到切换页面（selection / path 订阅触发刷新）
     * 才换成真件。⇒ 现象就是「启动脚本后底栏分段栏点不动，切一次页面就正常」。
     */
    const timer = setTimeout(() => {
      notifyBottomAccessory()
    }, 0)
    return () => {
      if (timer != null) clearTimeout(timer)
      unregisterBottomAccessory(key)
    }
  }, [key, node, enabled])
}

export function getActiveAccessoryKey(
  activeTab: string,
  activePath: string[]
): string | null {
  if (activePath.length === 0) {
    if (activeTab === "discovery") return "discovery"
    if (activeTab === "ranking") return "ranking"
    if (activeTab === "following") return "following"
    if (activeTab === "search") return "search"
    if (activeTab === "more") return "more"
    return null
  }

  const top = activePath[activePath.length - 1]
  if (top.startsWith("illust:") || top.startsWith("illustDetail:")) return top
  if (top.startsWith("novel:") || top.startsWith("novelDetail:")) return top
  if (top === "library") return "library"
  if (top === "history") return "history"
  if (top.startsWith("userBookmarks:")) return "userBookmarks"
  if (top === "blockedSettings") return "blockedSettings"
  if (
    top.startsWith("user:") ||
    top === "myWorks" ||
    top.startsWith("userWorks:")
  )
    return "userWorks"
  if (
    top === "connections:following" ||
    top.startsWith("userConnections:following:")
  )
    return "connections:following"
  if (top === "library" || top.startsWith("library:") || top === "pixivisionBookmarks")
    return "library"
  if (top === "novelBookmarks") return "novelBookmarks"
  if (top === "notifications") return "notifications"
  if (top.startsWith("notificationsMore:")) return top
  if (top === "downloadManager") return "downloadManager"
  if (top === "downloadCreators") return "downloadCreators"
  if (top.startsWith("downloadDetail:")) return top
  if (top.startsWith("downloadCreator:")) return top
  if (top.startsWith("rankingCustomPicker:")) return top
  if (top === "settings") return "settings"
  if (top === "customAISettings") return "customAISettings"
  if (top.startsWith("searchResults:")) return top
  if (
    top.startsWith("relatedIllust:") ||
    top.startsWith("relatedNovel:")
  )
    return top
  if (
    top.startsWith("tag:") ||
    top.startsWith("novelTag:") ||
    top.startsWith("pixivisionTag:") ||
    top.startsWith("pixivision-tag:")
  )
    return top
  return null
}

export function getActiveAccessory(
  activeTab: string,
  activePath: string[]
): any | null {
  const key = getActiveAccessoryKey(activeTab, activePath)
  if (!key) return null
  return accessoryRegistry.get(key) ?? null
}

export interface DockSegmentedItem<T extends string = string> {
  tag: T
  label: string
}

export function DockSegmentedBar<T extends string = string>(props: {
  items: ReadonlyArray<DockSegmentedItem<T>>
  value: T
  onChanged: (val: T) => void
  scrollable?: boolean
}) {
  // 限制榜单数量上限为 3 个后，全 App 统一采用全宽 1:1 均分布局：
  // 1. 未收起状态：在宽胶囊中等分铺满，绝对居中对称，两端不留白；
  // 2. 收起状态：在中央胶囊（180pt）内 3 个选项完整展示，选中的红字项与未选中的蓝字项 100% 清晰可见，绝不遮挡。
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 6 }}
    >
      {props.items.map((item) => {
        const isSelected = item.tag === props.value
        return (
          <Button
            key={item.tag}
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            action={() => {
              if (item.tag !== props.value) {
                props.onChanged(item.tag)
              }
            }}
          >
            <HStack
              alignment="center"
              frame={{ maxWidth: "infinity" }}
              padding={{ vertical: 6 }}
            >
              <Text
                font="subheadline"
                fontWeight="bold"
                foregroundStyle={isSelected ? ("systemPink" as any) : ("systemBlue" as any)}
                lineLimit={1}
                fixedSize={{ horizontal: true, vertical: false }}
              >
                {item.label}
              </Text>
            </HStack>
          </Button>
        )
      })}
    </HStack>
  )
}

export interface DockActionItem {
  key: string
  label: string
  icon?: string
  color?: string
  disabled?: boolean
  action: () => void
  contextMenu?: any
  simultaneousGesture?: any
  gesture?: any
}

export function DockActionBar(props: {
  items: ReadonlyArray<DockActionItem>
}) {
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 6 }}
    >
      {props.items.map((item) => {
        const color = item.color ?? "systemBlue"
        return (
          <Button
            key={item.key}
            buttonStyle="plain"
            frame={{ maxWidth: "infinity" }}
            disabled={item.disabled}
            action={item.action}
            contextMenu={item.contextMenu}
            simultaneousGesture={item.simultaneousGesture}
            gesture={item.gesture}
          >
            <HStack
              alignment="center"
              frame={{ maxWidth: "infinity" }}
              padding={{ vertical: 6 }}
              spacing={3}
            >
              {item.icon ? (
                <Image
                  systemName={item.icon}
                  font={13}
                  foregroundStyle={color as any}
                />
              ) : null}
              <Text
                font="subheadline"
                fontWeight="bold"
                foregroundStyle={color as any}
                lineLimit={1}
                fixedSize={{ horizontal: true, vertical: false }}
              >
                {item.label}
              </Text>
            </HStack>
          </Button>
        )
      })}
    </HStack>
  )
}

export function DockInfoBar(props: {
  icon?: string
  title: string
  color?: string
}) {
  const color = props.color ?? "systemBlue"
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 16, vertical: 6 }}
      spacing={6}
    >
      {props.icon ? (
        <Image
          systemName={props.icon}
          font={13}
          foregroundStyle={color as any}
        />
      ) : null}
      <Text
        font="subheadline"
        fontWeight="bold"
        foregroundStyle={color as any}
        lineLimit={1}
        fixedSize={{ horizontal: true, vertical: false }}
      >
        {props.title}
      </Text>
    </HStack>
  )
}

export function CapsuleAccessoryContainer(props: { children: any }) {
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 8, top: 1, bottom: 2 }}
    >
      {props.children}
    </HStack>
  )
}

export function IllustDetailDockBar(props: { illustID: number }) {
  const { illustID } = props
  const [illust, setIllust] = useState<PixivIllustration | null>(() =>
    getCachedIllust(illustID)
  )
  const cached = illust ?? getCachedIllust(illustID)
  const [bookmarked, setBookmarked] = useIllustBookmark(
    illustID,
    cached?.is_bookmarked ?? false
  )
  const [bookmarkLoading, setBookmarkLoading] = useState(false)
  const [bookmarkLongPressLocked, setBookmarkLongPressLocked] = useState(false)
  const userID = illust?.user?.id ?? cached?.user?.id ?? 0
  const [followed, setFollowed, followRestrict, setFollowRestrict] =
    useUserFollow(
      userID,
      illust?.user?.is_followed ?? cached?.user?.is_followed ?? false
    )
  const [followLoading, setFollowLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    const c = getCachedIllust(illustID)
    if (c) setIllust(c)
    session
      .call((token) => illustrationDetail(illustID, token))
      .then((detail) => {
        if (detail) {
          cacheIllust(detail)
          setIllust(detail)
        }
      })
      .catch(() => {})
  }, [illustID])

  async function toggleBookmark() {
    if (bookmarkLoading || bookmarkLongPressLocked) return
    try {
      triggerHaptic("selection")
    } catch {}
    setBookmarkLoading(true)
    try {
      if (bookmarked) {
        await session.call((token) => removeBookmark(illustID, token))
        setBookmarked(false)
      } else {
        await session.call((token) => addBookmark(illustID, "public", [], token))
        setBookmarked(true)
      }
      updateHistoryBookmark(illustID, !bookmarked)
    } catch {
    } finally {
      setBookmarkLoading(false)
    }
  }

  async function bookmarkAndFollow() {
    if (bookmarkLoading || followLoading) return
    try {
      triggerHaptic("selection")
    } catch {}
    setBookmarkLoading(true)
    setFollowLoading(true)
    try {
      if (!bookmarked) {
        await session.call((token) => addBookmark(illustID, "public", [], token))
        setBookmarked(true)
        updateHistoryBookmark(illustID, true)
      }
      if (userID && !followed) {
        await session.call((token) => followUser(userID, "public", token))
        setFollowed(true)
        if (loadSettings().showRelatedUsersOnFollow) {
          notifyOpenRelatedUsers(userID, illust?.user?.name ?? cached?.user?.name)
        }
      }
    } catch {
    } finally {
      setBookmarkLoading(false)
      setFollowLoading(false)
    }
  }

  function handleBookmarkLongPress() {
    const action = loadSettings().longPressBookmarkAction
    if (action === "off") return
    try {
      triggerHaptic("selection")
    } catch {}
    if (action === "follow") {
      void bookmarkAndFollow()
    } else {
      notifyOpenBookmarkDetail("illust", illustID)
    }
  }

  async function toggleFollow() {
    if (!userID || followLoading) return
    try {
      triggerHaptic("light")
    } catch {}
    setFollowLoading(true)
    try {
      if (followed) {
        await session.call((token) => unfollowUser(userID, token))
        setFollowed(false)
      } else {
        await session.call((token) => followUser(userID, "public", token))
        setFollowed(true, "public")
        if (loadSettings().showRelatedUsersOnFollow) {
          notifyOpenRelatedUsers(userID, illust?.user?.name ?? cached?.user?.name)
        }
      }
    } catch {
    } finally {
      setFollowLoading(false)
    }
  }

  async function followWithVisibility(visibility: "public" | "private") {
    if (!userID || followLoading) return
    try {
      triggerHaptic("medium")
    } catch {}
    setFollowLoading(true)
    try {
      await session.call((token) => followUser(userID, visibility, token))
      setFollowed(true, visibility)
      if (loadSettings().showRelatedUsersOnFollow) {
        notifyOpenRelatedUsers(userID, illust?.user?.name ?? cached?.user?.name)
      }
    } catch {
    } finally {
      setFollowLoading(false)
    }
  }

  async function handleDownloadDefault() {
    const current = illust ?? cached
    if (downloading || !current) return
    try {
      triggerHaptic("selection")
    } catch {}
    setDownloading(true)
    try {
      if (current.type === "ugoira") {
        const res = await exportUgoiraToAlbum(current)
        if (res.success) {
          triggerHaptic("success")
        }
      } else {
        const ok = await downloadIllustToAlbum(current, getDownloadImageQuality())
        if (ok) {
          triggerHaptic("success")
        }
      }
    } finally {
      setDownloading(false)
    }
  }

  async function runExport(fn: () => Promise<string | null | undefined>) {
    const current = illust ?? cached
    if (downloading || !current) return
    try { triggerHaptic("selection") } catch {}
    setDownloading(true)
    try {
      const path = await fn()
      if (path) {
        triggerHaptic("success")
        await ShareSheet.present([path])
      }
    } finally {
      setDownloading(false)
    }
  }

  const handleDownloadUgoiraZip = () =>
    runExport(async () => (await exportUgoiraZip(illust ?? cached!))?.savedPath)

  const handleDownloadIllustToZip = () =>
    runExport(async () => {
      const current = (illust ?? cached)!
      const q = getDownloadImageQuality()
      const urls = Array.from({ length: current.page_count ?? 1 }, (_, i) => imageUrlOf(current, i, q)).filter(Boolean) as string[]
      return (await exportIllustToZip({ illust: current, imageUrls: urls }))?.path
    })

  const handleDownloadManga = (format: "cbz" | "epub") =>
    runExport(async () => {
      const current = (illust ?? cached)!
      const q = getDownloadImageQuality()
      const pages = Array.from({ length: current.page_count ?? 1 }, (_, i) => ({ pageIndex: i + 1, url: imageUrlOf(current, i, q) })).filter((p) => Boolean(p.url)) as any
      const isR18 = (current.x_restrict ?? 0) > 0 || current.tags?.some((t) => /r-?18/i.test(t.name))
      const payload = {
        id: current.id,
        title: current.title,
        author: current.user?.name || "Unknown",
        authorId: current.user?.id,
        description: current.caption,
        tags: current.tags?.map((t) => t.name),
        createdDate: current.create_date,
        isR18,
        pages,
      }
      const res = format === "cbz" ? await exportMangaToCbz(payload) : await exportMangaToEpub(payload)
      return res.success ? (res.path ?? null) : null
    })

  const followContextMenu = useMemo(() => {
    if (!userID) return undefined
    return {
      menuItems: (
        <Group>
          <Button
            title="查看主页"
            systemImage="person.crop.circle"
            action={() => void requestPixivRoute(`user:${userID}`)}
          />
          {followed ? (
            followRestrict === "private" ? (
              <Button
                title="设为公开关注"
                systemImage="globe"
                disabled={followLoading}
                action={() => void followWithVisibility("public")}
              />
            ) : (
              <Button
                title="设为私密关注"
                systemImage="lock"
                disabled={followLoading}
                action={() => void followWithVisibility("private")}
              />
            )
          ) : (
            <Button
              title="私密关注"
              systemImage="lock"
              disabled={followLoading}
              action={() => void followWithVisibility("private")}
            />
          )}
        </Group>
      ),
    }
  }, [userID, followed, followRestrict, followLoading])

  const downloadContextMenu = useMemo(() => {
    const current = illust ?? cached
    if (!current) return undefined
    if (current.type === "ugoira") {
      return {
        menuItems: (
          <Group>
            <Button
              title="下载原始 ZIP 帧包"
              systemImage="doc.zipper"
              disabled={downloading}
              action={() => void handleDownloadUgoiraZip()}
            />
          </Group>
        ),
      }
    }
    if (current.type === "manga") {
      const pageCount = current.page_count ?? 1
      return {
        menuItems: (
          <Group>
            {pageCount > 1 && (
              <Button
                title="打包为 ZIP 归档"
                systemImage="doc.zipper"
                disabled={downloading}
                action={() => void handleDownloadIllustToZip()}
              />
            )}
            <Button
              title="下载为 CBZ 漫画包"
              systemImage="doc.zipper"
              disabled={downloading}
              action={() => void handleDownloadManga("cbz")}
            />
            <Button
              title="下载为 EPUB 电子书"
              systemImage="book"
              disabled={downloading}
              action={() => void handleDownloadManga("epub")}
            />
          </Group>
        ),
      }
    }
    const pageCount = current.page_count ?? 1
    if (pageCount > 1) {
      return {
        menuItems: (
          <Group>
            <Button
              title="打包为 ZIP 归档"
              systemImage="doc.zipper"
              disabled={downloading}
              action={() => void handleDownloadIllustToZip()}
            />
          </Group>
        ),
      }
    }
    return undefined
  }, [illust, cached, downloading])

  const currentItem = illust ?? cached

  const items: DockActionItem[] = [
    {
      key: "follow",
      label: followed ? "已关注" : "关注",
      icon: followed ? "person.crop.circle.badge.checkmark" : "person.crop.circle.badge.plus",
      color: followed ? "systemPink" : "systemBlue",
      disabled: !userID || followLoading,
      action: toggleFollow,
      contextMenu: followContextMenu,
    },
    {
      key: "bookmark",
      label: bookmarked ? "已收藏" : "收藏",
      icon: bookmarked ? "heart.fill" : "heart",
      color: bookmarked ? "systemPink" : "systemBlue",
      disabled: bookmarkLoading || bookmarkLongPressLocked,
      action: toggleBookmark,
      simultaneousGesture: LongPressGesture({ minDuration: 500 }).onEnded(() => {
        setBookmarkLongPressLocked(true)
        handleBookmarkLongPress()
        setTimeout(() => setBookmarkLongPressLocked(false), 1500)
      }),
    },
    {
      key: "download",
      label: downloading ? "下载中…" : "下载",
      icon: downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down",
      color: downloading ? "secondaryLabel" : "systemBlue",
      disabled: downloading,
      action: handleDownloadDefault,
      contextMenu: downloadContextMenu,
    },
  ]

  return <DockActionBar items={items} />
}

export function NovelDetailDockBar(props: { novelID: number }) {
  const { novelID } = props
  const [novel, setNovel] = useState<PixivNovelDetail | PixivNovel | null>(() =>
    getCachedNovel(novelID)
  )
  const cached = novel ?? getCachedNovel(novelID)
  const [bookmarked, setBookmarked] = useNovelBookmark(
    novelID,
    cached?.is_bookmarked ?? false
  )
  const [bookmarkLoading, setBookmarkLoading] = useState(false)
  const [bookmarkLongPressLocked, setBookmarkLongPressLocked] = useState(false)
  const userID = novel?.user?.id ?? cached?.user?.id ?? 0
  const [followed, setFollowed, followRestrict, setFollowRestrict] =
    useUserFollow(
      userID,
      novel?.user?.is_followed ?? cached?.user?.is_followed ?? false
    )
  const [followLoading, setFollowLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    const c = getCachedNovel(novelID)
    if (c) setNovel(c)
    session
      .call((token) => novelDetail(novelID, token))
      .then((detail) => {
        if (detail) {
          cacheNovel(detail)
          setNovel(detail)
        }
      })
      .catch(() => {})
  }, [novelID])

  async function toggleBookmark() {
    if (bookmarkLoading || bookmarkLongPressLocked) return
    try {
      triggerHaptic("selection")
    } catch {}
    setBookmarkLoading(true)
    try {
      if (bookmarked) {
        await session.call((token) => removeNovelBookmark(novelID, token))
        setBookmarked(false)
      } else {
        await session.call((token) => addNovelBookmark(novelID, "public", token))
        setBookmarked(true)
      }
      updateNovelHistoryBookmark(novelID, !bookmarked)
    } catch {
    } finally {
      setBookmarkLoading(false)
    }
  }

  async function bookmarkAndFollow() {
    if (bookmarkLoading || followLoading) return
    try {
      triggerHaptic("selection")
    } catch {}
    setBookmarkLoading(true)
    setFollowLoading(true)
    try {
      if (!bookmarked) {
        await session.call((token) => addNovelBookmark(novelID, "public", token))
        setBookmarked(true)
        updateNovelHistoryBookmark(novelID, true)
      }
      if (userID && !followed) {
        await session.call((token) => followUser(userID, "public", token))
        setFollowed(true)
        if (loadSettings().showRelatedUsersOnFollow) {
          notifyOpenRelatedUsers(userID, novel?.user?.name)
        }
      }
    } catch {
    } finally {
      setBookmarkLoading(false)
      setFollowLoading(false)
    }
  }

  function handleBookmarkLongPress() {
    const action = loadSettings().longPressBookmarkAction
    if (action === "off") return
    try {
      triggerHaptic("selection")
    } catch {}
    if (action === "follow") {
      void bookmarkAndFollow()
    } else {
      notifyOpenBookmarkDetail("novel", novelID)
    }
  }

  async function toggleFollow() {
    if (!userID || followLoading) return
    try {
      triggerHaptic("light")
    } catch {}
    setFollowLoading(true)
    try {
      if (followed) {
        await session.call((token) => unfollowUser(userID, token))
        setFollowed(false)
      } else {
        await session.call((token) => followUser(userID, "public", token))
        setFollowed(true, "public")
        if (loadSettings().showRelatedUsersOnFollow) {
          notifyOpenRelatedUsers(userID, novel?.user?.name)
        }
      }
    } catch {
    } finally {
      setFollowLoading(false)
    }
  }

  async function followWithVisibility(visibility: "public" | "private") {
    if (!userID || followLoading) return
    try {
      triggerHaptic("medium")
    } catch {}
    setFollowLoading(true)
    try {
      await session.call((token) => followUser(userID, visibility, token))
      setFollowed(true, visibility)
      if (loadSettings().showRelatedUsersOnFollow) {
        notifyOpenRelatedUsers(userID, novel?.user?.name)
      }
    } catch {
    } finally {
      setFollowLoading(false)
    }
  }

  async function handleDownload() {
    if (downloading) return
    try {
      triggerHaptic("selection")
    } catch {}
    setDownloading(true)
    try {
      const viewer = await session.call((token) => novelViewerData(novelID, token))
      if (viewer && viewer.text) {
        const detail = novel || (await session.call((token) => novelDetail(novelID, token)))
        if (detail) {
          const isR18 =
            (detail.x_restrict ?? 0) > 0 ||
            detail.tags?.some((t) => /r-?18/i.test(t.name))
          const cover =
            detail.image_urls?.large ||
            detail.image_urls?.medium ||
            viewer.coverUrl
          await exportNovelToEpub({
            id: detail.id,
            title: detail.title,
            author: detail.user?.name || "Unknown",
            authorId: detail.user?.id,
            description: detail.caption,
            tags: detail.tags?.map((t) => t.name),
            createdDate: detail.create_date,
            isR18,
            coverUrl: cover,
            chapters: [
              {
                id: detail.id,
                title: detail.title,
                text: viewer.text,
                caption: detail.caption,
              },
            ],
          })
        }
      }
    } catch {
    } finally {
      setDownloading(false)
    }
  }

  const followContextMenu = useMemo(() => {
    if (!userID) return undefined
    return {
      menuItems: (
        <Group>
          <Button
            title="查看主页"
            systemImage="person.crop.circle"
            action={() => void requestPixivRoute(`user:${userID}`)}
          />
          {followed ? (
            followRestrict === "private" ? (
              <Button
                title="设为公开关注"
                systemImage="globe"
                disabled={followLoading}
                action={() => void followWithVisibility("public")}
              />
            ) : (
              <Button
                title="设为私密关注"
                systemImage="lock"
                disabled={followLoading}
                action={() => void followWithVisibility("private")}
              />
            )
          ) : (
            <Button
              title="私密关注"
              systemImage="lock"
              disabled={followLoading}
              action={() => void followWithVisibility("private")}
            />
          )}
        </Group>
      ),
    }
  }, [userID, followed, followRestrict, followLoading])

  const currentItem = novel || cached

  const items: DockActionItem[] = [
    {
      key: "follow",
      label: followed ? "已关注" : "关注",
      icon: followed ? "person.crop.circle.badge.checkmark" : "person.crop.circle.badge.plus",
      color: followed ? "systemPink" : "systemBlue",
      disabled: !userID || followLoading,
      action: toggleFollow,
      contextMenu: followContextMenu,
    },
    {
      key: "bookmark",
      label: bookmarked ? "已收藏" : "收藏",
      icon: bookmarked ? "heart.fill" : "heart",
      color: bookmarked ? "systemPink" : "systemBlue",
      disabled: bookmarkLoading || bookmarkLongPressLocked,
      action: toggleBookmark,
      simultaneousGesture: LongPressGesture({ minDuration: 500 }).onEnded(() => {
        setBookmarkLongPressLocked(true)
        handleBookmarkLongPress()
        setTimeout(() => setBookmarkLongPressLocked(false), 1500)
      }),
    },
    {
      key: "download",
      label: downloading ? "下载中…" : "下载",
      icon: downloading ? "square.and.arrow.down.fill" : "square.and.arrow.down",
      color: downloading ? "secondaryLabel" : "systemBlue",
      disabled: downloading,
      action: handleDownload,
    },
  ]

  return <DockActionBar items={items} />
}

export function PixivisionDetailDockBar(props: { articleID: number }) {
  const { articleID } = props
  const [bookmarked, setBookmarked] = useState<boolean>(() =>
    isPixivisionBookmarked(articleID)
  )
  const [detail, setDetail] = useState<PixivisionDetail | null>(() =>
    getCachedPixivisionDetail(articleID)
  )
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null)
  const isDownloading = downloadStatus != null

  useEffect(() => {
    setBookmarked(isPixivisionBookmarked(articleID))
    return onPixivisionBookmarksChanged(() => {
      setBookmarked(isPixivisionBookmarked(articleID))
    })
  }, [articleID])

  useEffect(() => {
    const cached = getCachedPixivisionDetail(articleID)
    if (cached) {
      setDetail(cached)
      return
    }
    session
      .call((token) => pixivisionDetail(articleID, token))
      .then((res) => {
        if (res) {
          cachePixivisionDetail(res)
          setDetail(res)
        }
      })
      .catch(() => {})
  }, [articleID])

  const toggleBookmark = () => {
    try {
      triggerHaptic("selection")
    } catch {}
    const title = detail?.title || `特辑 #${articleID}`
    const next = togglePixivisionBookmark({
      id: articleID,
      title,
      thumbnailURL: detail?.thumbnailURL || detail?.artworks?.[0]?.imageURL,
      category: detail?.category,
      categoryLabel: detail?.category,
      publishedAt: detail?.date,
      tags: detail?.tags ? detail.tags.map((t) => t.name) : undefined,
      bookmarkedAt: Date.now(),
    })
    setBookmarked(next)
  }

  const handleShare = () => {
    try {
      triggerHaptic("selection")
    } catch {}
    const shareUrl = `https://www.pixivision.net/zh/a/${articleID}`
    const shareText = detail?.title ? `${detail.title}\n${shareUrl}` : shareUrl
    void ShareSheet.present([shareText])
  }

  const handleDownload = () => {
    if (!detail) return
    if (isDownloading) return
    void presentPixivisionDownloadActionSheet(detail, (status) => {
      setDownloadStatus(status)
    })
  }

  const hasArtworks = (detail?.artworks?.length ?? 0) > 0

  const items: DockActionItem[] = [
    {
      key: "bookmark",
      label: bookmarked ? "已收藏" : "收藏",
      icon: bookmarked ? "heart.fill" : "heart",
      color: bookmarked ? "systemPink" : "systemBlue",
      action: toggleBookmark,
    },
    {
      key: "share",
      label: "分享",
      icon: "square.and.arrow.up",
      color: "systemBlue",
      action: handleShare,
    },
    ...(hasArtworks
      ? [
          {
            key: "download",
            label: isDownloading
              ? downloadStatus
                ? downloadStatus.length > 5
                  ? "下载中"
                  : downloadStatus
                : "下载中"
              : "下载",
            icon: isDownloading ? "square.and.arrow.down.fill" : "square.and.arrow.down",
            color: "systemBlue",
            action: handleDownload,
          } as DockActionItem,
        ]
      : []),
  ]

  return <DockActionBar items={items} />
}

export function SeriesDetailDockBar(props: {
  seriesID: number
  kind: "manga" | "novel"
}) {
  const { seriesID, kind } = props
  const [isWatched, setIsWatched] = useSeriesWatchlist(seriesID, kind, false)
  const [watchLoading, setWatchLoading] = useState(false)
  const [isAscending, setIsAscending] = useState(
    () => loadSettings().watchlistSortOrder === "asc"
  )
  const [seriesDownloading, setSeriesDownloading] = useState(false)
  const [seriesTitle, setSeriesTitle] = useState<string>(() => {
    const nav = getCachedSeriesNav(seriesID, kind)
    return nav?.title || (kind === "manga" ? "漫画系列" : "小说系列")
  })

  useEffect(() => {
    return onSettingsChanged(() => {
      setIsAscending(loadSettings().watchlistSortOrder === "asc")
    })
  }, [])

  useEffect(() => {
    const nav = getCachedSeriesNav(seriesID, kind)
    if (nav?.title) setSeriesTitle(nav.title)
    if (kind === "manga") {
      session
        .call((token) => illustrationSeries(seriesID, token))
        .then((res) => {
          if (res?.illust_series_detail?.title) {
            setSeriesTitle(res.illust_series_detail.title)
          }
          if (res?.illust_series_detail) {
            const watched = Boolean(
              res.illust_series_detail.watchlist_added ??
                (res.illust_series_detail as any).is_watched
            )
            setIsWatched(watched)
          }
        })
        .catch(() => {})
    } else {
      session
        .call((token) => novelSeries(seriesID, token))
        .then((res) => {
          if (res?.novel_series_detail?.title) {
            setSeriesTitle(res.novel_series_detail.title)
          }
          if (res?.novel_series_detail) {
            const watched = Boolean(
              res.novel_series_detail.watchlist_added ??
                (res.novel_series_detail as any).is_watched
            )
            setIsWatched(watched)
          }
        })
        .catch(() => {})
    }
  }, [seriesID, kind])

  async function toggleWatchlist() {
    if (watchLoading) return
    try {
      triggerHaptic("selection")
    } catch {}
    setWatchLoading(true)
    const nextState = !isWatched
    try {
      if (nextState) {
        await session.call((token) => addWatchlistSeries(seriesID, kind, token))
        setIsWatched(true)
      } else {
        await session.call((token) => deleteWatchlistSeries(seriesID, kind, token))
        setIsWatched(false)
      }
    } catch {
    } finally {
      setWatchLoading(false)
    }
  }

  function toggleSortOrder() {
    try {
      triggerHaptic("selection")
    } catch {}
    const nextAsc = !isAscending
    setIsAscending(nextAsc)
    updateSettings({ watchlistSortOrder: nextAsc ? "asc" : "desc" })
  }

  async function handleDownloadSeries() {
    if (seriesDownloading) return
    try {
      triggerHaptic("selection")
    } catch {}

    if (kind === "novel") {
      const confirmed = await Dialog.confirm({
        title: "下载整本小说",
        message: `确认下载《${seriesTitle}》整本 EPUB 小说？`,
        confirmLabel: "开始下载",
        cancelLabel: "取消",
      })
      if (!confirmed) return

      setSeriesDownloading(true)
      try {
        const filePath = await downloadEntireNovelSeries(seriesID, seriesTitle)
        if (filePath) {
          try {
            triggerHaptic("selection")
          } catch {}
          await ShareSheet.present([filePath])
        }
      } finally {
        setSeriesDownloading(false)
      }
    } else {
      const choice = await Dialog.actionSheet({
        title: `下载整套漫画《${seriesTitle}》`,
        actions: [{ label: "CBZ 漫画包" }, { label: "EPUB 电子书" }],
      })
      if (choice !== 0 && choice !== 1) return

      const format: "cbz" | "epub" = choice === 0 ? "cbz" : "epub"
      setSeriesDownloading(true)
      try {
        const filePath = await downloadEntireMangaSeries(
          seriesID,
          seriesTitle,
          format
        )
        if (filePath) {
          try {
            triggerHaptic("selection")
          } catch {}
          await ShareSheet.present([filePath])
        }
      } finally {
        setSeriesDownloading(false)
      }
    }
  }

  const items: DockActionItem[] = [
    {
      key: "watchlist",
      label: isWatched ? "已追更" : "追更",
      icon: isWatched ? "bookmark.fill" : "bookmark",
      color: isWatched ? "systemPink" : "systemBlue",
      disabled: watchLoading,
      action: toggleWatchlist,
    },
    {
      key: "sort",
      label: isAscending ? "正序" : "倒序",
      icon: isAscending ? "arrow.up" : "arrow.down",
      color: "systemBlue",
      action: toggleSortOrder,
    },
    {
      key: "download",
      label: seriesDownloading ? "下载中…" : "下载",
      icon: seriesDownloading ? "square.and.arrow.down.fill" : "square.and.arrow.down",
      color: seriesDownloading ? "secondaryLabel" : "systemBlue",
      disabled: seriesDownloading,
      action: handleDownloadSeries,
    },
  ]

  return <DockActionBar items={items} />
}

type TagAdvancedSearchListener = (tag: string, kind?: "illust" | "novel") => void
const tagAdvancedSearchListeners = new Set<TagAdvancedSearchListener>()

export function notifyOpenTagAdvancedSearch(tag: string, kind?: "illust" | "novel") {
  for (const fn of tagAdvancedSearchListeners) {
    try {
      fn(tag, kind)
    } catch {}
  }
}

export function onOpenTagAdvancedSearch(listener: TagAdvancedSearchListener): () => void {
  tagAdvancedSearchListeners.add(listener)
  return () => {
    tagAdvancedSearchListeners.delete(listener)
  }
}

export function TagFeedDockBar(props: {
  tagName: string
  kind?: "illust" | "novel"
  onTap?: () => void
  hasActiveFilters?: boolean
}) {
  const { tagName, kind, onTap, hasActiveFilters } = props
  const contextMenu = useMemo(() => renderTagContextMenu(tagName), [tagName])
  const items: DockActionItem[] = [
    {
      key: "tag",
      label: tagName || "标签",
      icon: hasActiveFilters ? "line.3.horizontal.decrease.circle.fill" : "number",
      color: "systemBlue",
      action: () => {
        try {
          triggerHaptic("selection")
        } catch {}
        if (onTap) {
          onTap()
        }
        notifyOpenTagAdvancedSearch(tagName, kind)
      },
      contextMenu,
    },
  ]
  return <DockActionBar items={items} />
}

const S_BTN = (k: string, l: string, i: string, c = "systemBlue", a?: () => void) => ({
  key: k, label: l, icon: i, color: c as any, action: a ?? (() => {})
})

/* ============================================================================
 * 路由底栏「静态可视描述」唯一真源
 *
 * 同一块底栏有两个消费方：
 *   1. 页面注册的真件（useRegisterBottomAccessory，带选中态与交互）；
 *   2. 宿主在页面尚未注册时的兜底件（renderRouteInfoBar）。
 * 两边必须长得一模一样，否则首次进入会先看到兜底件、再换成真件（闪一次）。
 * 因此把「条目/文案/图标/颜色」收在这里，页面只补自己的动态部分。
 * ==========================================================================*/

const dockHaptic = () => {
  try {
    triggerHaptic("selection")
  } catch {}
}

/** 设置页装饰条：与 settings.tsx 注册件同源 */
export const SETTINGS_DOCK_ITEMS: DockActionItem[] = [
  {
    key: "title",
    label: "应用设置",
    icon: "gearshape.fill",
    color: "systemPink",
    action: dockHaptic,
  },
  {
    key: "reset",
    label: "重置设置",
    icon: "arrow.counterclockwise",
    color: "systemBlue",
    action: dockHaptic,
  },
]

/** 自定义 AI 页装饰条：provider 名沿用页面侧同一套缩写 */
export function shortenAIProviderName(raw: string): string {
  if (raw === "OpenCode Zen") return "OC Zen"
  if (raw === "OpenCode Go") return "OC Go"
  if (raw === "Google Gemini") return "Gemini"
  if (raw === "Anthropic Claude" || raw === "Anthropic") return "Claude"
  return raw
}

export function customAIDockItems(providerName: string): DockActionItem[] {
  return [
    {
      key: "provider",
      label: providerName,
      icon: "sparkles",
      color: "systemPink",
      action: dockHaptic,
    },
  ]
}

/** 小说书签装饰条：排序项由页面提供回调，兜底件只负责长得一样 */
export function novelBookmarksDockItems(
  isAscending: boolean,
  onToggleSort?: () => void
): DockActionItem[] {
  return [
    {
      key: "title",
      label: "小说书签",
      icon: "book.pages.fill",
      color: "systemPink",
      action: dockHaptic,
    },
    {
      key: "sort",
      label: isAscending ? "正序" : "倒序",
      icon: isAscending ? "arrow.up" : "arrow.down",
      color: "systemBlue",
      action: () => {
        dockHaptic()
        if (onToggleSort) onToggleSort()
      },
    },
  ]
}

/** 收藏库分段条：插画·漫画 / 小说 / 特辑 */
export function librarySegmentedItems<T extends string = string>(
  hideNovels: boolean
): DockSegmentedItem<T>[] {
  const items: DockSegmentedItem<T>[] = [
    { tag: "illustration" as T, label: "插画·漫画" },
  ]
  if (!hideNovels) items.push({ tag: "novel" as T, label: "小说" })
  items.push({ tag: "pixivision" as T, label: "特辑" })
  return items
}

/** 浏览记录分段条：插画 / 漫画 / 小说 */
export function historySegmentedItems<T extends string = string>(
  hideNovels: boolean
): DockSegmentedItem<T>[] {
  const items: DockSegmentedItem<T>[] = [
    { tag: "illustration" as T, label: "插画" },
    { tag: "manga" as T, label: "漫画" },
  ]
  if (!hideNovels) items.push({ tag: "novel" as T, label: "小说" })
  return items
}

/** 用户收藏分段条：插画·漫画 / 小说 */
export function userBookmarksSegmentedItems<T extends string = string>(
  hideNovels: boolean
): DockSegmentedItem<T>[] {
  const items: DockSegmentedItem<T>[] = [
    { tag: "illustration" as T, label: "插画·漫画" },
  ]
  if (!hideNovels) items.push({ tag: "novel" as T, label: "小说" })
  return items
}

/** 作品列表分段条：插画 / 漫画 / 小说 */
export function userWorksSegmentedItems<T extends string = string>(
  hideNovels: boolean
): DockSegmentedItem<T>[] {
  const items: DockSegmentedItem<T>[] = [
    { tag: "illust" as T, label: "插画" },
    { tag: "manga" as T, label: "漫画" },
  ]
  if (!hideNovels) items.push({ tag: "novel" as T, label: "小说" })
  return items
}

/** 屏蔽设置分段条：屏蔽标签 / 屏蔽用户 */
export function blockedSettingsSegmentedItems<T extends string = string>(): DockSegmentedItem<T>[] {
  return [
    { tag: "tag" as T, label: "屏蔽标签" },
    { tag: "user" as T, label: "屏蔽用户" },
  ]
}

export function renderRouteInfoBar(top: string) {
  if (!top) return null

  // 1. 标签系列
  if (
    top.startsWith("tag:") ||
    top.startsWith("novelTag:") ||
    top.startsWith("pixivisionTag:") ||
    top.startsWith("pixivision-tag:")
  ) {
    const colonIdx = top.indexOf(":")
    const rawTag = colonIdx >= 0 ? top.slice(colonIdx + 1) : ""
    let decoded = rawTag
    try {
      decoded = decodeURIComponent(rawTag)
    } catch {}
    if (decoded.includes("?name=")) {
      const namePart = decoded.split("?name=")[1]
      try {
        decoded = decodeURIComponent(namePart)
      } catch {}
    } else if (decoded.includes("?")) {
      decoded = decoded.split("?")[0]
    }
    decoded = decoded.replace(/^#+/, "").trim()
    const isNovel = top.startsWith("novelTag:")
    return (
      <TagFeedDockBar
        key={`tag-${decoded}`}
        tagName={decoded}
        kind={isNovel ? "novel" : "illust"}
      />
    )
  }

  // 2. 相关作品
  if (top.startsWith("relatedIllust:") || top.startsWith("relatedNovel:")) {
    return <DockInfoBar icon="sparkles" title="相关作品推荐" />
  }

  // 3. 用户关系
  if (top.startsWith("userConnections:")) {
    const parts = top.split(":")
    const kind = parts[1]
    const title =
      kind === "mypixiv"
        ? "好友列表"
        : kind === "follower"
        ? "粉丝列表"
        : "关注列表"
    const icon =
      kind === "mypixiv"
        ? "person.2.badge.gearshape"
        : kind === "follower"
        ? "person.2.badge.plus"
        : "person.2"
    return <DockInfoBar icon={icon} title={title} />
  }
  if (top === "connections:following")
    return <DockInfoBar icon="person.2.fill" title="我的关注" />
  if (top === "connections:follower")
    return <DockInfoBar icon="person.2.badge.plus" title="我的粉丝" />
  if (top === "friends")
    return <DockInfoBar icon="person.2.badge.gearshape" title="我的好友" />

  // 4. 作品与用户主页
  // 作品列表与 UserWorksPage 注册件同源（插画 / 漫画 / 小说，随「不看小说」变化）
  if (top === "myWorks" || top.startsWith("userWorks:"))
    return (
      <DockSegmentedBar
        items={userWorksSegmentedItems(loadSettings().hideNovels)}
        value="illust"
        onChanged={() => {}}
      />
    )
  if (top.startsWith("user:"))
    return <DockInfoBar icon="person.crop.circle" title="用户主页" />

  // 5. 消息中心
  if (top === "notifications")
    return <DockInfoBar icon="bell.fill" title="我的通知" />
  if (top.startsWith("notificationsMore:"))
    return <DockInfoBar icon="bell" title="通知详情" />

  // 6. 下载与文件管理
  if (top === "downloadManager") {
    return (
      <DockActionBar
        items={[
          S_BTN("tasks", "任务列表", "list.clipboard", "systemBlue", () => {
            try { triggerHaptic("selection") } catch {}
            requestPixivRoute("downloadTasks")
          }),
          S_BTN("clean", "清理缓存", "trash", "systemBlue", () => {
            try { triggerHaptic("selection") } catch {}
          }),
        ]}
      />
    )
  }
  if (top === "downloadTasks")
    return <DockInfoBar icon="list.clipboard" title="任务列表" />
  if (top === "downloadCreators" || top.startsWith("downloadCreator:")) {
    return <DockInfoBar icon="person.2.fill" title="创作者归档" />
  }
  if (top.startsWith("downloadDetail:")) {
    const cat = top.slice("downloadDetail:".length)
    const catTitle =
      cat === "illustrations" ? "插画下载"
      : cat === "ugoira" ? "动图下载"
      : cat === "manga" ? "漫画下载"
      : cat === "novels" ? "小说下载"
      : cat === "pixivision" ? "特辑导出"
      : "全部下载文件"
    const catIcon =
      cat === "illustrations" ? "photo.fill"
      : cat === "ugoira" ? "play.circle.fill"
      : cat === "manga" ? "photo.on.rectangle.fill"
      : cat === "novels" ? "book.fill"
      : cat === "pixivision" ? "rectangle.stack.fill"
      : "folder.fill"
    return <DockInfoBar icon={catIcon} title={catTitle} />
  }

  // 7. 设置与关于
  if (top === "settings") {
    // 与 settings.tsx 的注册件同源，避免首次进入先显示另一套文案、再跳变
    return <DockActionBar items={SETTINGS_DOCK_ITEMS} />
  }
  if (top === "blockedSettings") {
    return (
      <DockSegmentedBar
        items={blockedSettingsSegmentedItems()}
        value="tag"
        onChanged={() => {}}
      />
    )
  }
  if (top === "customAISettings")
    return (
      <DockActionBar
        items={customAIDockItems(
          shortenAIProviderName(getCustomAIProviderName(loadCustomAIProfile()))
        )}
      />
    )
  if (top.startsWith("rankingCustomPicker:")) {
    const kind = top.slice("rankingCustomPicker:".length)
    const title =
      kind === "illust" ? "自定义插画榜单"
      : kind === "manga" ? "自定义漫画榜单"
      : kind === "novel" ? "自定义小说榜单"
      : "自定义榜单"
    return <DockInfoBar icon="slider.horizontal.3" title={title} />
  }
  if (top === "about")
    return <DockInfoBar icon="info.circle.fill" title="关于 Pix-Scripting" />

  // 8. 收藏与历史（均与页面注册件同源）
  if (top === "library" || top.startsWith("library:") || top === "pixivisionBookmarks") {
    // 初始分类跟随路由，与 LibraryView 的 initialKind 保持一致
    const initialKind =
      top === "pixivisionBookmarks" || top === "library:pixivision"
        ? "pixivision"
        : top === "library:novel"
          ? "novel"
          : "illustration"
    return (
      <DockSegmentedBar
        items={librarySegmentedItems(loadSettings().hideNovels)}
        value={initialKind}
        onChanged={() => {}}
      />
    )
  }
  if (top === "novelBookmarks")
    return <DockActionBar items={novelBookmarksDockItems(false)} />
  if (top.startsWith("userBookmarks:")) {
    // 「不看小说」时页面侧不注册配件，保持原信息胶囊，避免只剩一个分段的空条
    if (loadSettings().hideNovels)
      return <DockInfoBar icon="heart" title="收藏作品" />
    return (
      <DockSegmentedBar
        items={userBookmarksSegmentedItems(false)}
        value="illustration"
        onChanged={() => {}}
      />
    )
  }

  if (top === "history") {
    return (
      <DockSegmentedBar
        items={historySegmentedItems(loadSettings().hideNovels)}
        value="illustration"
        onChanged={() => {}}
      />
    )
  }

  if (top.startsWith("searchResults:")) {
    const hideNovels = loadSettings().hideNovels
    const items = [
      { tag: "illust", label: "插画·漫画" },
      ...(hideNovels ? [] : [{ tag: "novel", label: "小说" }]),
      { tag: "user", label: "用户" },
    ]
    return <DockSegmentedBar items={items} value="illust" onChanged={() => {}} />
  }

  return null
}

function renderDefaultRootTabAccessory(activeTab: string) {
  const settings = loadSettings()
  const hideNovels = settings.hideNovels

  if (activeTab === "discovery") {
    const items = [
      { tag: "illustration", label: "插画" },
      { tag: "manga", label: "漫画" },
    ]
    if (!hideNovels) {
      items.push({ tag: "novel", label: "小说" })
    }
    return (
      <DockSegmentedBar
        items={items}
        value="illustration"
        onChanged={() => {}}
      />
    )
  }

  if (activeTab === "ranking") {
    const modes = getCustomRankingModesForKind("illustration", settings)
    const items = modes.map((m) => ({
      tag: m.value,
      label: m.title,
    }))
    if (items.length <= 1) return null
    return (
      <DockSegmentedBar
        items={items}
        value={items[0].tag}
        onChanged={() => {}}
      />
    )
  }

  if (activeTab === "following") {
    const items = [{ tag: "illust", label: "插画·漫画" }]
    if (!hideNovels) {
      items.push({ tag: "novel", label: "小说" })
    }
    return (
      <DockSegmentedBar items={items} value="illust" onChanged={() => {}} />
    )
  }

  if (activeTab === "search") {
    const items = [
      { tag: "illust", label: "插画·漫画" },
      ...(hideNovels ? [] : [{ tag: "novel", label: "小说" }]),
      { tag: "user", label: "用户" },
    ]
    return (
      <DockSegmentedBar items={items} value="illust" onChanged={() => {}} />
    )
  }

  if (activeTab === "more") {
    return (
      <DockActionBar
        items={[
          {
            key: "reverseSearch",
            label: "以图搜图",
            icon: "photo.badge.magnifyingglass",
            action: () => {
              try {
                triggerHaptic("selection")
              } catch {}
              requestPixivRoute("reverseImageSearch", "more")
            },
          },
          {
            key: "downloadManager",
            label: "下载与文件管理",
            icon: "square.and.arrow.down",
            action: () => {
              try {
                triggerHaptic("selection")
              } catch {}
              requestPixivRoute("downloadManager", "more")
            },
          },
        ]}
      />
    )
  }

  return null
}

export function GlobalBottomAccessoryHost(props: {
  selection: any
  discoveryPath: any
  rankingPath: any
  followingPath: any
  searchPath: any
  morePath: any
}) {
  const [, setTick] = useState(0)

  useEffect(() => {
    const trigger = () => setTick((t) => t + 1)
    const unsubs = [
      subscribeBottomAccessory(trigger),
      props.selection?.subscribe ? props.selection.subscribe(trigger) : null,
      props.discoveryPath?.subscribe ? props.discoveryPath.subscribe(trigger) : null,
      props.rankingPath?.subscribe ? props.rankingPath.subscribe(trigger) : null,
      props.followingPath?.subscribe ? props.followingPath.subscribe(trigger) : null,
      props.searchPath?.subscribe ? props.searchPath.subscribe(trigger) : null,
      props.morePath?.subscribe ? props.morePath.subscribe(trigger) : null,
    ]
    return () => {
      for (const u of unsubs) {
        if (typeof u === "function") u()
      }
    }
  }, [
    props.selection,
    props.discoveryPath,
    props.rankingPath,
    props.followingPath,
    props.searchPath,
    props.morePath,
  ])

  const activeTab = props.selection.value
  let activePath: string[] = []
  if (activeTab === "discovery") activePath = props.discoveryPath.value
  else if (activeTab === "ranking") activePath = props.rankingPath.value
  else if (activeTab === "following") activePath = props.followingPath.value
  else if (activeTab === "search") activePath = props.searchPath.value
  else if (activeTab === "more") activePath = props.morePath.value

  const top = activePath.length > 0 ? activePath[activePath.length - 1] : null

  // 1. 若当前栈顶为插画详情，第 0 毫秒立即原地呈现插画底栏操作台！
  if (top && (top.startsWith("illust:") || top.startsWith("illustDetail:"))) {
    const parts = top.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return <IllustDetailDockBar key={top} illustID={id} />
    }
  }

  // 2. 若当前栈顶为小说详情，第 0 毫秒立即原地呈现小说底栏操作台！
  if (top && (top.startsWith("novel:") || top.startsWith("novelDetail:"))) {
    const parts = top.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return <NovelDetailDockBar key={top} novelID={id} />
    }
  }

  // 3. 若当前栈顶为特辑详情，第 0 毫秒立即原地呈现特辑正文底栏操作台！
  if (top && top.startsWith("pixivision:")) {
    const parts = top.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return <PixivisionDetailDockBar key={top} articleID={id} />
    }
  }

  // 4. 若当前栈顶为漫画系列详情，第 0 毫秒立即原地呈现系列底栏操作台！
  if (top && top.startsWith("mangaSeries:")) {
    const parts = top.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return <SeriesDetailDockBar key={top} seriesID={id} kind="manga" />
    }
  }

  // 5. 若当前栈顶为小说系列详情，第 0 毫秒立即原地呈现系列底栏操作台！
  if (top && top.startsWith("novelSeries:")) {
    const parts = top.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return <SeriesDetailDockBar key={top} seriesID={id} kind="novel" />
    }
  }

  // 6. 原生注册中心匹配（探索、排行、追更、我的、收藏库、历史记录、用户主页等）
  const node = getActiveAccessory(activeTab, activePath)
  if (node) {
    return node
  }

  // 7. 若在二级页面但未注册自定义配件，呈现对应的信息胶囊，绝不显示空白底栏！
  if (top) {
    return renderRouteInfoBar(top)
  }

  // 8. 根 Tab 初始状态直接同构呈现该 Tab 的真实分段栏/操作台，杜绝先出现文字兜底再跳变的闪烁现象！
  return renderDefaultRootTabAccessory(activeTab)
}

/**
 * 浮动毛玻璃药丸胶囊容器（专用于右侧详情/自绘浮动底栏）
 */
export function FloatingGlassCapsuleContainer(props: {
  children: any
  maxWidth?: number | "infinity"
}) {
  return (
    <HStack
      alignment="center"
      frame={{ maxWidth: "infinity" }}
      padding={{ horizontal: 20, bottom: 0 }}
    >
      <HStack
        alignment="center"
        frame={{ maxWidth: props.maxWidth ?? 520 }}
        padding={{ horizontal: 16, vertical: 8 }}
        glassEffect={appGlassNoTint("capsule")}
        contentShape="capsule"
        shadow={shadowFloat}
        background={
          // 用背景测量：背景不参与布局尺寸计算，因此不会影响胶囊自身外观
          <GeometryReader>
            {(proxy) => {
              reportFloatingCapsuleHeight(proxy.size.height)
              return <Rectangle fill="clear" />
            }}
          </GeometryReader>
        }
      >
        {props.children}
      </HStack>
    </HStack>
  )
}

/**
 * 右侧详情大屏专用苹果音乐底部配件宿主
 */
export function DetailBottomAccessoryHost(props: { route: string | null }) {
  const { route } = props
  const [, setTick] = useState(0)

  useEffect(() => {
    return subscribeBottomAccessory(() => setTick((t) => t + 1))
  }, [])

  if (!route) return null

  if (route.startsWith("illust:") || route.startsWith("illustDetail:")) {
    const parts = route.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return (
        <FloatingGlassCapsuleContainer>
          <IllustDetailDockBar key={route} illustID={id} />
        </FloatingGlassCapsuleContainer>
      )
    }
  }

  if (route.startsWith("novel:") || route.startsWith("novelDetail:")) {
    const parts = route.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return (
        <FloatingGlassCapsuleContainer>
          <NovelDetailDockBar key={route} novelID={id} />
        </FloatingGlassCapsuleContainer>
      )
    }
  }

  if (route.startsWith("pixivision:")) {
    const parts = route.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return (
        <FloatingGlassCapsuleContainer>
          <PixivisionDetailDockBar key={route} articleID={id} />
        </FloatingGlassCapsuleContainer>
      )
    }
  }

  if (route.startsWith("mangaSeries:")) {
    const parts = route.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return (
        <FloatingGlassCapsuleContainer>
          <SeriesDetailDockBar key={route} seriesID={id} kind="manga" />
        </FloatingGlassCapsuleContainer>
      )
    }
  }

  if (route.startsWith("novelSeries:")) {
    const parts = route.split(":")
    const id = Number(parts[parts.length - 1])
    if (Number.isFinite(id) && id > 0) {
      return (
        <FloatingGlassCapsuleContainer>
          <SeriesDetailDockBar key={route} seriesID={id} kind="novel" />
        </FloatingGlassCapsuleContainer>
      )
    }
  }

  // 6. 优先读取页面动态注册的自绘交互配件（例如 blockedSettings 的分段选择条，或下载管理、设置的操作条）
  const registeredNode = accessoryRegistry.get(route)
  if (registeredNode) {
    return (
      <FloatingGlassCapsuleContainer>
        {registeredNode}
      </FloatingGlassCapsuleContainer>
    )
  }

  const infoNode = renderRouteInfoBar(route)
  if (infoNode) {
    return (
      <FloatingGlassCapsuleContainer>
        {infoNode}
      </FloatingGlassCapsuleContainer>
    )
  }

  return null
}

