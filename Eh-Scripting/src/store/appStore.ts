import { useEffect, useState, type ColorScheme } from "scripting"
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_FAVORITE_FOLDER_NAMES,
  DEFAULT_SEARCH_FILTER,
  MAX_HISTORY_ITEMS,
  MAX_SEARCH_HISTORY_ITEMS,
  STORAGE_KEYS,
} from "../config"
import { bindHapticsEnabledResolver } from "../platform/haptics"
import { storageGetJSON, storageSetJSON } from "../platform/storage"
import type {
  AppSettings,
  AuthState,
  DownloadTask,
  EhCookies,
  FilterScope,
  Gallery,
  GalleryHost,
  HistoryEntry,
  ReadingProgressEntry,
  SearchFilter,
  SearchHistoryItem,
  StartupRoute,
  TagSuggestion,
  TagTranslationEntry,
  TagTranslationMeta,
  UserProfile,
} from "../types"

// ---------------------------------------------------------------------------
// Generic Slice Subscription Helper
// ---------------------------------------------------------------------------

type Listener = () => void

class SliceEmitter {
  private listeners = new Set<Listener>()
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  emit(): void {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {}
    }
  }
}

const settingsEmitter = new SliceEmitter()
const authEmitter = new SliceEmitter()
const filtersEmitter = new SliceEmitter()
const historyEmitter = new SliceEmitter()
const searchHistoryEmitter = new SliceEmitter()
const progressEmitter = new SliceEmitter()
const tagMetaEmitter = new SliceEmitter()
const downloadsEmitter = new SliceEmitter()
const routeEmitter = new SliceEmitter()

// ---------------------------------------------------------------------------
// 1. Settings Slice
// ---------------------------------------------------------------------------

let settingsCache: AppSettings | null = null

export function getSettings(): AppSettings {
  if (!settingsCache) {
    const raw = storageGetJSON<Partial<AppSettings>>(STORAGE_KEYS.SETTINGS, {})
    settingsCache = {
      ...DEFAULT_APP_SETTINGS,
      ...raw,
      host: raw.host === "exhentai" ? "exhentai" : "ehentai",
    }
  }
  return settingsCache
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = {
    ...getSettings(),
    ...patch,
  }
  settingsCache = next
  storageSetJSON(STORAGE_KEYS.SETTINGS, next)
  settingsEmitter.emit()
  return next
}

export function resetSettings(): AppSettings {
  settingsCache = { ...DEFAULT_APP_SETTINGS }
  storageSetJSON(STORAGE_KEYS.SETTINGS, settingsCache)
  settingsEmitter.emit()
  return settingsCache
}

export function onSettingsChanged(fn: Listener): () => void {
  return settingsEmitter.subscribe(fn)
}

export function useSettings(): [AppSettings, (patch: Partial<AppSettings>) => void] {
  const [state, setState] = useState<AppSettings>(() => getSettings())
  useEffect(() => {
    setState(getSettings())
    return settingsEmitter.subscribe(() => setState(getSettings()))
  }, [])
  return [state, updateSettings]
}

export function getPreferredColorScheme(
  settings: AppSettings = getSettings()
): ColorScheme | undefined {
  if (settings.colorScheme === "light") return "light"
  if (settings.colorScheme === "dark") return "dark"
  return undefined
}

bindHapticsEnabledResolver(() => getSettings().hapticsEnabled)

// ---------------------------------------------------------------------------
// 2. Auth, Cookies & User Profile Slice
// ---------------------------------------------------------------------------

const EMPTY_COOKIES: EhCookies = {
  ipb_member_id: "",
  ipb_pass_hash: "",
  igneous: "",
  sk: "",
  hath_perks: "",
  nw: "1",
}

const DEFAULT_AUTH_STATE: AuthState = {
  cookies: { ...EMPTY_COOKIES },
  isSignedIn: false,
  exHentaiAccessible: false,
  user: {
    favoriteNames: { ...DEFAULT_FAVORITE_FOLDER_NAMES },
  },
}

let authCache: AuthState | null = null

function computeSignedIn(cookies: EhCookies): boolean {
  return (
    cookies.ipb_member_id.trim().length > 0 &&
    cookies.ipb_pass_hash.trim().length > 0
  )
}

function computeExAccessible(cookies: EhCookies): boolean {
  const ig = cookies.igneous.trim().toLowerCase()
  return computeSignedIn(cookies) && ig.length > 0 && ig !== "mystery" && ig !== "expired"
}

export function getAuthState(): AuthState {
  if (!authCache) {
    const raw = storageGetJSON<Partial<AuthState>>(STORAGE_KEYS.AUTH, {})
    const cookies: EhCookies = {
      ...EMPTY_COOKIES,
      ...(raw.cookies ?? {}),
    }
    const user: UserProfile = {
      favoriteNames: {
        ...DEFAULT_FAVORITE_FOLDER_NAMES,
        ...(raw.user?.favoriteNames ?? {}),
      },
      displayName: raw.user?.displayName,
      avatarUrl: raw.user?.avatarUrl,
      credits: raw.user?.credits,
      galleryPoints: raw.user?.galleryPoints,
      lastUpdatedAt: raw.user?.lastUpdatedAt,
    }
    authCache = {
      cookies,
      isSignedIn: computeSignedIn(cookies),
      exHentaiAccessible: raw.exHentaiAccessible ?? computeExAccessible(cookies),
      user,
    }
  }
  return authCache
}

export function getCookies(): EhCookies {
  return getAuthState().cookies
}

export function isSignedIn(): boolean {
  return getAuthState().isSignedIn
}

export function setCookies(patch: Partial<EhCookies>): AuthState {
  const current = getAuthState()
  const nextCookies: EhCookies = {
    ...current.cookies,
    ...patch,
    ipb_member_id: (patch.ipb_member_id ?? current.cookies.ipb_member_id).trim(),
    ipb_pass_hash: (patch.ipb_pass_hash ?? current.cookies.ipb_pass_hash).trim(),
    igneous: (patch.igneous ?? current.cookies.igneous).trim(),
    sk: (patch.sk ?? current.cookies.sk ?? "").trim(),
  }
  const signedIn = computeSignedIn(nextCookies)
  const exAccessible = computeExAccessible(nextCookies)
  const next: AuthState = {
    ...current,
    cookies: nextCookies,
    isSignedIn: signedIn,
    exHentaiAccessible: exAccessible,
  }
  authCache = next
  storageSetJSON(STORAGE_KEYS.AUTH, next)
  authEmitter.emit()
  return next
}

export function clearCookies(): AuthState {
  authCache = {
    cookies: { ...EMPTY_COOKIES },
    isSignedIn: false,
    exHentaiAccessible: false,
    user: {
      favoriteNames: { ...DEFAULT_FAVORITE_FOLDER_NAMES },
    },
  }
  storageSetJSON(STORAGE_KEYS.AUTH, authCache)
  // Switch back to E-Hentai if currently on ExHentai
  if (getSettings().host === "exhentai") {
    updateSettings({ host: "ehentai" })
  }
  authEmitter.emit()
  return authCache
}

export function setExHentaiAccessible(accessible: boolean): void {
  const current = getAuthState()
  if (current.exHentaiAccessible === accessible) return
  authCache = { ...current, exHentaiAccessible: accessible }
  storageSetJSON(STORAGE_KEYS.AUTH, authCache)
  authEmitter.emit()
}

export function updateUserProfile(patch: Partial<UserProfile>): UserProfile {
  const current = getAuthState()
  const nextUser: UserProfile = {
    ...current.user,
    ...patch,
    favoriteNames: {
      ...current.user.favoriteNames,
      ...(patch.favoriteNames ?? {}),
    },
    lastUpdatedAt: Date.now(),
  }
  authCache = { ...current, user: nextUser }
  storageSetJSON(STORAGE_KEYS.AUTH, authCache)
  authEmitter.emit()
  return nextUser
}

export function setFavoriteFolderNames(names: Record<number, string>): void {
  const cleaned: Record<number, string> = {}
  for (let i = 0; i <= 9; i++) {
    const val = names[i]?.trim()
    if (val) cleaned[i] = val
  }
  if (Object.keys(cleaned).length > 0) {
    updateUserProfile({ favoriteNames: cleaned })
  }
}

export function getFavoriteFolderName(index: number): string {
  if (index === -1) return "全部收藏"
  const names = getAuthState().user.favoriteNames
  return names[index] || DEFAULT_FAVORITE_FOLDER_NAMES[index] || `收藏夹 ${index}`
}

/**
 * Builds the standard HTTP `Cookie` header string for E-Hentai or ExHentai requests.
 * Always includes `nw=1` to bypass offensive content warnings automatically.
 */
export function getCookieHeader(host: GalleryHost = getSettings().host): string {
  const c = getCookies()
  const parts: string[] = []
  if (c.ipb_member_id) parts.push(`ipb_member_id=${c.ipb_member_id}`)
  if (c.ipb_pass_hash) parts.push(`ipb_pass_hash=${c.ipb_pass_hash}`)
  if (host === "exhentai" && c.igneous) parts.push(`igneous=${c.igneous}`)
  if (c.sk) parts.push(`sk=${c.sk}`)
  if (c.hath_perks) parts.push(`hath_perks=${c.hath_perks}`)
  parts.push(`nw=${c.nw || "1"}`)
  return parts.join("; ")
}

export function onAuthChanged(fn: Listener): () => void {
  return authEmitter.subscribe(fn)
}

export function useAuth(): AuthState {
  const [state, setState] = useState<AuthState>(() => getAuthState())
  useEffect(() => {
    setState(getAuthState())
    return authEmitter.subscribe(() => setState(getAuthState()))
  }, [])
  return state
}

// ---------------------------------------------------------------------------
// 3. Filters Slice (search / global / watched)
// ---------------------------------------------------------------------------

type FilterMap = Record<FilterScope, SearchFilter>
let filtersCache: FilterMap | null = null

function loadFiltersMap(): FilterMap {
  if (!filtersCache) {
    const raw = storageGetJSON<Partial<FilterMap>>(STORAGE_KEYS.FILTERS, {})
    filtersCache = {
      search: { ...DEFAULT_SEARCH_FILTER, ...(raw.search ?? {}) },
      global: { ...DEFAULT_SEARCH_FILTER, ...(raw.global ?? {}) },
      watched: { ...DEFAULT_SEARCH_FILTER, ...(raw.watched ?? {}) },
    }
  }
  return filtersCache
}

export function getFilter(scope: FilterScope = "search"): SearchFilter {
  return loadFiltersMap()[scope]
}

export function setFilter(
  scope: FilterScope,
  next: SearchFilter
): SearchFilter {
  const map = loadFiltersMap()
  const sanitized: SearchFilter = {
    ...DEFAULT_SEARCH_FILTER,
    ...next,
    excludedCategories: { ...(next.excludedCategories ?? {}) },
    minRating: Math.max(2, Math.min(5, Math.round(next.minRating || 2))),
  }
  filtersCache = { ...map, [scope]: sanitized }
  storageSetJSON(STORAGE_KEYS.FILTERS, filtersCache)
  filtersEmitter.emit()
  return sanitized
}

export function resetFilter(scope: FilterScope = "search"): SearchFilter {
  return setFilter(scope, { ...DEFAULT_SEARCH_FILTER, excludedCategories: {} })
}

export function useFilter(
  scope: FilterScope = "search"
): [SearchFilter, (next: SearchFilter) => void, () => void] {
  const [state, setState] = useState<SearchFilter>(() => getFilter(scope))
  useEffect(() => {
    setState(getFilter(scope))
    return filtersEmitter.subscribe(() => setState(getFilter(scope)))
  }, [scope])
  return [
    state,
    (next) => setFilter(scope, next),
    () => resetFilter(scope),
  ]
}

// ---------------------------------------------------------------------------
// 4. Browsing History Slice
// ---------------------------------------------------------------------------

let historyCache: HistoryEntry[] | null = null

export function getHistory(): HistoryEntry[] {
  if (!historyCache) {
    const raw = storageGetJSON<HistoryEntry[]>(STORAGE_KEYS.HISTORY, [])
    historyCache = Array.isArray(raw) ? raw : []
  }
  return historyCache
}

export function recordGalleryVisit(
  gallery: Gallery,
  lastReadPage?: number
): void {
  if (!getSettings().recordHistory) return
  const current = getHistory()
  const existing = current.find((item) => item.gid === gallery.gid)
  const resolvedPage =
    typeof lastReadPage === "number" && lastReadPage > 0
      ? lastReadPage
      : existing?.lastReadPage ?? getReadingProgress(gallery.gid)?.currentPage ?? 0

  const entry: HistoryEntry = {
    gid: gallery.gid,
    token: gallery.token,
    title: gallery.title,
    jpnTitle: gallery.jpnTitle,
    category: gallery.category,
    coverUrl: gallery.coverUrl,
    uploader: gallery.uploader,
    rating: gallery.rating,
    pageCount: gallery.pageCount,
    postedDate: gallery.postedDate,
    galleryUrl: gallery.galleryUrl,
    language: gallery.language,
    lastReadPage: resolvedPage,
    lastOpenAt: Date.now(),
  }

  const next = [entry, ...current.filter((item) => item.gid !== gallery.gid)].slice(
    0,
    MAX_HISTORY_ITEMS
  )
  historyCache = next
  storageSetJSON(STORAGE_KEYS.HISTORY, next)
  historyEmitter.emit()
}

export function removeHistoryItem(gid: string): void {
  const next = getHistory().filter((item) => item.gid !== gid)
  historyCache = next
  storageSetJSON(STORAGE_KEYS.HISTORY, next)
  historyEmitter.emit()
}

export function clearHistory(): void {
  historyCache = []
  storageSetJSON(STORAGE_KEYS.HISTORY, [])
  historyEmitter.emit()
}

export function useHistory(): HistoryEntry[] {
  const [items, setItems] = useState<HistoryEntry[]>(() => getHistory())
  useEffect(() => {
    setItems(getHistory())
    return historyEmitter.subscribe(() => setItems(getHistory()))
  }, [])
  return items
}

// ---------------------------------------------------------------------------
// 5. Reading Progress Slice (1-based page index)
// ---------------------------------------------------------------------------

type ProgressMap = Record<string, ReadingProgressEntry>
let progressCache: ProgressMap | null = null

function loadProgressMap(): ProgressMap {
  if (!progressCache) {
    const raw = storageGetJSON<ProgressMap>(STORAGE_KEYS.READING_PROGRESS, {})
    progressCache = raw && typeof raw === "object" ? raw : {}
  }
  return progressCache
}

export function getReadingProgress(gid: string): ReadingProgressEntry | null {
  return loadProgressMap()[gid] ?? null
}

export function getAllReadingProgress(): ProgressMap {
  return loadProgressMap()
}

export function setReadingProgress(
  gid: string,
  token: string,
  currentPage: number,
  totalPages: number
): ReadingProgressEntry {
  const safePage = Math.max(1, Math.min(Math.max(1, totalPages), Math.round(currentPage)))
  const entry: ReadingProgressEntry = {
    gid,
    token,
    currentPage: safePage,
    totalPages: Math.max(1, totalPages),
    updatedAt: Date.now(),
  }
  const map = loadProgressMap()
  progressCache = { ...map, [gid]: entry }
  storageSetJSON(STORAGE_KEYS.READING_PROGRESS, progressCache)
  progressEmitter.emit()

  // Also keep matching history item's lastReadPage synchronized
  const hist = getHistory()
  const idx = hist.findIndex((item) => item.gid === gid)
  if (idx >= 0 && hist[idx].lastReadPage !== safePage) {
    const updated = [...hist]
    updated[idx] = {
      ...updated[idx],
      lastReadPage: safePage,
      lastOpenAt: Date.now(),
    }
    historyCache = updated
    storageSetJSON(STORAGE_KEYS.HISTORY, updated)
    historyEmitter.emit()
  }

  return entry
}

export function clearReadingProgress(gid: string): void {
  const map = { ...loadProgressMap() }
  delete map[gid]
  progressCache = map
  storageSetJSON(STORAGE_KEYS.READING_PROGRESS, progressCache)
  progressEmitter.emit()
}

export function useReadingProgress(gid: string): ReadingProgressEntry | null {
  const [entry, setEntry] = useState<ReadingProgressEntry | null>(() =>
    getReadingProgress(gid)
  )
  useEffect(() => {
    setEntry(getReadingProgress(gid))
    return progressEmitter.subscribe(() => setEntry(getReadingProgress(gid)))
  }, [gid])
  return entry
}

// ---------------------------------------------------------------------------
// 6. Search History Slice
// ---------------------------------------------------------------------------

let searchHistoryCache: SearchHistoryItem[] | null = null

export function getSearchHistory(): SearchHistoryItem[] {
  if (!searchHistoryCache) {
    const raw = storageGetJSON<SearchHistoryItem[]>(STORAGE_KEYS.SEARCH_HISTORY, [])
    searchHistoryCache = Array.isArray(raw) ? raw : []
  }
  return searchHistoryCache
}

export function addSearchHistory(query: string): void {
  const trimmed = query.trim()
  if (!trimmed) return
  const current = getSearchHistory()
  const next: SearchHistoryItem[] = [
    { query: trimmed, timestamp: Date.now() },
    ...current.filter((item) => item.query.toLowerCase() !== trimmed.toLowerCase()),
  ].slice(0, MAX_SEARCH_HISTORY_ITEMS)
  searchHistoryCache = next
  storageSetJSON(STORAGE_KEYS.SEARCH_HISTORY, next)
  searchHistoryEmitter.emit()
}

export function removeSearchHistory(query: string): void {
  const next = getSearchHistory().filter((item) => item.query !== query)
  searchHistoryCache = next
  storageSetJSON(STORAGE_KEYS.SEARCH_HISTORY, next)
  searchHistoryEmitter.emit()
}

export function clearSearchHistory(): void {
  searchHistoryCache = []
  storageSetJSON(STORAGE_KEYS.SEARCH_HISTORY, [])
  searchHistoryEmitter.emit()
}

export function useSearchHistory(): SearchHistoryItem[] {
  const [items, setItems] = useState<SearchHistoryItem[]>(() => getSearchHistory())
  useEffect(() => {
    setItems(getSearchHistory())
    return searchHistoryEmitter.subscribe(() => setItems(getSearchHistory()))
  }, [])
  return items
}

// ---------------------------------------------------------------------------
// 7. Tag Translation State & Pluggable Translator Adapter
// ---------------------------------------------------------------------------

const DEFAULT_TAG_META: TagTranslationMeta = {
  loaded: false,
  count: 0,
  updatedAt: null,
  digest: null,
  sha: null,
  language: "zh-Hans",
  sourceUrl: null,
  isUpdating: false,
  error: null,
}

let tagMetaCache: TagTranslationMeta | null = null

export interface TagTranslatorAdapter {
  translate: (namespace: string, key: string) => TagTranslationEntry | null
  suggest: (keyword: string, limit?: number) => TagSuggestion[]
}

let registeredTagTranslator: TagTranslatorAdapter | null = null

export function registerTagTranslator(adapter: TagTranslatorAdapter): void {
  registeredTagTranslator = adapter
  tagMetaEmitter.emit()
}

export function getTagTranslationMeta(): TagTranslationMeta {
  if (!tagMetaCache) {
    const raw = storageGetJSON<Partial<TagTranslationMeta>>(STORAGE_KEYS.TAG_META, {})
    tagMetaCache = {
      ...DEFAULT_TAG_META,
      ...raw,
      isUpdating: false,
    }
  }
  return tagMetaCache
}

export function setTagTranslationMeta(
  patch: Partial<TagTranslationMeta>
): TagTranslationMeta {
  const next: TagTranslationMeta = {
    ...getTagTranslationMeta(),
    ...patch,
  }
  tagMetaCache = next
  storageSetJSON(STORAGE_KEYS.TAG_META, {
    ...next,
    isUpdating: false,
  })
  tagMetaEmitter.emit()
  return next
}

export function useTagTranslationMeta(): TagTranslationMeta {
  const [meta, setMeta] = useState<TagTranslationMeta>(() =>
    getTagTranslationMeta()
  )
  useEffect(() => {
    setMeta(getTagTranslationMeta())
    return tagMetaEmitter.subscribe(() => setMeta(getTagTranslationMeta()))
  }, [])
  return meta
}

export function translateTag(
  namespace: string,
  key: string
): TagTranslationEntry | null {
  if (!getSettings().translateTags) return null
  if (!registeredTagTranslator) return null
  try {
    return registeredTagTranslator.translate(namespace, key)
  } catch {
    return null
  }
}

export function suggestTags(keyword: string, limit = 12): TagSuggestion[] {
  if (!getSettings().showTagSuggestions) return []
  if (!registeredTagTranslator) return []
  try {
    return registeredTagTranslator.suggest(keyword, limit)
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// 8. Offline Downloads Slice
// ---------------------------------------------------------------------------

type DownloadsMap = Record<string, DownloadTask>
let downloadsCache: DownloadsMap | null = null

function loadDownloadsMap(): DownloadsMap {
  if (!downloadsCache) {
    const raw = storageGetJSON<DownloadsMap>(STORAGE_KEYS.DOWNLOADS, {})
    downloadsCache = raw && typeof raw === "object" ? raw : {}
  }
  return downloadsCache
}

export function getDownloadTasks(): DownloadTask[] {
  return Object.values(loadDownloadsMap()).sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getDownloadTask(gid: string): DownloadTask | null {
  return loadDownloadsMap()[gid] ?? null
}

export function upsertDownloadTask(task: DownloadTask): DownloadTask {
  const map = loadDownloadsMap()
  const updated: DownloadTask = {
    ...task,
    updatedAt: Date.now(),
  }
  downloadsCache = { ...map, [task.gid]: updated }
  storageSetJSON(STORAGE_KEYS.DOWNLOADS, downloadsCache)
  downloadsEmitter.emit()
  return updated
}

export function removeDownloadTask(gid: string): void {
  const map = { ...loadDownloadsMap() }
  delete map[gid]
  downloadsCache = map
  storageSetJSON(STORAGE_KEYS.DOWNLOADS, downloadsCache)
  downloadsEmitter.emit()
}

export function getOfflinePageFilePath(
  gid: string,
  pageIndex: number
): string | null {
  const task = getDownloadTask(gid)
  const filePath = task?.pageFiles?.[pageIndex]
  if (!filePath) return null
  try {
    return FileManager.existsSync(filePath) ? filePath : null
  } catch {
    return null
  }
}

export function useDownloadTasks(): DownloadTask[] {
  const [tasks, setTasks] = useState<DownloadTask[]>(() => getDownloadTasks())
  useEffect(() => {
    setTasks(getDownloadTasks())
    return downloadsEmitter.subscribe(() => setTasks(getDownloadTasks()))
  }, [])
  return tasks
}

export function useDownloadTask(gid: string): DownloadTask | null {
  const [task, setTask] = useState<DownloadTask | null>(() => getDownloadTask(gid))
  useEffect(() => {
    setTask(getDownloadTask(gid))
    return downloadsEmitter.subscribe(() => setTask(getDownloadTask(gid)))
  }, [gid])
  return task
}

// ---------------------------------------------------------------------------
// 9. Startup / Deep-Link Route Slice
// ---------------------------------------------------------------------------

let pendingRoute: StartupRoute | null = null

export function setPendingRoute(route: StartupRoute | null): void {
  pendingRoute = route
  routeEmitter.emit()
}

export function getPendingRoute(): StartupRoute | null {
  return pendingRoute
}

export function consumePendingRoute(): StartupRoute | null {
  const current = pendingRoute
  pendingRoute = null
  return current
}

export function usePendingRoute(): StartupRoute | null {
  const [route, setRoute] = useState<StartupRoute | null>(() => pendingRoute)
  useEffect(() => {
    setRoute(pendingRoute)
    return routeEmitter.subscribe(() => setRoute(pendingRoute))
  }, [])
  return route
}
