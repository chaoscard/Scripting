import { ehFetchBinary } from "../api/client"
import {
  getImageCacheDirectory,
  registerImageResolver,
  type ImageLoadOptions,
  type ImageResolverAdapter,
} from "../platform/cache"
import { hasFileSystemAccess } from "../platform/capabilities"
import {
  readTextFileSafe,
  writeDataFileAtomically,
  writeTextFileAtomically,
} from "../platform/storage"
import { getSettings } from "../store/appStore"

interface CacheEntry {
  url: string
  file: string
  size: number
  lastAccess: number
}

type CacheMetaMap = Record<string, CacheEntry>

const META_FILENAME = "cache_meta.json"
const META_FLUSH_DELAY_MS = 2500
const MAX_FOREGROUND_CONCURRENCY = 6
const MAX_PREFETCH_CONCURRENCY = 4
const MAX_TOTAL_CONCURRENCY = 10
const TRIM_SLICE_ITEMS = 12
const MAX_MEMORY_UIIMAGE_ITEMS = 80
const DISK_PROBE_RETRY_INTERVAL_MS = 10_000

let cacheDirPath: string | null = null
let diskCheckedAt = 0
let diskAvailable = false
let metaCache: CacheMetaMap | null = null
let totalBytes = 0
let metaFlushTimer: number | null = null
let trimRunning = false
let trimQueue: Array<{ key: string; path: string }> = []
let cacheGeneration = 0
let engineInitialized = false

// In-memory LRU map of decoded UIImage instances (insertion order = recency; oldest first).
const memoryImageCache = new Map<string, UIImage>()
const inflightMemoryJobs = new Map<string, Promise<UIImage | null>>()

const changeListeners = new Set<() => void>()

function emitCacheChanged(): void {
  for (const fn of changeListeners) {
    try {
      fn()
    } catch {}
  }
}

export function onImageEngineCacheChanged(listener: () => void): () => void {
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

/**
 * Safely resolves the disk cache directory without throwing when Scripting's
 * `fileSystem` permission has not yet been granted by the user.
 */
function tryEnsureDir(forceRecheck = false): string | null {
  if (cacheDirPath && diskAvailable && !forceRecheck) {
    return cacheDirPath
  }
  const now = Date.now()
  if (!forceRecheck && diskCheckedAt > 0 && !diskAvailable && now - diskCheckedAt < DISK_PROBE_RETRY_INTERVAL_MS) {
    return null
  }
  diskCheckedAt = now
  if (!hasFileSystemAccess(forceRecheck)) {
    cacheDirPath = null
    diskAvailable = false
    return null
  }
  try {
    const dir = getImageCacheDirectory()
    if (dir && FileManager.existsSync(dir)) {
      cacheDirPath = dir
      diskAvailable = true
      return dir
    }
  } catch {
    // fileSystem permission denied or unavailable; stay in memory-only mode cleanly
  }
  cacheDirPath = null
  diskAvailable = false
  return null
}

export function isDiskImageCacheAvailable(forceRecheck = false): boolean {
  return tryEnsureDir(forceRecheck) !== null
}

function metaFilePath(): string | null {
  const dir = tryEnsureDir()
  return dir ? `${dir}/${META_FILENAME}` : null
}

function loadMeta(): CacheMetaMap {
  if (metaCache) return metaCache
  const path = metaFilePath()
  if (!path) {
    return {}
  }
  try {
    const raw = readTextFileSafe(path)
    if (!raw) {
      metaCache = {}
      totalBytes = 0
      return metaCache
    }
    const parsed = JSON.parse(raw) as CacheMetaMap
    metaCache = parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    metaCache = {}
  }
  totalBytes = 0
  for (const entry of Object.values(metaCache)) {
    totalBytes += entry?.size || 0
  }
  return metaCache
}

function flushMetaNow(): void {
  if (metaFlushTimer != null) {
    clearTimeout(metaFlushTimer)
    metaFlushTimer = null
  }
  if (!metaCache) return
  const path = metaFilePath()
  if (!path) return
  try {
    writeTextFileAtomically(path, JSON.stringify(metaCache))
  } catch {}
}

function scheduleMetaFlush(): void {
  if (!diskAvailable) return
  if (metaFlushTimer != null) return
  metaFlushTimer = setTimeout(() => {
    metaFlushTimer = null
    if (!trimRunning) {
      enforceImageCacheLimit()
      if (!trimRunning) flushMetaNow()
    }
  }, META_FLUSH_DELAY_MS)
}

export function imageCacheKey(url: string): string {
  try {
    const data = Data.fromRawString(url)
    if (data) {
      return Crypto.md5(data).toHexString()
    }
  } catch {}
  let hash = 2166136261
  for (let i = 0; i < url.length; i++) {
    hash ^= url.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

function inferExtension(url: string, contentType?: string | null): string {
  const ct = (contentType ?? "").toLowerCase()
  if (ct.includes("png")) return "png"
  if (ct.includes("webp")) return "webp"
  if (ct.includes("gif")) return "gif"
  if (ct.includes("avif")) return "avif"
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg"

  try {
    const pathname = new URL(url).pathname.toLowerCase()
    const m = pathname.match(/\.(jpe?g|png|webp|gif|avif)$/)
    if (m) return m[1] === "jpeg" ? "jpg" : m[1]
  } catch {}
  return "jpg"
}

function isUsableFile(filePath: string): boolean {
  try {
    if (!FileManager.existsSync(filePath)) return false
    const stat = FileManager.statSync(filePath)
    return stat.size > 0
  } catch {
    return false
  }
}

function putMemoryUIImage(url: string, image: UIImage): void {
  if (memoryImageCache.has(url)) {
    memoryImageCache.delete(url)
  }
  memoryImageCache.set(url, image)
  while (memoryImageCache.size > MAX_MEMORY_UIIMAGE_ITEMS) {
    const oldestKey = memoryImageCache.keys().next().value
    if (oldestKey === undefined) break
    memoryImageCache.delete(oldestKey)
  }
}

export function getCachedUIImage(url: string): UIImage | null {
  if (!url) return null
  const mem = memoryImageCache.get(url)
  if (mem) {
    // Refresh LRU recency
    memoryImageCache.delete(url)
    memoryImageCache.set(url, mem)
    return mem
  }
  const diskPath = getCachedImagePath(url)
  if (diskPath) {
    try {
      const img = UIImage.fromFile(diskPath)
      if (img) {
        putMemoryUIImage(url, img)
        return img
      }
    } catch {}
  }
  return null
}

export function getCachedImagePath(url: string): string | null {
  if (!url) return null
  const dir = tryEnsureDir()
  if (!dir) return null

  try {
    const key = imageCacheKey(url)
    const meta = loadMeta()
    const entry = meta[key]
    if (entry) {
      const full = `${dir}/${entry.file}`
      if (isUsableFile(full)) {
        entry.lastAccess = Date.now()
        scheduleMetaFlush()
        return full
      }
      totalBytes = Math.max(0, totalBytes - (entry.size || 0))
      delete meta[key]
      scheduleMetaFlush()
    }

    const ext = inferExtension(url)
    const guessedPath = `${dir}/${key}.${ext}`
    if (isUsableFile(guessedPath)) {
      try {
        const stat = FileManager.statSync(guessedPath)
        meta[key] = {
          url,
          file: `${key}.${ext}`,
          size: stat.size,
          lastAccess: Date.now(),
        }
        totalBytes += stat.size
        scheduleMetaFlush()
      } catch {}
      return guessedPath
    }
  } catch {
    // Never throw synchronously to UI
  }

  return null
}

/**
 * Deletes a single URL from both memory UIImage cache and disk cache (useful before `nl` reload retries).
 */
export function invalidateImageUrl(url: string): void {
  if (!url) return
  memoryImageCache.delete(url)

  const dir = tryEnsureDir()
  if (!dir) {
    emitCacheChanged()
    return
  }

  try {
    const key = imageCacheKey(url)
    const meta = loadMeta()
    const entry = meta[key]
    if (entry) {
      const full = `${dir}/${entry.file}`
      try {
        if (FileManager.existsSync(full)) FileManager.removeSync(full)
      } catch {}
      totalBytes = Math.max(0, totalBytes - (entry.size || 0))
      delete meta[key]
      scheduleMetaFlush()
    }
  } catch {}
  emitCacheChanged()
}

function runTrimSlice(): void {
  if (!trimRunning) return
  const meta = metaCache
  if (!meta) {
    trimQueue = []
    trimRunning = false
    return
  }

  let removed = 0
  while (trimQueue.length > 0 && removed < TRIM_SLICE_ITEMS) {
    const item = trimQueue.shift()!
    const entry = meta[item.key]
    if (!entry) continue
    try {
      if (FileManager.existsSync(item.path)) {
        FileManager.removeSync(item.path)
      }
    } catch {
      continue
    }
    totalBytes = Math.max(0, totalBytes - (entry.size || 0))
    delete meta[item.key]
    removed += 1
  }

  if (trimQueue.length > 0) {
    setTimeout(runTrimSlice, 0)
    return
  }

  trimRunning = false
  flushMetaNow()
}

export function enforceImageCacheLimit(): void {
  if (trimRunning) return
  const dir = tryEnsureDir()
  if (!dir) return

  const limitMB = getSettings().cacheLimitMB || 500
  if (limitMB <= 0) return

  const baseLimit = limitMB * 1024 * 1024
  const highWatermark = Math.round(baseLimit * 1.05)
  const lowWatermark = Math.round(baseLimit * 0.9)

  const meta = loadMeta()
  if (totalBytes <= highWatermark) return

  const entries = Object.entries(meta)
  if (entries.length === 0) {
    totalBytes = 0
    return
  }

  entries.sort((a, b) => (a[1].lastAccess || 0) - (b[1].lastAccess || 0))
  const toFree = totalBytes - lowWatermark
  const candidates: Array<{ key: string; path: string }> = []
  let planned = 0

  for (const [key, entry] of entries) {
    if (planned >= toFree) break
    candidates.push({ key, path: `${dir}/${entry.file}` })
    planned += entry.size || 0
  }

  if (candidates.length === 0) return
  trimRunning = true
  trimQueue = candidates
  setTimeout(runTrimSlice, 0)
}

export function getImageCacheStats(): { fileCount: number; totalBytes: number; memoryCount: number } {
  const dir = tryEnsureDir()
  if (!dir) {
    return { fileCount: 0, totalBytes: 0, memoryCount: memoryImageCache.size }
  }
  const meta = loadMeta()
  return {
    fileCount: Object.keys(meta).length,
    totalBytes,
    memoryCount: memoryImageCache.size,
  }
}

export async function clearAllImageCache(): Promise<void> {
  cacheGeneration += 1
  trimRunning = false
  trimQueue = []
  memoryImageCache.clear()

  if (metaFlushTimer != null) {
    clearTimeout(metaFlushTimer)
    metaFlushTimer = null
  }
  metaCache = {}
  totalBytes = 0

  const dir = tryEnsureDir()
  if (dir) {
    try {
      if (FileManager.existsSync(dir)) {
        const files = FileManager.readDirectorySync(dir, false)
        for (const f of files) {
          try {
            FileManager.removeSync(`${dir}/${f}`)
          } catch {}
        }
      }
    } catch {}
  }

  emitCacheChanged()
}

// ── Priority Queue & Deduplicated Downloader ──────────────────────────────────

interface FetchResult {
  filePath: string | null
  uiImage: UIImage | null
}

interface QueueJob {
  url: string
  priority: number
  lane: "foreground" | "prefetch"
  generation: number
  headers?: Record<string, string>
  needUIImage: boolean
  started: boolean
  activeLane: "foreground" | "prefetch" | null
  promise: Promise<FetchResult>
  run: () => void
}

const inflightMap = new Map<string, QueueJob>()
const foregroundQueue: QueueJob[] = []
const prefetchQueue: QueueJob[] = []
let activeForeground = 0
let activePrefetch = 0

function insertForeground(job: QueueJob): void {
  job.lane = "foreground"
  const idx = foregroundQueue.findIndex((j) => j.priority > job.priority)
  if (idx === -1) foregroundQueue.push(job)
  else foregroundQueue.splice(idx, 0, job)
}

function pumpQueues(): void {
  while (
    activeForeground + activePrefetch < MAX_TOTAL_CONCURRENCY &&
    activeForeground < MAX_FOREGROUND_CONCURRENCY &&
    foregroundQueue.length > 0
  ) {
    const job = foregroundQueue.shift()!
    job.activeLane = "foreground"
    activeForeground += 1
    job.run()
  }

  while (
    activeForeground + activePrefetch < MAX_TOTAL_CONCURRENCY &&
    activePrefetch < MAX_PREFETCH_CONCURRENCY &&
    prefetchQueue.length > 0
  ) {
    const job = prefetchQueue.shift()!
    job.activeLane = "prefetch"
    activePrefetch += 1
    job.run()
  }
}

function releaseSlot(job: QueueJob): void {
  if (job.activeLane === "foreground") {
    activeForeground = Math.max(0, activeForeground - 1)
  } else if (job.activeLane === "prefetch") {
    activePrefetch = Math.max(0, activePrefetch - 1)
  }
  job.activeLane = null
  pumpQueues()
}

function enqueueImageFetch(
  url: string,
  lane: "foreground" | "prefetch",
  options: ImageLoadOptions & { needUIImage?: boolean } = {}
): Promise<FetchResult> {
  if (!url) return Promise.resolve({ filePath: null, uiImage: null })

  const needUIImage = Boolean(options.needUIImage)

  if (options.forceRefresh) {
    invalidateImageUrl(url)
  } else {
    const cachedPath = getCachedImagePath(url)
    const cachedMem = memoryImageCache.get(url) ?? null
    if (cachedPath && (!needUIImage || cachedMem)) {
      if (cachedMem) {
        memoryImageCache.delete(url)
        memoryImageCache.set(url, cachedMem)
      }
      return Promise.resolve({ filePath: cachedPath, uiImage: cachedMem })
    }
    if (cachedPath && needUIImage) {
      try {
        const decoded = UIImage.fromFile(cachedPath)
        if (decoded) {
          putMemoryUIImage(url, decoded)
          return Promise.resolve({ filePath: cachedPath, uiImage: decoded })
        }
      } catch {}
    }
    if (!cachedPath && cachedMem && (needUIImage || !isDiskImageCacheAvailable())) {
      memoryImageCache.delete(url)
      memoryImageCache.set(url, cachedMem)
      return Promise.resolve({ filePath: null, uiImage: cachedMem })
    }
  }

  const reqGen = cacheGeneration
  const priority = options.priority ?? 100
  const existing = inflightMap.get(url)
  if (existing && existing.generation === reqGen) {
    if (needUIImage) existing.needUIImage = true
    if (lane === "foreground" && !existing.started && existing.lane === "prefetch") {
      const idx = prefetchQueue.indexOf(existing)
      if (idx >= 0) prefetchQueue.splice(idx, 1)
      existing.priority = Math.min(existing.priority, priority)
      insertForeground(existing)
      pumpQueues()
    } else if (lane === "foreground" && !existing.started && priority < existing.priority) {
      existing.priority = priority
      const idx = foregroundQueue.indexOf(existing)
      if (idx >= 0) {
        foregroundQueue.splice(idx, 1)
        insertForeground(existing)
      }
    }
    return existing.promise
  }

  let resolvePromise!: (value: FetchResult) => void
  const promise = new Promise<FetchResult>((resolve) => {
    resolvePromise = resolve
  })

  const job: QueueJob = {
    url,
    priority,
    lane,
    generation: reqGen,
    headers: options.headers,
    needUIImage,
    started: false,
    activeLane: null,
    promise,
    run: () => {
      job.started = true
      ;(async () => {
        try {
          const res = await ehFetchBinary(url, { headers: job.headers })
          if (job.generation !== cacheGeneration) {
            resolvePromise({ filePath: null, uiImage: null })
            return
          }
          const ct = (res.contentType ?? "").toLowerCase()
          if (ct.includes("text/html") || ct.includes("application/json")) {
            resolvePromise({ filePath: null, uiImage: null })
            return
          }

          let savedPath: string | null = null
          const dir = tryEnsureDir()
          if (dir) {
            try {
              const key = imageCacheKey(url)
              const ext = inferExtension(url, res.contentType)
              const fileName = `${key}.${ext}`
              const targetPath = `${dir}/${fileName}`
              writeDataFileAtomically(targetPath, res.data)

              const stat = FileManager.statSync(targetPath)
              const meta = loadMeta()
              const prevSize = meta[key]?.size || 0
              meta[key] = {
                url,
                file: fileName,
                size: stat.size,
                lastAccess: Date.now(),
              }
              totalBytes += stat.size - prevSize
              scheduleMetaFlush()
              savedPath = targetPath
            } catch {
              // Disk write failed (e.g., permission revoked mid-session); fall back to memory UIImage
              diskAvailable = false
              cacheDirPath = null
            }
          }

          let uiImage: UIImage | null = null
          if (!savedPath || job.needUIImage) {
            try {
              uiImage = UIImage.fromData(res.data)
              if (uiImage) {
                putMemoryUIImage(url, uiImage)
              }
            } catch {
              uiImage = null
            }
          }

          resolvePromise({ filePath: savedPath, uiImage })
        } catch {
          resolvePromise({ filePath: null, uiImage: null })
        } finally {
          if (inflightMap.get(url) === job) {
            inflightMap.delete(url)
          }
          releaseSlot(job)
        }
      })()
    },
  }

  inflightMap.set(url, job)
  if (lane === "foreground") {
    insertForeground(job)
  } else {
    prefetchQueue.push(job)
  }
  pumpQueues()
  return promise
}

export async function loadImage(
  url: string,
  options?: ImageLoadOptions
): Promise<string | null> {
  const res = await enqueueImageFetch(url, "foreground", options)
  return res.filePath
}

export async function loadUIImage(
  url: string,
  options?: ImageLoadOptions
): Promise<UIImage | null> {
  if (!url) return null
  if (!options?.forceRefresh) {
    const cached = getCachedUIImage(url)
    if (cached) return cached
  }

  const inflight = inflightMemoryJobs.get(url)
  if (inflight && !options?.forceRefresh) return inflight

  const task = enqueueImageFetch(url, "foreground", { ...options, needUIImage: true })
    .then((res) => {
      if (res.uiImage) return res.uiImage
      if (res.filePath) {
        try {
          const decoded = UIImage.fromFile(res.filePath)
          if (decoded) {
            putMemoryUIImage(url, decoded)
            return decoded
          }
        } catch {}
      }
      return null
    })
    .finally(() => {
      if (inflightMemoryJobs.get(url) === task) {
        inflightMemoryJobs.delete(url)
      }
    })

  inflightMemoryJobs.set(url, task)
  return task
}

export async function prefetchImageUrl(url: string, priority = 500): Promise<string | null> {
  const res = await enqueueImageFetch(url, "prefetch", {
    priority,
    needUIImage: !isDiskImageCacheAvailable(),
  })
  return res.filePath
}

export async function prefetchUIImage(url: string, priority = 500): Promise<UIImage | null> {
  const res = await enqueueImageFetch(url, "prefetch", {
    priority,
    needUIImage: true,
  })
  return res.uiImage
}

export function prefetchImageUrls(urls: string[]): void {
  const unique = Array.from(new Set(urls.filter(Boolean)))
  const needMem = !isDiskImageCacheAvailable()
  for (let i = 0; i < unique.length; i++) {
    void enqueueImageFetch(unique[i], "prefetch", {
      priority: 500 + i,
      needUIImage: needMem,
    })
  }
}

/**
 * Registers the authenticated LRU disk + memory UIImage cache into `src/platform/cache.ts`
 * so `RemoteCoverImage`, `clearImageCache()`, and `getImageCacheSizeBytes()` work seamlessly
 * both with and without `fileSystem` permission.
 */
export function initImageEngine(): void {
  if (engineInitialized) return
  engineInitialized = true

  const adapter: ImageResolverAdapter & {
    getCachedUIImage: (url: string) => UIImage | null
    loadUIImage: (url: string, options?: ImageLoadOptions) => Promise<UIImage | null>
  } = {
    getCachedPath: getCachedImagePath,
    loadImage,
    getCachedUIImage,
    loadUIImage,
    onCacheChanged: onImageEngineCacheChanged,
    clearCache: clearAllImageCache,
    getCacheSizeBytes: () => getImageCacheStats().totalBytes,
  }

  registerImageResolver(adapter)
}
