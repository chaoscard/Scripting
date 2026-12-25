import { Script } from "scripting"
import type { GalleryHost, SearchFilter, AppSettings } from "./types"

export const APP_NAME = "Eh-Scripting"
export const APP_VERSION = Script.metadata?.version ?? "1.0.0"

// ---------------------------------------------------------------------------
// E-Hentai / ExHentai Endpoints
// ---------------------------------------------------------------------------

export const EHENTAI_BASE_URL = "https://e-hentai.org"
export const EXHENTAI_BASE_URL = "https://exhentai.org"
export const EH_FORUMS_LOGIN_URL = "https://forums.e-hentai.org/index.php?act=Login"
export const EH_FORUMS_BASE_URL = "https://forums.e-hentai.org"

export function getHostBaseUrl(host: GalleryHost): string {
  return host === "exhentai" ? EXHENTAI_BASE_URL : EHENTAI_BASE_URL
}

export function getHostDisplayName(host: GalleryHost): string {
  return host === "exhentai" ? "ExHentai" : "E-Hentai"
}

export function getApiUrl(host: GalleryHost): string {
  return `${getHostBaseUrl(host)}/api.php`
}

// ---------------------------------------------------------------------------
// Tag Translation (EhTagTranslation/Database)
// ---------------------------------------------------------------------------

export const TAG_TRANSLATION_RELEASE_API =
  "https://api.github.com/repos/EhTagTranslation/Database/releases/latest"

export const TAG_TRANSLATION_DB_URLS: readonly string[] = [
  "https://github.com/EhTagTranslation/Database/releases/latest/download/db.text.json",
  "https://cdn.jsdelivr.net/gh/EhTagTranslation/DatabaseReleases@master/db.text.json",
]

// ---------------------------------------------------------------------------
// Networking Defaults
// ---------------------------------------------------------------------------

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

export const REQUEST_TIMEOUT_MS = 20_000
export const IMAGE_REQUEST_TIMEOUT_MS = 25_000
export const MAX_HISTORY_ITEMS = 500
export const MAX_SEARCH_HISTORY_ITEMS = 50

// ---------------------------------------------------------------------------
// Default Domain Values
// ---------------------------------------------------------------------------

export const DEFAULT_FAVORITE_FOLDER_NAMES: Record<number, string> = {
  0: "收藏夹 0",
  1: "收藏夹 1",
  2: "收藏夹 2",
  3: "收藏夹 3",
  4: "收藏夹 4",
  5: "收藏夹 5",
  6: "收藏夹 6",
  7: "收藏夹 7",
  8: "收藏夹 8",
  9: "收藏夹 9",
}

export const DEFAULT_SEARCH_FILTER: SearchFilter = {
  excludedCategories: {},
  advanced: false,
  onlyWithTorrents: false,
  showExpunged: false,
  minRatingEnabled: false,
  minRating: 2,
  pageRangeEnabled: false,
  minPages: "",
  maxPages: "",
  disableDefaultLanguageFilter: false,
  disableDefaultUploaderFilter: false,
  disableDefaultTagsFilter: false,
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  host: "ehentai",
  colorScheme: "system",
  glassCustomTintEnabled: false,
  glassTintColor: "#00C875",
  glassTintStrength: 12,
  glassInteractive: true,
  topBarEffect: "soft",
  displayMode: "card",
  displayJapaneseTitle: true,
  showTagsInList: true,
  maxTagsInList: 6,
  translateTags: true,
  showTagSuggestions: true,
  readingMode: "vertical",
  dualPageExceptCover: true,
  prefetchPageCount: 6,
  readerContentSpacing: 4,
  readerAutoHideHud: true,
  showPageIndicatorInReader: true,
  hapticsEnabled: true,
  cacheLimitMB: 500,
  recordHistory: true,
  downloadConcurrency: 3,
  favoritesSortOrder: "favoritedTime",
}

// ---------------------------------------------------------------------------
// Storage Keys (Scripting `Storage` API)
// ---------------------------------------------------------------------------

export const STORAGE_KEYS = {
  SETTINGS: "eh_scripting_settings_v1",
  AUTH: "eh_scripting_auth_v1",
  FILTERS: "eh_scripting_filters_v1",
  HISTORY: "eh_scripting_history_v1",
  SEARCH_HISTORY: "eh_scripting_search_history_v1",
  READING_PROGRESS: "eh_scripting_reading_progress_v1",
  DOWNLOADS: "eh_scripting_downloads_v1",
  TAG_META: "eh_scripting_tag_meta_v1",
} as const
