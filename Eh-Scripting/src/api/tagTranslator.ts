import { fetch } from "scripting"
import {
  DEFAULT_USER_AGENT,
  TAG_TRANSLATION_DB_URLS,
  TAG_TRANSLATION_RELEASE_API,
} from "../config"
import { getTagTranslationDbFilePath } from "../platform/cache"
import { hasFileSystemAccess } from "../platform/capabilities"
import { readTextFileSafe, writeTextFileAtomically } from "../platform/storage"
import {
  getSettings,
  getTagTranslationMeta,
  registerTagTranslator,
  setTagTranslationMeta,
} from "../store/appStore"
import {
  buildTagSearchQuery,
  type GalleryHost,
  type TagSuggestion,
  type TagTranslationEntry,
  type TagTranslationMeta,
} from "../types"
import { ehPostApi } from "./client"
import { EhApiError, isAbortError } from "./errors"

export const NAMESPACE_ZH_LABELS: Record<string, string> = {
  reclass: "重新分类",
  language: "语言",
  parody: "原作",
  character: "角色",
  group: "社团",
  artist: "画师",
  cosplayer: "Coser",
  male: "男性",
  female: "女性",
  mixed: "混合",
  other: "其他",
  location: "地点",
  temp: "临时",
  misc: "杂项",
}

/**
 * Compact built-in fallback dictionary so common E-Hentai tags display Chinese translations
 * immediately on first launch before the full EhTagTranslation database is downloaded.
 */
const BUILTIN_TAGS: ReadonlyArray<[string, string, string]> = [
  ["language", "chinese", "中文"],
  ["language", "translated", "翻译"],
  ["language", "english", "英语"],
  ["language", "japanese", "日语"],
  ["language", "korean", "韩语"],
  ["language", "speechless", "无字"],
  ["language", "text cleaned", "嵌字清理"],
  ["language", "rewrite", "改写"],
  ["other", "full color", "全彩"],
  ["other", "uncensored", "无修正"],
  ["other", "mosaic censorship", "马赛克修正"],
  ["other", "multi-work series", "系列作品"],
  ["other", "anthology", "合集"],
  ["other", "webtoon", "条漫"],
  ["other", "ai generated", "AI生成"],
  ["other", "rough translation", "机翻/粗翻"],
  ["other", "watermarked", "水印"],
  ["other", "sample", "试阅"],
  ["other", "tankoubon", "单行本"],
  ["other", "artbook", "画集"],
  ["other", "variant set", "差分集"],
  ["female", "sole female", "单女主"],
  ["male", "sole male", "单男主"],
  ["female", "schoolgirl uniform", "女学生制服"],
  ["female", "stockings", "长筒袜"],
  ["female", "pantyhose", "连裤袜"],
  ["female", "glasses", "眼镜"],
  ["female", "swimsuit", "泳装"],
  ["female", "maid", "女仆"],
  ["female", "kemonomimi", "兽耳"],
  ["female", "catgirl", "猫娘"],
  ["female", "fox girl", "狐娘"],
  ["female", "bunny girl", "兔女郎"],
  ["female", "elf", "精灵"],
  ["female", "kimono", "和服"],
  ["female", "twintails", "双马尾"],
  ["female", "ponytail", "马尾"],
  ["female", "nakadashi", "中出"],
  ["female", "big breasts", "巨乳"],
  ["female", "small breasts", "贫乳"],
  ["female", "yuri", "百合"],
  ["female", "ffm threesome", "双女一男"],
  ["mixed", "story arc", "剧情连载"],
  ["mixed", "wholesome", "纯爱治愈"],
  ["mixed", "group", "多人"],
  ["mixed", "incest", "乱伦"],
  ["parody", "original", "原创"],
  ["parody", "genshin impact", "原神"],
  ["parody", "blue archive", "碧蓝档案"],
  ["parody", "azur lane", "碧蓝航线"],
  ["parody", "touhou project", "东方Project"],
  ["parody", "fate grand order", "Fate/Grand Order"],
  ["parody", "arknights", "明日方舟"],
  ["parody", "honkai star rail", "崩坏：星穹铁道"],
  ["parody", "kantai collection", "舰队Collection"],
  ["parody", "hololive", "Hololive"],
  ["parody", "pokemon", "宝可梦"],
  ["parody", "zenless zone zero", "绝区零"],
]

interface RawEhTagDbItem {
  name?: string
  intro?: string
  links?: string
}

interface RawEhTagDbNamespace {
  namespace: string
  data: Record<string, RawEhTagDbItem>
}

interface RawEhTagDb {
  head?: { sha?: string }
  data?: RawEhTagDbNamespace[]
}

const translationMap = new Map<string, TagTranslationEntry>()
let searchIndex: TagTranslationEntry[] = []
let initialized = false
let dbLoadedFromDisk = false

function makeKey(namespace: string, key: string): string {
  return `${namespace.trim().toLowerCase()}:${key.trim().toLowerCase()}`
}

function seedBuiltins(): void {
  if (translationMap.size > 0) return
  for (const [namespace, key, name] of BUILTIN_TAGS) {
    const entry: TagTranslationEntry = { namespace, key, name }
    translationMap.set(makeKey(namespace, key), entry)
  }
  searchIndex = Array.from(translationMap.values())
}

function loadRawDbObject(raw: RawEhTagDb): { count: number; sha: string | null } {
  if (!raw || !Array.isArray(raw.data)) {
    throw new EhApiError("parseFailed", "标签翻译数据库格式无效。")
  }

  const nextMap = new Map<string, TagTranslationEntry>()
  const nextList: TagTranslationEntry[] = []

  // Keep builtins as base so nothing disappears if a namespace is omitted
  for (const [namespace, key, name] of BUILTIN_TAGS) {
    const entry: TagTranslationEntry = { namespace, key, name }
    nextMap.set(makeKey(namespace, key), entry)
  }

  for (const nsBlock of raw.data) {
    const ns = (nsBlock?.namespace ?? "").trim().toLowerCase()
    if (!ns || ns === "rows" || !nsBlock.data || typeof nsBlock.data !== "object") continue
    for (const [rawKey, item] of Object.entries(nsBlock.data)) {
      const name = typeof item?.name === "string" ? item.name.trim() : ""
      if (!name) continue
      const key = rawKey.trim().toLowerCase()
      const entry: TagTranslationEntry = {
        namespace: ns,
        key,
        name,
        intro: typeof item.intro === "string" && item.intro ? item.intro : undefined,
        links: typeof item.links === "string" && item.links ? item.links : undefined,
      }
      nextMap.set(makeKey(ns, key), entry)
    }
  }

  translationMap.clear()
  for (const [k, v] of nextMap.entries()) {
    translationMap.set(k, v)
    nextList.push(v)
  }
  searchIndex = nextList
  dbLoadedFromDisk = true

  return {
    count: nextList.length,
    sha: typeof raw.head?.sha === "string" ? raw.head.sha : null,
  }
}

export function translateNamespace(namespace: string): string {
  const lower = namespace.trim().toLowerCase()
  return NAMESPACE_ZH_LABELS[lower] ?? namespace
}

export function translateTagEntry(
  namespace: string,
  key: string
): TagTranslationEntry | null {
  if (!initialized) initTagTranslator()
  const exact = translationMap.get(makeKey(namespace, key))
  if (exact) return exact
  // Fallback lookup across common namespaces if `namespace` is empty or `misc`
  if (!namespace || namespace === "misc") {
    for (const ns of ["other", "female", "male", "mixed", "language", "parody"]) {
      const hit = translationMap.get(makeKey(ns, key))
      if (hit) return hit
    }
  }
  return null
}

export function suggestTagsLocal(keyword: string, limit = 15): TagSuggestion[] {
  if (!initialized) initTagTranslator()
  const raw = keyword.trim().toLowerCase()
  if (!raw) return []

  // Support optional `namespace:term` prefix (e.g. `f:cat` or `female:cat`)
  let nsFilter: string | null = null
  let term = raw
  const colonIdx = raw.indexOf(":")
  if (colonIdx > 0) {
    const prefix = raw.slice(0, colonIdx).trim()
    const rest = raw.slice(colonIdx + 1).replace(/^"/, "").trim()
    const abbrMap: Record<string, string> = {
      r: "reclass",
      l: "language",
      p: "parody",
      c: "character",
      g: "group",
      a: "artist",
      m: "male",
      f: "female",
      x: "mixed",
      cos: "cosplayer",
      o: "other",
    }
    nsFilter = abbrMap[prefix] ?? prefix
    term = rest
  }

  if (!term) return []

  const exactMatches: TagSuggestion[] = []
  const prefixMatches: TagSuggestion[] = []
  const containsMatches: TagSuggestion[] = []
  const maxPool = Math.max(limit * 2, 24)

  for (let i = 0; i < searchIndex.length; i++) {
    const entry = searchIndex[i]
    if (nsFilter && entry.namespace !== nsFilter) continue
    const keyLower = entry.key
    const nameLower = entry.name.toLowerCase()

    const isExact = keyLower === term || nameLower === term
    const isPrefix = !isExact && (keyLower.startsWith(term) || nameLower.startsWith(term))
    const isContains = !isExact && !isPrefix && (keyLower.includes(term) || nameLower.includes(term))

    if (!isExact && !isPrefix && !isContains) continue

    const suggestion: TagSuggestion = {
      namespace: entry.namespace,
      key: entry.key,
      translatedName: entry.name,
      query: buildTagSearchQuery(entry.namespace, entry.key),
    }

    if (isExact) {
      exactMatches.push(suggestion)
    } else if (isPrefix) {
      prefixMatches.push(suggestion)
    } else {
      containsMatches.push(suggestion)
    }

    if (exactMatches.length + prefixMatches.length >= maxPool) break
  }

  return [...exactMatches, ...prefixMatches, ...containsMatches].slice(0, limit)
}

/**
 * Fetches live tag suggestions from E-Hentai `api.php` `method: "tagsuggest"`,
 * enriched with Chinese translations when available.
 */
export async function fetchSiteTagSuggestions(
  text: string,
  host: GalleryHost = getSettings().host,
  signal?: AbortSignal
): Promise<TagSuggestion[]> {
  const trimmed = text.trim()
  if (trimmed.length < 2) return []

  const { json } = await ehPostApi<{
    tags?: Record<string, { ns?: string; tn?: string; mns?: string; mtn?: string; mid?: number | null }> | unknown[]
    error?: string
  }>(host, { method: "tagsuggest", text: trimmed }, { signal, retries: 0 })

  if (!json.tags || Array.isArray(json.tags)) return []

  const results: TagSuggestion[] = []
  for (const [, entry] of Object.entries(json.tags)) {
    const ns = (entry.mid != null && entry.mns ? entry.mns : entry.ns)?.trim()
    const key = (entry.mid != null && entry.mtn ? entry.mtn : entry.tn)?.trim()
    if (!ns || !key) continue
    const tr = translateTagEntry(ns, key)
    results.push({
      namespace: ns,
      key,
      translatedName: tr?.name,
      query: buildTagSearchQuery(ns, key),
    })
  }
  return results
}

/**
 * Initializes the tag translator from disk cache (if present) and registers it into `src/store`.
 * Safe to call multiple times; idempotent.
 */
export function initTagTranslator(): TagTranslationMeta {
  if (initialized) return getTagTranslationMeta()
  initialized = true
  seedBuiltins()

  registerTagTranslator({
    translate: translateTagEntry,
    suggest: suggestTagsLocal,
  })

  if (hasFileSystemAccess()) {
    try {
      const dbPath = getTagTranslationDbFilePath()
      const rawText = dbPath ? readTextFileSafe(dbPath) : null
      if (rawText) {
        const parsed = JSON.parse(rawText) as RawEhTagDb
        const { count, sha } = loadRawDbObject(parsed)
        return setTagTranslationMeta({
          loaded: true,
          count,
          sha: sha ?? getTagTranslationMeta().sha,
          isUpdating: false,
          error: null,
        })
      }
    } catch {
      // Corrupted local cache; builtins remain active until user updates
    }
  }

  return getTagTranslationMeta()
}

interface GitHubReleaseAsset {
  name?: string
  digest?: string
  browser_download_url?: string
}

interface GitHubReleaseResponse {
  tag_name?: string
  assets?: GitHubReleaseAsset[]
}

/**
 * Downloads and caches the latest EhTagTranslation Chinese database (`db.text.json`),
 * checking GitHub release metadata first with jsDelivr CDN fallback.
 */
export async function updateTagTranslationDatabase(options: {
  force?: boolean
  signal?: AbortSignal
} = {}): Promise<TagTranslationMeta> {
  if (!initialized) initTagTranslator()

  const prevMeta = getTagTranslationMeta()
  setTagTranslationMeta({ isUpdating: true, error: null })

  const candidateUrls: string[] = []
  let remoteDigest: string | null = null

  // 1. Check latest GitHub release metadata for digest & direct download URL
  try {
    const releaseRes = await fetch(TAG_TRANSLATION_RELEASE_API, {
      method: "GET",
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        Accept: "application/vnd.github+json",
      },
      timeout: 15,
      signal: options.signal as any,
    })
    if (releaseRes.ok) {
      const release = (await releaseRes.json()) as GitHubReleaseResponse
      const asset = release.assets?.find((a) => a.name === "db.text.json")
      if (asset?.digest) remoteDigest = asset.digest
      if (
        !options.force &&
        dbLoadedFromDisk &&
        remoteDigest &&
        prevMeta.digest === remoteDigest
      ) {
        return setTagTranslationMeta({
          isUpdating: false,
          updatedAt: Date.now(),
          error: null,
        })
      }
      if (asset?.browser_download_url) {
        candidateUrls.push(asset.browser_download_url)
      }
    }
  } catch (err) {
    if (isAbortError(err)) {
      setTagTranslationMeta({ isUpdating: false })
      throw new EhApiError("cancelled", "标签库更新已取消")
    }
  }

  for (const fallbackUrl of TAG_TRANSLATION_DB_URLS) {
    if (!candidateUrls.includes(fallbackUrl)) {
      candidateUrls.push(fallbackUrl)
    }
  }

  let lastError = "无法下载中文标签翻译数据库"
  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": DEFAULT_USER_AGENT,
          Accept: "application/json,*/*",
        },
        timeout: 45,
        signal: options.signal as any,
      })
      if (!res.ok) {
        lastError = `下载失败（HTTP ${res.status}）`
        continue
      }
      const text = await res.text()
      const parsed = JSON.parse(text) as RawEhTagDb
      const { count, sha } = loadRawDbObject(parsed)

      // Persist raw DB atomically to cache directory
      try {
        writeTextFileAtomically(getTagTranslationDbFilePath(), text)
      } catch {}

      return setTagTranslationMeta({
        loaded: true,
        count,
        updatedAt: Date.now(),
        digest: remoteDigest ?? sha,
        sha: sha ?? remoteDigest,
        language: "zh-Hans",
        sourceUrl: url,
        isUpdating: false,
        error: null,
      })
    } catch (err) {
      if (isAbortError(err)) {
        setTagTranslationMeta({ isUpdating: false })
        throw new EhApiError("cancelled", "标签库更新已取消")
      }
      lastError = err instanceof Error ? err.message : "下载解析失败"
    }
  }

  setTagTranslationMeta({ isUpdating: false, error: lastError })
  throw new EhApiError("network", `标签翻译库更新失败：${lastError}`)
}
