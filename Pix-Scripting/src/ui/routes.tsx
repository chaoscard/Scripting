// 全局路由表：各 Tab 根视图的 navigationDestination 共用
// 注意：navigationDestination 必须挂在根视图属性上（不能作为 NavigationStack 子元素）
import { NavigationDestination, ZStack } from "scripting"
import { getActiveZoomNamespace } from "./NavigationZoomContext"
import { session } from "../api/session"
import { NotFoundRouteView } from "./components/StatusViews"
import { IllustDetailView } from "./illustDetail"
import { PixivisionDetailView } from "./pixivisionDetail"
import { UserDetailView } from "./UserDetailPage"
import { NovelDetailView } from "./NovelDetail"
import { NovelLibraryView } from "./NovelLibrary"
import { TagFeedView } from "./TagFeedPage"
import { RelatedIllustFeedView } from "./relatedIllustFeed"
import { RelatedNovelFeedView } from "./relatedNovelFeed"
import { LibraryView } from "./LibraryView"
import { HistoryView } from "./history"
import { notifyDetailDestinationRendered } from "../store/history"
import { NotificationViewMoreView, NotificationsView } from "./notifications"
import { BlockedSettingsView } from "./blockedSettings"
// 延迟引用 SeriesView 彻底解耦深层循环依赖
function SeriesView(props: any) {
  const mod = require("./seriesView")
  const Comp = mod.SeriesView || mod.default
  return <Comp {...props} />
}

// 延迟引用 HistoryAnalyticsView 解耦
function HistoryAnalyticsView(props: any) {
  const mod = require("./HistoryAnalytics")
  const Comp = mod.HistoryAnalyticsView || mod.default
  return <Comp {...props} />
}
import { UserBookmarksView } from "./UserBookmarksPage"
import { UserConnectionsView, type ConnectionRouteKind } from "./UserConnectionsPage"
import { UserWorksView } from "./UserWorksPage"
import { AboutView } from "./about"
import { RankingCustomPickerView, type CustomRankingPickerKind } from "./rankingCustomPicker"
import {
  DownloadManagerView,
  DownloadTasksView,
  DownloadDetailListView,
  DownloadCreatorsListView,
} from "./downloadManager"
import { seedIllustFromWidgetPool, seedPixivisionFromWidgetPool } from "../store/widgetStore"
import { seedIllustFromPixivCache } from "../image/imageLoader"
import { normalizeRoute, setGlobalRouteRenderer, setDetailRouteRenderer } from "../store/routeNavigation"
export { normalizeRoute } from "../store/routeNavigation"
export { destinationElement } from "./DestinationElement"

// 延迟引用 SettingsView 彻底解耦深层循环依赖
function SettingsView(props: any) {
  const mod = require("./settings")
  const Comp = mod.SettingsView || mod.default
  return <Comp {...props} />
}

// 延迟引用 SearchView 渲染原生压栈搜索结果页
function SearchResultsRoute(props: { sessionID: number }) {
  const mod = require("./search")
  const Comp = mod.SearchView || mod.default
  return <Comp sessionID={props.sessionID} />
}

// 解析 "xxx:123" 形式的数值 id；非法输入返回 null（避免 NaN 传给详情页）
function parseID(value: string, prefix: string): number | null {
  const normalized = normalizeRoute(value)
  if (normalized.startsWith(prefix)) {
    const id = Number(normalized.slice(prefix.length))
    return Number.isFinite(id) && id > 0 ? id : null
  }
  if (prefix === "illust:" && /^\d+$/.test(normalized)) {
    const id = Number(normalized)
    return Number.isFinite(id) && id > 0 ? id : null
  }
  return null
}

// 解析 URL 编码的标签名；畸形百分号编码抛异常时回退原始文本
function decodeTag(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function withZoomTransition(route: string, node: any) {
  const ns = getActiveZoomNamespace()
  if (!ns || !node) return node
  return (
    <ZStack
      navigationTransition={{
        type: "zoom",
        sourceID: route,
        namespace: ns,
      }}
    >
      {node}
    </ZStack>
  )
}

export function renderDestination(rawPage: string) {
  const page = normalizeRoute(rawPage)
  if (page.startsWith("illust:")) {
    const id = parseID(page, "illust:")
    notifyDetailDestinationRendered("illust", id ?? undefined)
    if (id != null) {
      seedIllustFromWidgetPool(id)
      seedIllustFromPixivCache(id)
      return withZoomTransition(`illust:${id}`, <IllustDetailView key={`illust-${id}`} illustID={id} />)
    }
  }
  if (page.startsWith("pixivision:")) {
    const id = parseID(page, "pixivision:")
    if (id != null) {
      seedPixivisionFromWidgetPool(id)
      return withZoomTransition(`pixivision:${id}`, <PixivisionDetailView articleID={id} />)
    }
  }
  if (page.startsWith("user:")) {
    const id = parseID(page, "user:")
    if (id != null) return withZoomTransition(`user:${id}`, <UserDetailView userID={id} />)
  }
  if (page.startsWith("novel:")) {
    const id = parseID(page, "novel:")
    notifyDetailDestinationRendered("novel", id ?? undefined)
    if (id != null) return withZoomTransition(`novel:${id}`, <NovelDetailView key={`novel-${id}`} novelID={id} />)
  }
  if (page.startsWith("mangaSeries:")) {
    const id = parseID(page, "mangaSeries:")
    notifyDetailDestinationRendered()
    if (id != null) return withZoomTransition(`mangaSeries:${id}`, <SeriesView kind="manga" seriesID={id} />)
  }
  if (page.startsWith("novelSeries:")) {
    const id = parseID(page, "novelSeries:")
    notifyDetailDestinationRendered()
    if (id != null) return withZoomTransition(`novelSeries:${id}`, <SeriesView kind="novel" seriesID={id} />)
  }
  if (page.startsWith("relatedIllust:")) {
    const id = parseID(page, "relatedIllust:")
    notifyDetailDestinationRendered()
    if (id != null) return <RelatedIllustFeedView illustID={id} />
  }
  if (page.startsWith("relatedNovel:")) {
    const id = parseID(page, "relatedNovel:")
    notifyDetailDestinationRendered()
    if (id != null) return <RelatedNovelFeedView novelID={id} />
  }
  if (page.startsWith("tag:")) {
    return <TagFeedView tag={decodeTag(page.slice("tag:".length))} kind="illust" />
  }
  if (page.startsWith("novelTag:")) {
    return <TagFeedView tag={decodeTag(page.slice("novelTag:".length))} kind="novel" />
  }
  if (page.startsWith("pixivisionTag:")) {
    return <TagFeedView tag={decodeTag(page.slice("pixivisionTag:".length))} kind="pixivision" />
  }
  if (page.startsWith("pixivision-tag:")) {
    return <TagFeedView tag={decodeTag(page.slice("pixivision-tag:".length))} kind="pixivision" />
  }
  if (page === "pixivisionBookmarks" || page === "library:pixivision") return <LibraryView initialKind="pixivision" />
  if (page === "novelBookmarks") return <NovelLibraryView />
  if (page === "library:novel") return <LibraryView initialKind="novel" />
  if (page === "library:illustration" || page === "library:illust" || page === "library") return <LibraryView initialKind="illustration" />
  if (page === "history") return <HistoryView />
  if (page === "historyAnalytics" || page.startsWith("historyAnalytics:")) {
    const scope = page.includes(":") ? page.split(":")[1] : undefined
    return <HistoryAnalyticsView initialScope={scope as any} />
  }
  if (page === "notifications") return <NotificationsView />
  if (page.startsWith("notificationsMore:")) {
    const id = parseID(page, "notificationsMore:")
    if (id != null) return <NotificationViewMoreView notificationID={id} />
  }
  if (page.startsWith("userBookmarks:")) {
    const id = parseID(page, "userBookmarks:")
    if (id != null) return <UserBookmarksView userID={id} />
  }
  if (page.startsWith("userConnections:")) {
    const parts = page.split(":")
    const kind = parts[1]
    const id = parts.length === 3 ? Number(parts[2]) : null
    if (
      (kind === "following" || kind === "follower" || kind === "mypixiv") &&
      Number.isFinite(id) &&
      (id as number) > 0
    ) {
      return (
        <UserConnectionsView
          kind={kind as ConnectionRouteKind}
          userID={id as number}
          title={kind === "mypixiv" ? "好友" : kind === "follower" ? "粉丝" : "关注"}
        />
      )
    }
  }
  if (page === "connections:following") return <UserConnectionsView kind="following" />
  if (page === "connections:follower") return <UserConnectionsView kind="follower" />
  if (page === "friends") {
    return (
      <UserConnectionsView
        kind="mypixiv"
        userID={session.userID ?? undefined}
        title="我的好友"
      />
    )
  }
  if (page === "myWorks") {
    return <UserWorksView title="我的作品" />
  }
  if (page.startsWith("userWorks:")) {
    const id = parseID(page, "userWorks:")
    if (id != null) return <UserWorksView userID={id} title="作品" />
  }
  if (page.startsWith("rankingCustomPicker:")) {
    const kind = page.slice("rankingCustomPicker:".length) as CustomRankingPickerKind
    if (kind === "illust" || kind === "manga" || kind === "novel") {
      return <RankingCustomPickerView kind={kind} />
    }
  }
  if (page.startsWith("searchResults:")) {
    const sessionID = Number(page.slice("searchResults:".length))
    if (Number.isFinite(sessionID) && sessionID > 0) {
      return <SearchResultsRoute sessionID={sessionID} />
    }
  }
  if (page === "downloadManager") return <DownloadManagerView />
  if (page === "downloadTasks") return <DownloadTasksView />
  if (page === "downloadCreators") return <DownloadCreatorsListView />
  if (page.startsWith("downloadCreator:")) {
    const folder = page.slice("downloadCreator:".length)
    return <DownloadDetailListView creatorFolder={folder} />
  }
  if (page.startsWith("downloadDetail:")) {
    const cat = page.slice("downloadDetail:".length)
    return <DownloadDetailListView category={cat as any} />
  }
  if (page === "blockedSettings") return <BlockedSettingsView />
  if (page === "settings") return <SettingsView />
  if (page === "about") return <AboutView />
  // 统一未知路由与损坏深链缺省页，避免白屏
  return <NotFoundRouteView rawRoute={rawPage} />
}

// 注册平行视界右侧详情渲染器与全局路由渲染器
setDetailRouteRenderer(renderDestination)
setGlobalRouteRenderer(renderDestination)
