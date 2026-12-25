/**
 * Eh-Scripting core domain types & cross-module contracts.
 * Frozen architectural source of truth shared by api-engine, ui-browse, and ui-reader.
 */

// ---------------------------------------------------------------------------
// Host, Auth & Cookies
// ---------------------------------------------------------------------------

export type GalleryHost = "ehentai" | "exhentai"

export interface EhCookies {
  ipb_member_id: string
  ipb_pass_hash: string
  igneous: string
  sk?: string
  hath_perks?: string
  nw?: string
}

export interface CookieVerificationResult {
  valid: boolean
  host: GalleryHost
  displayName?: string
  memberId?: string
  exHentaiAccessible?: boolean
  message?: string
}

export interface UserProfile {
  displayName?: string
  avatarUrl?: string
  credits?: string
  galleryPoints?: string
  /** Custom favorite folder names indexed 0..9 */
  favoriteNames: Record<number, string>
  lastUpdatedAt?: number
}

export interface AuthState {
  cookies: EhCookies
  isSignedIn: boolean
  exHentaiAccessible: boolean
  user: UserProfile
}

// ---------------------------------------------------------------------------
// Categories, Languages & Tag Namespaces
// ---------------------------------------------------------------------------

export type GalleryCategory =
  | "Doujinshi"
  | "Manga"
  | "Artist CG"
  | "Game CG"
  | "Western"
  | "Non-H"
  | "Image Set"
  | "Cosplay"
  | "Asian Porn"
  | "Misc"
  | "Private"

export const ALL_GALLERY_CATEGORIES: readonly GalleryCategory[] = [
  "Doujinshi",
  "Manga",
  "Artist CG",
  "Game CG",
  "Western",
  "Non-H",
  "Image Set",
  "Cosplay",
  "Asian Porn",
  "Misc",
  "Private",
] as const

export const FILTERABLE_CATEGORIES: readonly GalleryCategory[] = [
  "Doujinshi",
  "Manga",
  "Artist CG",
  "Game CG",
  "Western",
  "Non-H",
  "Image Set",
  "Cosplay",
  "Asian Porn",
  "Misc",
] as const

/** Exact E-Hentai `f_cats` bitmask values matching EhPanda Category.filterValue */
export const CATEGORY_FILTER_BITS: Record<GalleryCategory, number> = {
  Misc: 1,
  Doujinshi: 2,
  Manga: 4,
  "Artist CG": 8,
  "Game CG": 16,
  "Image Set": 32,
  Cosplay: 64,
  "Asian Porn": 128,
  "Non-H": 256,
  Western: 512,
  Private: 0,
}

export type TagNamespace =
  | "reclass"
  | "language"
  | "parody"
  | "character"
  | "group"
  | "artist"
  | "male"
  | "female"
  | "mixed"
  | "cosplayer"
  | "other"
  | "location"
  | "temp"

export const TAG_NAMESPACE_ORDER: readonly TagNamespace[] = [
  "reclass",
  "language",
  "parody",
  "character",
  "group",
  "artist",
  "cosplayer",
  "male",
  "female",
  "mixed",
  "other",
  "location",
  "temp",
] as const

export const TAG_NAMESPACE_ABBREVIATIONS: Partial<Record<TagNamespace, string>> = {
  reclass: "r",
  language: "l",
  parody: "p",
  character: "c",
  group: "g",
  artist: "a",
  male: "m",
  female: "f",
  mixed: "x",
  cosplayer: "cos",
  other: "o",
}

export type TagVoteStrength = "weak" | "active" | "strong"

export interface GalleryTagItem {
  namespace: TagNamespace | string
  name: string
  isVotedUp?: boolean
  isVotedDown?: boolean
  voteStrength?: TagVoteStrength
  /** Optional custom tag highlight hex color parsed from list/MyTags */
  backgroundColor?: string
}

export interface GalleryTagGroup {
  namespace: TagNamespace | string
  tags: GalleryTagItem[]
}

export interface TagTranslationEntry {
  namespace: string
  key: string
  name: string
  intro?: string
  links?: string
}

export interface TagTranslationMeta {
  loaded: boolean
  count: number
  updatedAt: number | null
  digest?: string | null
  sha?: string | null
  language?: string
  sourceUrl?: string | null
  isUpdating: boolean
  error?: string | null
}

export interface TagSuggestion {
  namespace: string
  key: string
  translatedName?: string
  /** Ready-to-search E-Hentai query syntax, e.g. `f:"sole female$"` */
  query: string
}

// ---------------------------------------------------------------------------
// Gallery List, Pagination, Feeds & Favorites
// ---------------------------------------------------------------------------

export interface Gallery {
  gid: string
  token: string
  title: string
  jpnTitle?: string
  category: GalleryCategory
  uploader?: string
  /** 0.0 - 5.0 in 0.5 increments */
  rating: number
  hasRated?: boolean
  pageCount: number
  /** Site formatted date string e.g. "2026-04-10 12:30" */
  postedDate: string
  postedTimestamp?: number
  coverUrl?: string
  /** width / height; defaults to ~0.707 if unknown */
  coverAspectRatio?: number
  galleryUrl: string
  language?: string
  tags: GalleryTagItem[]
  isExpunged?: boolean
  favoriteIndex?: number | null
  favoriteName?: string | null
}

export interface PageCursor {
  next?: string | null
  prev?: string | null
  currentPage?: number
  totalPages?: number
  hasMore: boolean
}

export interface GalleryListResult {
  galleries: Gallery[]
  cursor: PageCursor
  totalCount?: number
  /** Per-folder favorite counts (0..9) when parsing favorites.php */
  favoriteCounts?: Record<number, number>
  /** Per-folder custom names (0..9) when parsing favorites.php */
  favoriteNames?: Record<number, string>
}

export type HomeFeedType = "frontpage" | "popular" | "watched" | "toplists"

export type ToplistsRange = "yesterday" | "pastMonth" | "pastYear" | "allTime"

export const TOPLISTS_TL_PARAM: Record<ToplistsRange, number> = {
  yesterday: 15,
  pastMonth: 13,
  pastYear: 12,
  allTime: 11,
}

export type FavoritesSortOrder = "favoritedTime" | "publishedTime"

/** -1 represents "All Favorites"; 0..9 map to E-Hentai favorite folders */
export type FavoriteFolderIndex = -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

// ---------------------------------------------------------------------------
// Search & Advanced Filters
// ---------------------------------------------------------------------------

export interface SearchFilter {
  /** Map of categories to EXCLUDE from results (true = excluded, matching f_cats) */
  excludedCategories: Partial<Record<GalleryCategory, boolean>>
  advanced: boolean
  onlyWithTorrents: boolean
  showExpunged: boolean
  minRatingEnabled: boolean
  /** 2..5 */
  minRating: number
  pageRangeEnabled: boolean
  minPages: string
  maxPages: string
  disableDefaultLanguageFilter: boolean
  disableDefaultUploaderFilter: boolean
  disableDefaultTagsFilter: boolean
}

export type FilterScope = "search" | "global" | "watched"

export interface SearchHistoryItem {
  query: string
  timestamp: number
}

// ---------------------------------------------------------------------------
// Gallery Detail, Previews, Comments & Reader
// ---------------------------------------------------------------------------

export interface GalleryVisibility {
  visible: boolean
  reason?: string
}

export interface GalleryPreviewItem {
  /** 1-based page number */
  pageIndex: number
  /** Single-page viewer URL (`/s/<token>/<gid>-<page>`) */
  pageUrl: string
  /** Thumbnail image URL (individual or sprite sheet) */
  thumbUrl: string
  /** Optional sprite sheet crop coordinates (E-Hentai normal thumbnail strip) */
  isSpriteSheet?: boolean
  spriteOffsetX?: number
  spriteOffsetY?: number
  spriteWidth?: number
  spriteHeight?: number
}

export interface CommentSegment {
  type: "text" | "link" | "image"
  text?: string
  url?: string
}

export interface GalleryComment {
  id: string
  author: string
  authorMemberId?: string
  postedAt: string
  score?: string
  isUploader: boolean
  isEditable: boolean
  isVotable: boolean
  votedUp: boolean
  votedDown: boolean
  text: string
  links?: string[]
  imageUrls?: string[]
  segments?: CommentSegment[]
}

export interface GalleryDetail {
  gid: string
  token: string
  title: string
  jpnTitle?: string
  category: GalleryCategory
  uploader: string
  rating: number
  userRating?: number
  ratingCount: number
  pageCount: number
  postedDate: string
  coverUrl?: string
  galleryUrl: string
  language?: string
  isExpunged?: boolean
  isFavorited: boolean
  favoriteIndex?: number | null
  favoriteName?: string | null
  favoritedCount: number
  fileSizeText: string
  sizeCount?: number
  sizeType?: string
  torrentCount: number
  archiveUrl?: string | null
  parentUrl?: string | null
  visibility: GalleryVisibility
  tagGroups: GalleryTagGroup[]
  previews: GalleryPreviewItem[]
  /** 1-based page index -> preview thumbnail URL convenience map */
  previewUrls?: Record<number, string>
  /** 1-based page index -> single-page viewer `/s/...` URL convenience map */
  thumbnailPageUrls?: Record<number, string>
  previewPerPage?: number
  previewPageCount: number
  loadedPreviewPages: number[]
  comments: GalleryComment[]
  apiUid?: string
  apiKey?: string
  mpvUrl?: string | null
}

export interface MPVImageList {
  gid: string
  mpvKey: string
  /** 1-based pageIndex -> image key */
  pageKeys: Record<number, string>
  pageNames?: Record<number, string>
}

export interface ReaderPageInfo {
  /** 1-based page index */
  pageIndex: number
  imageUrl: string
  originalImageUrl?: string | null
  /** E-Hentai `nl` reload token for broken-node fallback */
  reloadKey?: string | null
  width?: number
  height?: number
  pageUrl?: string
  /** Resolved local file path when offline-downloaded or cached */
  localFilePath?: string | null
}

// ---------------------------------------------------------------------------
// Reading Preferences, History & Offline Downloads
// ---------------------------------------------------------------------------

export type ReadingMode = "vertical" | "ltr" | "rtl" | "dualLtr" | "dualRtl"

export interface ReadingProgressEntry {
  gid: string
  token: string
  /** 1-based page index */
  currentPage: number
  totalPages: number
  updatedAt: number
}

export interface HistoryEntry {
  gid: string
  token: string
  title: string
  jpnTitle?: string
  category: GalleryCategory
  coverUrl?: string
  uploader?: string
  rating: number
  pageCount: number
  postedDate: string
  galleryUrl: string
  language?: string
  /** 1-based last read page (0 if only detail was viewed) */
  lastReadPage: number
  lastOpenAt: number
}

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "completed"
  | "failed"

export interface DownloadTask {
  gid: string
  token: string
  gallery: Gallery
  status: DownloadStatus
  completedPages: number
  totalPages: number
  failedPages: number[]
  localDir: string
  /** 1-based pageIndex -> local file path */
  pageFiles: Record<number, string>
  createdAt: number
  updatedAt: number
  error?: string | null
}

// ---------------------------------------------------------------------------
// App Settings, Navigation & Shared View Props
// ---------------------------------------------------------------------------

export type ColorSchemePreference = "system" | "light" | "dark"
export type GalleryListDisplayMode = "card" | "grid"
export type TopBarEffect = "system" | "clear" | "soft" | "tinted"
export type AppTab = "home" | "search" | "favorites" | "history" | "settings"

export interface AppSettings {
  host: GalleryHost
  colorScheme: ColorSchemePreference
  glassCustomTintEnabled: boolean
  glassTintColor: string
  glassTintStrength: number
  glassInteractive: boolean
  topBarEffect: TopBarEffect
  displayMode: GalleryListDisplayMode
  displayJapaneseTitle: boolean
  showTagsInList: boolean
  maxTagsInList: number
  translateTags: boolean
  showTagSuggestions: boolean
  readingMode: ReadingMode
  dualPageExceptCover: boolean
  prefetchPageCount: number
  readerContentSpacing: number
  readerAutoHideHud: boolean
  showPageIndicatorInReader: boolean
  hapticsEnabled: boolean
  cacheLimitMB: number
  recordHistory: boolean
  downloadConcurrency: number
  favoritesSortOrder: FavoritesSortOrder
}

export interface StartupRoute {
  tab?: AppTab
  route?: "detail" | "reader"
  gid?: string
  token?: string
  page?: number
  query?: string
}

export interface AppRootProps {
  initialRoute?: StartupRoute | null
}

export interface GalleryDetailViewProps {
  gallery: Gallery
  onTagTap?: (tagQuery: string) => void
  onUploaderTap?: (uploader: string) => void
  onOpenGallery?: (gallery: Gallery) => void
  onOpenReader?: (gallery: Gallery, initialPage?: number) => void
}

export interface GalleryReaderViewProps {
  gallery: Gallery
  /** 1-based page index; omits to resume from store progress (default 1) */
  initialPage?: number
  onDismiss?: () => void
}

export function groupTagsByNamespace(tags: GalleryTagItem[]): GalleryTagGroup[] {
  const map = new Map<string, GalleryTagItem[]>()
  for (const tag of tags) {
    const ns = (tag.namespace || "other").toLowerCase()
    const list = map.get(ns)
    if (list) {
      list.push(tag)
    } else {
      map.set(ns, [tag])
    }
  }
  const orderIndex = (ns: string): number => {
    const idx = TAG_NAMESPACE_ORDER.indexOf(ns as TagNamespace)
    return idx === -1 ? 999 : idx
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => orderIndex(a) - orderIndex(b))
    .map(([namespace, items]) => ({ namespace, tags: items }))
}

export function flattenTagGroups(groups: GalleryTagGroup[]): GalleryTagItem[] {
  const result: GalleryTagItem[] = []
  for (const g of groups) {
    for (const tag of g.tags) {
      result.push(tag)
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Pure Helpers on Domain Types
// ---------------------------------------------------------------------------

export function getDisplayTitle(
  gallery: Pick<Gallery, "title" | "jpnTitle">,
  preferJapanese: boolean
): string {
  if (preferJapanese && gallery.jpnTitle && gallery.jpnTitle.trim().length > 0) {
    return gallery.jpnTitle.trim()
  }
  return gallery.title
}

export function buildTagSearchQuery(namespace: string, tagName: string): string {
  const nsLower = namespace.trim().toLowerCase() as TagNamespace
  const trimmed = tagName.trim()
  const quoted = trimmed.includes(" ") ? `"${trimmed}$"` : `${trimmed}$`
  if (!nsLower || nsLower === "temp") {
    return quoted
  }
  const abbr = TAG_NAMESPACE_ABBREVIATIONS[nsLower] ?? nsLower
  return `${abbr}:${quoted}`
}

export function computeFilterCatsBitmask(filter: SearchFilter): number {
  let mask = 0
  for (const cat of FILTERABLE_CATEGORIES) {
    if (filter.excludedCategories[cat]) {
      mask |= CATEGORY_FILTER_BITS[cat]
    }
  }
  return mask
}

export function isFilterActive(filter: SearchFilter): boolean {
  if (computeFilterCatsBitmask(filter) !== 0) return true
  if (!filter.advanced) return false
  return Boolean(
    filter.onlyWithTorrents ||
      filter.showExpunged ||
      filter.minRatingEnabled ||
      (filter.pageRangeEnabled &&
        (filter.minPages.trim().length > 0 || filter.maxPages.trim().length > 0)) ||
      filter.disableDefaultLanguageFilter ||
      filter.disableDefaultUploaderFilter ||
      filter.disableDefaultTagsFilter
  )
}
