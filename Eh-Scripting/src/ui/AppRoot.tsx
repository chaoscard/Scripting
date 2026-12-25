import {
  Navigation,
  NavigationDestination,
  NavigationStack,
  Tab,
  TabView,
  ZStack,
  useCallback,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
} from "scripting"
import { initEhEngine } from "../api"
import { getHostBaseUrl } from "../config"
import {
  consumePendingRoute,
  getPreferredColorScheme,
  recordGalleryVisit,
  usePendingRoute,
  useSettings,
} from "../store"
import type {
  AppRootProps,
  AppTab,
  Gallery,
  StartupRoute,
} from "../types"
import { EmptyStateView } from "./components"
import { GalleryDetailView } from "./detail"
import { FavoritesView, HistoryDownloadsView } from "./favorites"
import { HomeView } from "./home"
import { GalleryReaderView } from "./reader"
import { SearchView, type ExternalSearchTrigger } from "./search"
import { SettingsView } from "./settings"
import { ehAccentColor, topBarScrollEdge } from "./theme"

const galleryRouteCache = new Map<string, Gallery>()

function routeKeyForGallery(gallery: Pick<Gallery, "gid" | "token">): string {
  return `gallery:${gallery.gid}:${gallery.token}`
}

function registerGalleryRoute(gallery: Gallery): string {
  const key = routeKeyForGallery(gallery)
  galleryRouteCache.set(key, gallery)
  return key
}

function buildStubGallery(
  gid: string,
  token: string,
  host: "ehentai" | "exhentai"
): Gallery {
  return {
    gid,
    token,
    title: `画廊 #${gid}`,
    category: "Misc",
    rating: 0,
    pageCount: 0,
    postedDate: "",
    galleryUrl: `${getHostBaseUrl(host)}/g/${gid}/${token}/`,
    tags: [],
  }
}

export function AppRoot(props: AppRootProps = {}) {
  // Ensure API image cache, tag translator, and downloads reconciler are initialized
  useMemo(() => {
    initEhEngine()
  }, [])

  const [settings] = useSettings()
  const pendingStoreRoute = usePendingRoute()
  const dismiss = Navigation.useDismiss()

  const initialTab: AppTab = props.initialRoute?.tab ?? "home"
  const selection = useObservable<string>(initialTab)

  const homePath = useObservable<string[]>([])
  const favoritesPath = useObservable<string[]>([])
  const historyPath = useObservable<string[]>([])
  const searchPath = useObservable<string[]>([])

  const [externalSearch, setExternalSearch] = useState<ExternalSearchTrigger | null>(
    null
  )
  const [openLoginNonce, setOpenLoginNonce] = useState(0)
  const [readerSession, setReaderSession] = useState<{
    gallery: Gallery
    initialPage?: number
  } | null>(null)

  const searchNonceRef = useRef(0)
  const handledInitialRef = useRef(false)

  const pathForTab = useCallback(
    (tab: AppTab) => {
      if (tab === "favorites") return favoritesPath
      if (tab === "history") return historyPath
      if (tab === "search") return searchPath
      return homePath
    },
    [homePath, favoritesPath, historyPath, searchPath]
  )

  const pushGalleryOnTab = useCallback(
    (tab: AppTab, gallery: Gallery) => {
      recordGalleryVisit(gallery)
      const key = registerGalleryRoute(gallery)
      const targetPath = pathForTab(tab)
      const cur = targetPath.value
      if (cur.length > 0 && cur[cur.length - 1] === key) return
      targetPath.setValue([...cur, key])
    },
    [pathForTab]
  )

  const handleOpenGallery = useCallback(
    (gallery: Gallery) => {
      const currentTab = (selection.value ?? "home") as AppTab
      const targetTab: AppTab = currentTab === "settings" ? "home" : currentTab
      if (currentTab === "settings") {
        selection.setValue("home")
      }
      pushGalleryOnTab(targetTab, gallery)
    },
    [selection, pushGalleryOnTab]
  )

  const handleOpenReader = useCallback(
    (gallery: Gallery, initialPage?: number) => {
      recordGalleryVisit(gallery, initialPage)
      setReaderSession({ gallery, initialPage })
    },
    []
  )

  const handleTagTap = useCallback(
    (tagQuery: string) => {
      const trimmed = tagQuery.trim()
      if (!trimmed) return
      if (searchPath.value.length > 0) {
        searchPath.setValue([])
      }
      searchNonceRef.current += 1
      setExternalSearch({
        query: trimmed,
        nonce: searchNonceRef.current,
      })
      selection.setValue("search")
    },
    [searchPath, selection]
  )

  const handleUploaderTap = useCallback(
    (uploader: string) => {
      const trimmed = uploader.trim()
      if (!trimmed) return
      const query = trimmed.includes(" ")
        ? `uploader:"${trimmed}"`
        : `uploader:${trimmed}`
      handleTagTap(query)
    },
    [handleTagTap]
  )

  const handleOpenLogin = useCallback(() => {
    setOpenLoginNonce((n) => n + 1)
    selection.setValue("settings")
  }, [selection])

  const applyStartupRoute = useCallback(
    (route: StartupRoute | null | undefined) => {
      if (!route) return
      if (route.tab) {
        selection.setValue(route.tab)
      }
      if (route.query && route.query.trim()) {
        handleTagTap(route.query)
      }
      if (route.gid && route.token) {
        const stub = buildStubGallery(route.gid, route.token, settings.host)
        if (route.route === "reader") {
          handleOpenReader(stub, route.page)
        } else if (route.route === "detail") {
          const targetTab: AppTab =
            route.tab && route.tab !== "settings" ? route.tab : "home"
          selection.setValue(targetTab)
          pushGalleryOnTab(targetTab, stub)
        }
      }
    },
    [selection, handleTagTap, settings.host, handleOpenReader, pushGalleryOnTab]
  )

  useEffect(() => {
    if (!handledInitialRef.current && props.initialRoute) {
      handledInitialRef.current = true
      applyStartupRoute(props.initialRoute)
    }
  }, [props.initialRoute, applyStartupRoute])

  useEffect(() => {
    if (!pendingStoreRoute) return
    const consumed = consumePendingRoute()
    if (consumed) {
      applyStartupRoute(consumed)
    }
  }, [pendingStoreRoute, applyStartupRoute])

  const renderDestination = useCallback(
    (routeKey: string) => {
      const cached = galleryRouteCache.get(routeKey)
      if (cached) {
        return (
          <GalleryDetailView
            gallery={cached}
            onTagTap={handleTagTap}
            onUploaderTap={handleUploaderTap}
            onOpenGallery={handleOpenGallery}
            onOpenReader={handleOpenReader}
          />
        )
      }
      const match = /^gallery:(\d+):([a-f0-9]+)$/i.exec(routeKey)
      if (match) {
        const stub = buildStubGallery(match[1], match[2], settings.host)
        return (
          <GalleryDetailView
            gallery={stub}
            onTagTap={handleTagTap}
            onUploaderTap={handleUploaderTap}
            onOpenGallery={handleOpenGallery}
            onOpenReader={handleOpenReader}
          />
        )
      }
      return (
        <EmptyStateView
          title="页面不可用"
          subtitle="未能找到目标画廊信息。"
          systemImage="exclamationmark.triangle"
        />
      )
    },
    [
      handleTagTap,
      handleUploaderTap,
      handleOpenGallery,
      handleOpenReader,
      settings.host,
    ]
  )

  const navDestination = (
    <NavigationDestination>
      {(routeKey: string) => renderDestination(routeKey)}
    </NavigationDestination>
  )

  const preferredColorScheme = getPreferredColorScheme(settings)
  const topBarEdge = topBarScrollEdge(settings.topBarEffect)
  const activeTint = ehAccentColor()

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      preferredColorScheme={preferredColorScheme}
      environments={{ colorScheme: preferredColorScheme }}
      scrollEdgeEffectStyle={topBarEdge.scrollEdgeEffectStyle}
      scrollEdgeEffectHidden={topBarEdge.scrollEdgeEffectHidden}
    >
      {/* All 5 <Tab> nodes are explicit direct children of <TabView> (Scripting bridge requirement). */}
      <TabView
        selection={selection}
        tabViewStyle="sidebarAdaptable"
        tabBarMinimizeBehavior="onScrollDown"
        tabViewSearchActivation="automatic"
        tint={activeTint}
      >
        <Tab title="首页" systemImage="house.fill" value="home">
          <NavigationStack path={homePath} tint={activeTint}>
            <HomeView
              navigationDestination={navDestination}
              onSelectGallery={(g) => pushGalleryOnTab("home", g)}
              onReadGallery={handleOpenReader}
              onTagTap={handleTagTap}
              onUploaderTap={handleUploaderTap}
              onOpenLogin={handleOpenLogin}
              onClose={dismiss}
            />
          </NavigationStack>
        </Tab>

        <Tab title="收藏" systemImage="heart.fill" value="favorites">
          <NavigationStack path={favoritesPath} tint={activeTint}>
            <FavoritesView
              navigationDestination={navDestination}
              onSelectGallery={(g) => pushGalleryOnTab("favorites", g)}
              onReadGallery={handleOpenReader}
              onTagTap={handleTagTap}
              onUploaderTap={handleUploaderTap}
              onOpenLogin={handleOpenLogin}
              onClose={dismiss}
            />
          </NavigationStack>
        </Tab>

        <Tab title="历史" systemImage="clock.fill" value="history">
          <NavigationStack path={historyPath} tint={activeTint}>
            <HistoryDownloadsView
              navigationDestination={navDestination}
              onSelectGallery={(g) => pushGalleryOnTab("history", g)}
              onReadGallery={handleOpenReader}
              onClose={dismiss}
            />
          </NavigationStack>
        </Tab>

        <Tab title="设置" systemImage="gearshape.fill" value="settings">
          <NavigationStack tint={activeTint}>
            <SettingsView
              openLoginNonce={openLoginNonce}
              onClose={dismiss}
            />
          </NavigationStack>
        </Tab>

        <Tab
          title="搜索"
          systemImage="magnifyingglass"
          value="search"
          role="search"
        >
          <NavigationStack path={searchPath} tint={activeTint}>
            <SearchView
              navigationDestination={navDestination}
              externalTrigger={externalSearch}
              onSelectGallery={(g) => pushGalleryOnTab("search", g)}
              onReadGallery={handleOpenReader}
              onTagTap={handleTagTap}
              onUploaderTap={handleUploaderTap}
              onClose={dismiss}
            />
          </NavigationStack>
        </Tab>
      </TabView>

      {/* Full-screen immersive reader overlay (replaces unreliable root fullScreenCover over TabView) */}
      {readerSession ? (
        <ZStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          background="#000000"
          ignoresSafeArea={true}
          zIndex={100}
        >
          <GalleryReaderView
            gallery={readerSession.gallery}
            initialPage={readerSession.initialPage}
            onDismiss={() => setReaderSession(null)}
          />
        </ZStack>
      ) : null}
    </ZStack>
  )
}

export default AppRoot
