import { downloadBinary } from "../api/client"
import { getDetailImageQuality, getFeedImageQuality, getHeroImageQuality, loadSettings } from "../store/settings"
import { getCachedIllust } from "../store/illustCache"
import { loadKindEntries, type IllustrationHistoryEntry } from "../store/history"
import { isIllustContentVisible } from "../store/contentFilter"
import { pixivDataPath } from "../store/dataDirectory"
import { recoverFile, writeDataSafely, writeTextSafely } from "../store/safeFile"
import { enforceUgoiraCacheLimit } from "../ugoira/ugoira"
import type { PixivImageUrls } from "../types"

// 图片磁盘缓存：Referer 下载 + LRU 淘汰

const CACHE_DIR_NAME = "ImageCache"
const META_FILE = "cache_meta.json"

interface CacheEntry {
  url: string
  size: number
  lastAccess: number
  // 缓存文件名（key + 扩展名）。旧数据可能没有，缺失时回退按 url 重算。
  file?: string
}

interface CacheMeta {
  [key: string]: CacheEntry
}

let cacheDir: string | null = null
let cacheGeneration = 0
let cacheRevision = 0
let cachedMeta: CacheMeta | null = null
let cachedTotalBytes = 0
let metaSaveTimer: number | null = null
const META_IDLE_SAVE_MS = 3000
// 修剪分片：单片最多条目数与时间预算。把同步删除打散到多帧，
// 避免滑停后逐文件 removeSync 一次性占满主线程造成可见掉帧。
const TRIM_SLICE_MAX_ITEMS = 8
const TRIM_SLICE_BUDGET_MS = 8
// 动图缓存维护与静态清理解耦后的最小间隔（其内部另有 60 秒 reconcile 节流）。
const UGOIRA_MAINTENANCE_MIN_INTERVAL_MS = 60_000
const cacheChangeListeners = new Set<() => void>()

interface TrimCandidate {
  key: string
  path: string
  size: number
}

interface TrimPlan {
  candidates: TrimCandidate[]
  excessBytes: number
}

// 分片修剪的进行态：保证同一时间只有一轮在跑，并让晚到的分片回调安全退出。
let trimInProgress = false
let trimQueue: TrimCandidate[] = []
let trimDoneCallbacks: (() => void)[] = []
let ugoiraMaintenanceAt = 0

export function onImageCacheChanged(listener: () => void): () => void {
  cacheChangeListeners.add(listener)
  return () => cacheChangeListeners.delete(listener)
}

export function imageCacheRevision(): number {
  return cacheRevision
}

function notifyImageCacheChanged(): void {
  for (const listener of cacheChangeListeners) {
    try {
      listener()
    } catch {
    }
  }
}

function joinPath(...parts: string[]): string {
  return parts.join("/")
}

function ensureCacheDir(): string {
  // 已确认过的目录直接复用：修剪时每条候选都会走这里，能省掉成百次 existsSync。
  if (cacheDir) return cacheDir
  const dir = pixivDataPath(CACHE_DIR_NAME)
  if (!FileManager.existsSync(dir)) {
    FileManager.createDirectorySync(dir, true)
  }
  cacheDir = dir
  return dir
}

function metaPath(): string {
  return joinPath(ensureCacheDir(), META_FILE)
}

function loadMeta(): CacheMeta {
  if (cachedMeta) return cachedMeta
  const path = metaPath()
  recoverFile(path)
  if (!FileManager.existsSync(path)) {
    cachedMeta = {}
    cachedTotalBytes = 0
    return cachedMeta
  }
  try {
    const raw = FileManager.readAsStringSync(path, "utf-8")
    cachedMeta = JSON.parse(raw) as CacheMeta
  } catch {
    cachedMeta = {}
  }
  cachedTotalBytes = Object.values(cachedMeta).reduce((sum, entry) => sum + (entry.size || 0), 0)
  return cachedMeta
}

function saveMeta(meta: CacheMeta): void {
  if (metaSaveTimer != null) {
    clearTimeout(metaSaveTimer)
    metaSaveTimer = null
  }
  cachedMeta = meta
  try {
    // 缓存元数据可随时重建，跳过「写后读回 + 全量 JSON.parse」校验与旧文件备份：
    // 两者对可重建数据没有保护价值，却会在滑停瞬间叠加成可见停顿。
    writeTextSafely(metaPath(), JSON.stringify(meta), undefined, true, true)
  } catch {
    // 图片缓存可重建；元数据提交失败不影响本次图片显示。
  }
}

function saveMetaDeferred(meta: CacheMeta): void {
  cachedMeta = meta
  // 缓存命中和下载完成会密集更新 lastAccess；最多每 3 秒合并提交一次，
  // 降低同步 JSON 与 LRU 扫描频率，同时保证持续滚动时元数据仍会定期落盘。
  if (metaSaveTimer != null) return
  metaSaveTimer = setTimeout(() => {
    metaSaveTimer = null
    if (!cachedMeta) return
    // 上一轮分片修剪仍在进行：其收尾会统一落盘，本轮无需重复写。
    if (trimInProgress) return
    const plan = evaluateTrimPlan()
    if (plan) {
      // 越过水位时把落盘推迟到修剪收尾，一轮维护只写一次元数据。
      scheduleTrim(plan)
      return
    }
    saveMeta(cachedMeta)
  }, META_IDLE_SAVE_MS)
}

export function cacheKey(url: string): string {
  return Crypto.md5(Data.fromRawString(url)!).toHexString()
}

// 从 URL 推断扩展名（Image 组件需要扩展名识别图片类型）
function extensionOf(url: string): string {
  try {
    const path = new URL(url).pathname.toLowerCase()
    const match = path.match(/\.(jpe?g|png|webp|gif|avif|zip|mp4)$/)
    if (match) {
      if (match[1] === "jpeg") return "jpg"
      return match[1]
    }
  } catch {
    // ignore
  }
  return "jpg"
}

export function cacheFilePath(url: string): string {
  return joinPath(ensureCacheDir(), `${cacheKey(url)}.${extensionOf(url)}`)
}

function isUsableCacheFile(path: string): boolean {
  if (!FileManager.existsSync(path)) return false
  try {
    const stat = FileManager.statSync(path)
    return stat.size > 0
  } catch {
    return false
  }
}

export function cachedFileExists(url: string): boolean {
  return isUsableCacheFile(cacheFilePath(url))
}

export function cachedFilePath(url: string): string | null {
  const path = cacheFilePath(url)
  return isUsableCacheFile(path) ? path : null
}

/**
 * 获取本地缓存中近期访问的合规高质量插画路径，供启动页模糊背景使用。
 * 规则：
 * 1. 排除小说封面与动图，仅从插画（history_illust.json）中选取；
 * 2. 100% 绝对过滤 R18 和 R18G（无论设置中是否开启显示，启动页绝对不可见）；
 * 3. AI 作品严格跟随设置项 settings.showAI 控制，若未开启则过滤；
 * 4. 遵守用户标签与创作者黑名单拦截；
 * 5. 从近期最多 30 张有效合规缓存插画中随机抽取 1 张展示；
 * 6. 若无可用合规插画缓存，安全返回 null 并自动降级为梦幻流体光晕渐变背景。
 */
export function getLatestCachedArtworkPath(): string | null {
  try {
    const settings = loadSettings()
    const historyEntries = loadKindEntries("illustration") as IllustrationHistoryEntry[]
    if (!historyEntries || historyEntries.length === 0) return null

    const candidates: string[] = []
    const MAX_CANDIDATES = 30

    // 按最后浏览时间降序遍历
    for (const entry of historyEntries) {
      if (candidates.length >= MAX_CANDIDATES) break

      const illust = entry?.illustration
      if (!illust) continue

      // 1. 绝对过滤 R-18 与 R-18G
      if (illust.x_restrict !== 0) continue
      const tags = Array.isArray(illust.tags) ? illust.tags : []
      const hasR18Tag = tags.some((t) => {
        const name = (t.name || "").toLowerCase()
        return name.includes("r-18") || name.includes("r18")
      })
      if (hasR18Tag) continue

      // 2. AI 作品严格跟随设置 settings.showAI
      if (!settings.showAI) {
        if (illust.illust_ai_type === 2) continue
        const hasAITag = tags.some((t) => {
          const name = (t.name || "").toLowerCase()
          return name.includes("ai生成") || name.includes("novelai") || name === "ai"
        })
        if (hasAITag) continue
      }

      // 3. 检查常规内容过滤规则（创作者黑名单、标签黑名单等）
      if (!isIllustContentVisible(illust as any, settings)) {
        continue
      }

      // 4. 排除动图
      if (illust.type === "ugoira") continue

      // 5. 寻找本地已下载可用的缓存大图/中图
      const candidateUrls = [
        illust.image_urls?.large,
        illust.image_urls?.medium,
      ].filter(Boolean) as string[]

      for (const url of candidateUrls) {
        const path = cachedFilePath(url)
        if (path && isUsableCacheFile(path)) {
          candidates.push(path)
          break
        }
      }
    }

    if (candidates.length === 0) return null
    if (candidates.length === 1) return candidates[0]

    const randomIndex = Math.floor(Math.random() * candidates.length)
    return candidates[randomIndex]
  } catch {}
  return null
}

function touch(meta: CacheMeta, key: string, url: string, size: number, file?: string): void {
  // 本模块管理的新增、替换与复用种子经此入口；普通命中仅改 lastAccess。
  cachedTotalBytes += (size || 0) - (meta[key]?.size || 0)
  meta[key] = { url, size, lastAccess: Date.now(), file }
}

function fileNameOf(path: string): string {
  const index = path.lastIndexOf("/")
  return index >= 0 ? path.slice(index + 1) : path
}

function cacheFileOf(entry: CacheEntry): string {
  // 新元数据直接记下文件名，省掉每条候选重算一次 MD5；旧数据回退按 url 推导。
  if (entry.file) return joinPath(ensureCacheDir(), entry.file)
  return cacheFilePath(entry.url)
}

// 动图 reconcile 会递归统计每个作品的帧目录，原先是静态清理同步路径上的固定开销。
// 拆成独立任务并限频，避免与静态修剪叠在同一帧。
// urgent 留给「用户刚改缓存上限」这种明确要回收空间的场景：跳过 60 秒门禁，
// 否则改档位恰好落在上一次维护的 60 秒内时，动图那半边会被静默吞掉、迟迟不回收。
function scheduleUgoiraMaintenance(urgent = false): void {
  const now = Date.now()
  if (!urgent && now - ugoiraMaintenanceAt < UGOIRA_MAINTENANCE_MIN_INTERVAL_MS) return
  ugoiraMaintenanceAt = now
  setTimeout(() => {
    try {
      enforceUgoiraCacheLimit(false)
    } catch {}
  }, 0)
}

// 按 LRU 计划一次修剪（静态图片分配总预算的 90%）。
// 滞后双水位线：105% 触发淘汰 / 90% 修剪目标，消除满仓时每 3 秒全量排序的振荡。
function evaluateTrimPlan(): TrimPlan | null {
  const settings = loadSettings()
  if (settings.cacheLimitMB == null) return null

  // 基础配额（分配总预算的 90% 给静态图片）
  const baseLimitBytes = Math.round(settings.cacheLimitMB * 1024 * 1024 * 0.9)
  // 高水位线（触发阈值）：超出额度 5% 时才启动物理清理
  const highWatermarkBytes = Math.round(baseLimitBytes * 1.05)
  // 低水位线（修剪目标）：一旦触发，一口气清理至额度的 90%，留出充裕缓冲空间
  const lowWatermarkBytes = Math.round(baseLimitBytes * 0.90)

  const meta = loadMeta()
  // 未达到高水位线，不再展开整份元数据。
  if (cachedTotalBytes <= highWatermarkBytes) return null

  const sorted = Object.entries(meta)
  if (sorted.length === 0) {
    // 账本与实际条目脱节时自愈，避免每轮维护都在空转判定超标。
    cachedTotalBytes = 0
    return null
  }
  sorted.sort((a, b) => (a[1].lastAccess || 0) - (b[1].lastAccess || 0))

  // 按计划删除量决定候选，而不是靠实时总量判断：
  // 分片期间新下载会持续抬高账本，用实时量作终止条件会删过头。
  const excessBytes = cachedTotalBytes - lowWatermarkBytes
  const candidates: TrimCandidate[] = []
  let planned = 0
  for (const [key, entry] of sorted) {
    if (planned >= excessBytes) break
    candidates.push({ key, path: cacheFileOf(entry), size: entry.size || 0 })
    planned += entry.size || 0
  }
  if (candidates.length === 0) return null
  return { candidates, excessBytes }
}

function scheduleTrim(plan: TrimPlan): void {
  if (trimInProgress) return
  trimInProgress = true
  trimQueue = plan.candidates
  setTimeout(runTrimSlice, 0)
}

// 修剪收敛（或被中止）后统一发放回调，避免调用方永远等不到通知。
function flushTrimDoneCallbacks(): void {
  const callbacks = trimDoneCallbacks
  trimDoneCallbacks = []
  for (const callback of callbacks) {
    try {
      callback()
    } catch {}
  }
}

// 分片执行修剪：每片限制条目数与时间预算，帧间让出主线程。
function runTrimSlice(): void {
  // 期间缓存被清空或已在收尾：晚到的分片直接退出。
  if (!trimInProgress) return
  const meta = cachedMeta
  if (!meta) {
    trimQueue = []
    trimInProgress = false
    flushTrimDoneCallbacks()
    return
  }

  const startedAt = Date.now()
  let removed = 0
  while (trimQueue.length > 0) {
    if (removed >= TRIM_SLICE_MAX_ITEMS) break
    if (removed > 0 && Date.now() - startedAt >= TRIM_SLICE_BUDGET_MS) break
    const item = trimQueue.shift()!
    const entry = meta[item.key]
    // 期间可能已被其它路径删除；按当前条目尺寸记账，不信任计划时的快照。
    if (!entry) continue
    try {
      if (FileManager.existsSync(item.path)) {
        FileManager.removeSync(item.path)
      }
    } catch {
      // 删除失败仍占用磁盘，不扣减账本；后续维护继续尝试。
      continue
    }
    delete meta[item.key]
    cachedTotalBytes -= entry.size || 0
    removed += 1
  }

  if (trimQueue.length > 0) {
    setTimeout(runTrimSlice, 0)
    return
  }

  trimInProgress = false
  // 删除了条目就必须落盘，否则重启后账本仍记着已删除的文件。
  saveMeta(meta)

  // 分片期间的新下载可能又把总量顶过水位，收尾再评估一轮；
  // 每轮至少删除一条（或账本自愈清零），因此必然收敛。
  const next = evaluateTrimPlan()
  if (next) {
    scheduleTrim(next)
    return
  }

  // 修剪收敛后再通知调用方，避免它们读到清理中途的账本。
  flushTrimDoneCallbacks()
}

// 按 LRU 清理超出上限的缓存。对外语义不变（越线即开始修剪），
// 但实际删除分片执行，不再在调用帧内同步完成。
// urgentMaintenance：改额度专用，让动图半边不被限频挡掉。
export function enforceCacheLimit(onDone?: () => void, urgentMaintenance = false): void {
  scheduleUgoiraMaintenance(urgentMaintenance)
  if (trimInProgress) {
    // 已有修剪在进行：把回调挂到它的收尾，保证调用方读到清理后的账本。
    if (onDone) trimDoneCallbacks.push(onDone)
    return
  }
  const plan = evaluateTrimPlan()
  if (!plan) {
    if (onDone) onDone()
    return
  }
  if (onDone) trimDoneCallbacks.push(onDone)
  scheduleTrim(plan)
}

// 图片下载并发控制：同一 URL 在途去重与分块滑动窗口顺序下载。
// 1. 图片并发总上限：受控于 settings.imageBatchConcurrency（默认 30 张），提供全局并发底线保护；
// 2. 前台并发窗口：受控于 settings.imageForegroundConcurrency（默认 6 张），严格按 priority 升序排队与滑动滑出；
// 3. 后台预取并发：受控于 settings.imagePrefetchConcurrency（默认 10 张），在空闲或独立预取管道中静默下载；
// 4. 视口感知动态抢占：当用户快速滑停触发 onAppear 时，视口卡片动态提升 priority 瞬间插队到队头，抢占接下来的下载槽位；
// 5. 预取任务可在出队前取消；可见卡片请求同一 URL 时瞬间提升为不可取消的高优先级前台任务。
interface PrefetchState {
  cancelled: boolean
}

export const DEFAULT_IMAGE_PRIORITY = 999999

interface DownloadTask {
  generation: number
  promise: Promise<string | null>
  started: boolean
  foregroundRequested: boolean
  prefetchOwners: Set<PrefetchState>
  priority: number
  isSprint?: boolean
  queue: "foreground" | "prefetch" | null
  activeLane: "foreground" | "prefetch" | null
  run: () => void
}

const inflightDownloads = new Map<string, DownloadTask>()
let activeForegroundDownloads = 0
let activePrefetchDownloads = 0
const foregroundQueue: DownloadTask[] = []
const prefetchQueue: DownloadTask[] = []

let activeSprintTask: DownloadTask | null = null
let sprintWatchdogTimer: any = null
const SPRINT_WATCHDOG_TIMEOUT_MS = 1000

function clearSprintLock(): void {
  if (sprintWatchdogTimer != null) {
    clearTimeout(sprintWatchdogTimer)
    sprintWatchdogTimer = null
  }
  activeSprintTask = null
  pumpDownloads()
}

function startSprintWatchdog(task: DownloadTask, timeoutMs = SPRINT_WATCHDOG_TIMEOUT_MS): void {
  if (sprintWatchdogTimer != null) {
    clearTimeout(sprintWatchdogTimer)
  }
  activeSprintTask = task
  sprintWatchdogTimer = setTimeout(() => {
    if (activeSprintTask === task) {
      activeSprintTask = null
      sprintWatchdogTimer = null
      pumpDownloads()
    }
  }, timeoutMs)
}

export function maxTotalConcurrency(): number {
  const settings = loadSettings()
  return settings.imageBatchConcurrency ?? 30
}

export function maxConcurrentDownloads(): number {
  const settings = loadSettings()
  return settings.imageForegroundConcurrency ?? 10
}

export function maxPrefetchWorkers(): number {
  const settings = loadSettings()
  return settings.imagePrefetchConcurrency ?? 15
}

export function maxPrefetchUrls(): number {
  const settings = loadSettings()
  return Math.max(10, (settings.imagePrefetchConcurrency ?? 15) * 3)
}

function pumpDownloads(): void {
  const maxTotal = maxTotalConcurrency()
  const maxForeground = maxConcurrentDownloads()
  const maxPrefetch = maxPrefetchWorkers()

  // 1. 如果当前处于 Sprint 独占冲刺阶段：
  if (activeSprintTask) {
    if (activeSprintTask.generation !== cacheGeneration) {
      clearSprintLock()
      return
    }
    if (!activeSprintTask.started) {
      const idx = foregroundQueue.indexOf(activeSprintTask)
      if (idx >= 0) {
        foregroundQueue.splice(idx, 1)
      }
      activeSprintTask.queue = null
      activeSprintTask.activeLane = "foreground"
      activeForegroundDownloads++
      activeSprintTask.run()
    }
    // 独占状态下严格限制并发为 1（仅运行 activeSprintTask），暂不分发其他前台与预取任务
    return
  }

  // 2. 正常全速并发：优先满足前台滑动窗口（严格按 priority 升序推进）
  while (
    activeForegroundDownloads + activePrefetchDownloads < maxTotal &&
    activeForegroundDownloads < maxForeground &&
    foregroundQueue.length > 0
  ) {
    const task = foregroundQueue.shift()
    if (!task) break
    task.queue = null
    task.activeLane = "foreground"
    activeForegroundDownloads++
    task.run()
  }

  // 3. 后台预取管道调度（在总上限与预取并发配额内执行）
  while (
    activeForegroundDownloads + activePrefetchDownloads < maxTotal &&
    activePrefetchDownloads < maxPrefetch &&
    prefetchQueue.length > 0
  ) {
    const task = prefetchQueue.shift()
    if (!task) break
    task.queue = null
    task.activeLane = "prefetch"
    activePrefetchDownloads++
    task.run()
  }
}

function releaseDownloadSlot(task: DownloadTask): void {
  if (task.activeLane === "foreground") {
    activeForegroundDownloads = Math.max(0, activeForegroundDownloads - 1)
  } else if (task.activeLane === "prefetch") {
    activePrefetchDownloads = Math.max(0, activePrefetchDownloads - 1)
  }
  task.activeLane = null
  if (activeSprintTask === task) {
    clearSprintLock()
  } else {
    pumpDownloads()
  }
}

function insertForegroundTask(task: DownloadTask): void {
  task.queue = "foreground"
  if (task.isSprint) {
    foregroundQueue.unshift(task)
    return
  }
  // 保持按 priority 升序（priority 小的优先；相同 priority 保持先进先出）
  const index = foregroundQueue.findIndex((t) => !t.isSprint && t.priority > task.priority)
  if (index === -1) {
    foregroundQueue.push(task)
  } else {
    foregroundQueue.splice(index, 0, task)
  }
}

export function updateTaskPriority(task: DownloadTask, newPriority: number): void {
  if (newPriority < task.priority) {
    task.priority = newPriority
    if (task.queue === "foreground") {
      const idx = foregroundQueue.indexOf(task)
      if (idx >= 0) {
        foregroundQueue.splice(idx, 1)
        insertForegroundTask(task)
      }
    }
  }
}

function queueDownload(task: DownloadTask, queueType: "foreground" | "prefetch"): void {
  if (queueType === "foreground") {
    insertForegroundTask(task)
  } else {
    task.queue = "prefetch"
    prefetchQueue.push(task)
  }
  pumpDownloads()
}

function promoteQueuedDownload(task: DownloadTask): void {
  if (task.started || task.queue !== "prefetch") return
  const index = prefetchQueue.indexOf(task)
  if (index >= 0) prefetchQueue.splice(index, 1)
  insertForegroundTask(task)
  pumpDownloads()
}

// 下载图片到缓存（带 Referer），返回本地路径；失败返回 null。
// 可见图片会将同 URL 的排队预取提升为不可取消的前台任务，并以指定优先级排队。
export async function loadImage(
  url: string,
  priority = DEFAULT_IMAGE_PRIORITY,
  isSprint?: boolean
): Promise<string | null> {
  return requestImage(url, undefined, priority, isSprint)
}

function requestImage(
  url: string,
  prefetchOwner?: PrefetchState,
  priority = DEFAULT_IMAGE_PRIORITY,
  isSprint?: boolean
): Promise<string | null> {
  if (!url) return Promise.resolve(null)
  const requestGeneration = cacheGeneration
  const existing = cachedFilePath(url)
  if (existing) {
    touchCachedFile(url)
    return Promise.resolve(existing)
  }
  const effectivePriority = isSprint ? Math.min(priority, -20000) : priority
  const running = inflightDownloads.get(url)
  if (running && running.generation === requestGeneration) {
    if (prefetchOwner) {
      running.prefetchOwners.add(prefetchOwner)
    } else {
      running.foregroundRequested = true
      if (isSprint) {
        running.isSprint = true
        startSprintWatchdog(running)
      }
      updateTaskPriority(running, effectivePriority)
      promoteQueuedDownload(running)
    }
    return running.promise
  }

  const record: DownloadTask = {
    generation: requestGeneration,
    promise: Promise.resolve(null),
    started: false,
    foregroundRequested: !prefetchOwner,
    prefetchOwners: new Set(prefetchOwner ? [prefetchOwner] : []),
    priority: prefetchOwner ? DEFAULT_IMAGE_PRIORITY : effectivePriority,
    isSprint: Boolean(isSprint),
    queue: null,
    activeLane: null,
    run: () => {},
  }
  if (isSprint) {
    startSprintWatchdog(record)
  }
  record.promise = new Promise<string | null>((resolve, reject) => {
    record.run = () => {
      record.started = true
      if (record.generation !== cacheGeneration) {
        resolve(null)
        releaseDownloadSlot(record)
        return
      }
      if (
        !record.foregroundRequested &&
        [...record.prefetchOwners].every((owner) => owner.cancelled)
      ) {
        if (inflightDownloads.get(url) === record) {
          inflightDownloads.delete(url)
        }
        resolve(null)
        releaseDownloadSlot(record)
        return
      }
      const generation = record.generation
      ;(async (): Promise<string | null> => {
        let data: Data | null = null
        try {
          data = await downloadBinary(url)
        } catch (err: any) {
          console.log("loadImage error:", url.slice(0, 80), err?.message)
          return null
        }
        if (!data || generation !== cacheGeneration) return null
        const path = cacheFilePath(url)
        try {
          // 图片缓存可重建，且旧图不等于新图：免备份直接提交，每张图少一次备份交换。
          writeDataSafely(path, data, undefined, true)
        } catch (err: any) {
          console.log("cache write error:", err?.message)
          return null
        }
        if (generation !== cacheGeneration) {
          try {
            if (FileManager.existsSync(path)) FileManager.removeSync(path)
          } catch {
            // ignore
          }
          return null
        }
        const meta = loadMeta()
        touch(meta, cacheKey(url), url, data.size, fileNameOf(path))
        saveMetaDeferred(meta)
        // 当前下载项有效即可交给 Image.filePath 显示
        return isUsableCacheFile(path) ? path : null
      })()
        .then(resolve, reject)
        .finally(() => {
          releaseDownloadSlot(record)
        })
    }
  })
  queueDownload(record, prefetchOwner ? "prefetch" : "foreground")
  inflightDownloads.set(url, record)
  void record.promise.finally(() => {
    if (inflightDownloads.get(url) === record) {
      inflightDownloads.delete(url)
    }
  })
  return record.promise
}

function touchCachedFile(url: string): void {
  const meta = loadMeta()
  const key = cacheKey(url)
  if (meta[key]) {
    meta[key].lastAccess = Date.now()
    saveMetaDeferred(meta)
  }
}

export interface PrefetchHandle {
  cancel: () => void
}

const NOOP_PREFETCH_HANDLE: PrefetchHandle = { cancel: () => {} }

// 预取一组图片（不阻塞）。取消不会中断已经开始的共享下载，
// 但会阻止当前批次继续向下载队列提交后续 URL。
export function prefetch(urls: (string | null | undefined)[]): PrefetchHandle {
  if (!loadSettings().prefetchEnabled) return NOOP_PREFETCH_HANDLE
  const prefetchLimit = maxPrefetchUrls()
  const prefetchWorkersLimit = maxPrefetchWorkers()
  const unique = [...new Set(urls.filter((u): u is string => !!u))]
    .slice(0, prefetchLimit)
  const state: PrefetchState = { cancelled: false }
  let index = 0
  const worker = async () => {
    while (!state.cancelled && index < unique.length) {
      const url = unique[index++]
      try {
        await requestImage(url, state)
      } catch {
        // 预取失败静默
      }
    }
  }
  for (let i = 0; i < Math.min(prefetchWorkersLimit, unique.length); i++) {
    void worker()
  }
  return {
    cancel: () => {
      state.cancelled = true
    },
  }
}

// 计算缓存占用（字节）
export function cacheUsageBytes(): number {
  loadMeta()
  return cachedTotalBytes
}

// 清空缓存
export function clearCache(): void {
  cacheGeneration += 1
  cacheRevision += 1
  if (sprintWatchdogTimer != null) {
    clearTimeout(sprintWatchdogTimer)
    sprintWatchdogTimer = null
  }
  activeSprintTask = null
  if (metaSaveTimer != null) {
    clearTimeout(metaSaveTimer)
    metaSaveTimer = null
  }
  // 中止进行中的分片修剪，晚到的分片回调会因 trimInProgress 为假而直接退出。
  trimInProgress = false
  trimQueue = []
  trimDoneCallbacks = []
  cachedMeta = null
  cachedTotalBytes = 0
  const dir = ensureCacheDir()
  try {
    if (FileManager.existsSync(dir)) {
      FileManager.removeSync(dir)
    }
    FileManager.createDirectorySync(dir, true)
  } catch {
    // ignore
  }
  cacheDir = null
  notifyImageCacheChanged()
}

// 从基准 URL 推导 Pixiv 等比例中等缩略图（540x540_70，保留与原图 100% 一致的物理纵横比）：
export function derivePixivThumbUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (!url.includes("pximg.net")) return url
  // 若已经是 540x540 或 240x240 等等比例缩略图直接复用
  if (url.includes("/c/540x540") || url.includes("/c/240x240")) return url
  // 替换已有的 /c/... 裁剪/缩放前缀
  if (/\/c\/[^\/]+\/img-master\//.test(url)) {
    return url.replace(/\/c\/[^\/]+\/img-master\//, "/c/540x540_70/img-master/")
  }
  // 无 /c/ 前缀的 master 图
  if (url.includes("/img-master/")) {
    return url.replace("/img-master/", "/c/540x540_70/img-master/")
  }
  // 替换已有的 /c/... 裁剪/缩放前缀（针对 imgaz 图）
  if (/\/c\/[^\/]+\/imgaz\//.test(url)) {
    return url.replace(/\/c\/[^\/]+\/imgaz\//, "/c/540x540_70/imgaz/")
  }
  // 无 /c/ 前缀的 imgaz 图（如专栏封面、文章配图）
  if (url.includes("/imgaz/")) {
    return url.replace("/imgaz/", "/c/540x540_70/imgaz/")
  }
  return url
}

// 从基准 URL 推导指定页的 URL（Pixiv 文件名页号格式 _p0/_p1/...）。
// 覆盖 app API 的 detail 对部分漫画不返回 meta_pages（只有第一页 URL）的情况：
// 用第一页 URL 替换页号即可得到其余页。
function derivePageURL(
  baseURL: string | null | undefined,
  pageIndex: number
): string | null {
  if (!baseURL) return null
  if (/_p\d+/.test(baseURL)) {
    return baseURL.replace(/_p\d+/, `_p${pageIndex}`)
  }
  // URL 无页号模式（罕见）：仅第一页可直接使用
  return pageIndex === 0 ? baseURL : null
}

export function imageUrlOf(
  i: {
    width?: number
    height?: number
    image_urls?: PixivImageUrls
    meta_pages?: { image_urls: PixivImageUrls }[]
    meta_single_page?: { original_image_url?: string }
  },
  pageIndex: number,
  quality: "medium" | "large" | "original"
): string | null {
  if (!i) return null
  const effectiveQuality = quality

  // 多页：优先 meta_pages 对应页
  if (i.meta_pages && i.meta_pages.length > 0) {
    const page = i.meta_pages[pageIndex]
    if (page) {
      const urls = page.image_urls
      if (effectiveQuality === "original") {
        // 多页作品的原图在 meta_pages[i].image_urls.original
        return urls?.original ?? urls?.large ?? null
      }
      if (effectiveQuality === "medium") {
        return urls?.medium ?? urls?.large ?? null
      }
      return urls?.large ?? urls?.medium ?? null
    }
    // meta_pages 长度不足（API 异常）：用第一页 URL 推导
    const first = i.meta_pages[0]?.image_urls
    const base =
      effectiveQuality === "original"
        ? (first?.original ?? first?.large)
        : effectiveQuality === "medium"
          ? (first?.medium ?? first?.large)
          : (first?.large ?? first?.medium)
    return derivePageURL(base, pageIndex)
  }
  // 单页 / API 未返回多页：从第一页 URL 推导（覆盖漫画只返回 meta_single_page 的情况）
  let base: string | null | undefined
  if (effectiveQuality === "original") {
    base =
      i.meta_single_page?.original_image_url ??
      i.image_urls?.original ??
      i.image_urls?.large ??
      i.image_urls?.medium ??
      null
  } else if (effectiveQuality === "medium") {
    base = i.image_urls?.medium ?? i.image_urls?.large ?? i.image_urls?.square_medium ?? null
  } else {
    base = i.image_urls?.large ?? i.image_urls?.medium ?? i.image_urls?.square_medium ?? null
  }
  return derivePageURL(base, pageIndex)
}

// 小尺寸缩略图：优先 Pixiv CDN 的 square_medium，适用于通知、用户预览等无需自定义焦点的场景。
export function thumbUrlOf(i: {
  image_urls?: { square_medium?: string; medium?: string; large?: string }
}): string | null {
  return (
    i.image_urls?.square_medium ??
    i.image_urls?.medium ??
    i.image_urls?.large ??
    null
  )
}

export function novelThumbUrlOf(i: {
  image_urls?: { medium?: string; large?: string; square_medium?: string } | null
  cover?: { urls?: { "240mw"?: string; "480mw"?: string } } | null
}): string | null {
  return (
    i.image_urls?.medium ??
    i.image_urls?.large ??
    i.image_urls?.square_medium ??
    i.cover?.urls?.["240mw"] ??
    i.cover?.urls?.["480mw"] ??
    null
  )
}

// 标准 IllustCard 裁切源：必须优先完整比例图片。
// square_medium 可能已被 Pixiv 服务端从顶部预裁切，无法在本地恢复画面中央。
// 依据设置的 feedImageQuality（中等/大图）选择分辨率。在「中等」模式下，极窄竖图仍优先 large 保持清晰度。
export function cardThumbUrlOf(
  i: {
    width?: number
    height?: number
    image_urls?: PixivImageUrls | { square_medium?: string; medium?: string; large?: string; original?: string }
    meta_pages?: { image_urls: PixivImageUrls }[]
    meta_single_page?: { original_image_url?: string }
  },
  quality?: "medium" | "large" | "original" | unknown
): string | null {
  if (!i) return null
  const selectedQuality =
    quality === "medium" || quality === "large" || quality === "original"
      ? quality
      : getFeedImageQuality()
  if (selectedQuality === "original") {
    const originalUrl =
      i.meta_single_page?.original_image_url ||
      (i.meta_pages && i.meta_pages.length > 0 ? i.meta_pages[0]?.image_urls?.original : undefined) ||
      imageUrlOf(i, 0, "original")
    return (
      originalUrl ??
      i.image_urls?.large ??
      i.image_urls?.medium ??
      i.image_urls?.square_medium ??
      null
    )
  }
  if (selectedQuality === "large") {
    return i.image_urls?.large ?? i.image_urls?.medium ?? i.image_urls?.square_medium ?? null
  }
  return i.image_urls?.medium ?? i.image_urls?.large ?? i.image_urls?.square_medium ?? null
}

// Hero 全宽卡片图片 URL：画质从当前瀑布流画质自动升一档（medium -> large，large -> original）。若无 original 则自动回退 large。
export function heroCardThumbUrlOf(
  i: {
    width?: number
    height?: number
    image_urls?: PixivImageUrls | { square_medium?: string; medium?: string; large?: string; original?: string }
    meta_pages?: { image_urls: PixivImageUrls }[]
    meta_single_page?: { original_image_url?: string }
  }
): string | null {
  if (!i) return null
  const heroQuality = getHeroImageQuality()
  const targetUrl = cardThumbUrlOf(i, heroQuality)
  // 若目标为 original 但未获取到有效地址，显式兜底回退至 large
  return (
    targetUrl ??
    i.image_urls?.large ??
    i.image_urls?.medium ??
    i.image_urls?.square_medium ??
    null
  )
}

// 多页插画与漫画的缩略图获取与推导函数（等比例缩放，严禁使用方形裁剪的 square_medium 以免消融时发生比例跳变）：
// 1. 第 0 页：依据 quality（默认 feedImageQuality）复用 cardThumbUrlOf / medium / large。
// 2. 第 1 页及后续页：优先从 meta_pages[pageIndex] 取保持原图纵横比的对应清晰度缩略图（medium/large）；若无则互相回退。
// 3. 若 meta_pages 缺失或长度不足：通过第一页对应清晰度缩略图的 URL 规则算法推导 _p${pageIndex} 对应页的缩略图。
export function pageThumbUrlOf(
  i: {
    width?: number
    height?: number
    image_urls?: PixivImageUrls | { square_medium?: string; medium?: string; large?: string; original?: string }
    meta_pages?: { image_urls: PixivImageUrls }[]
    meta_single_page?: { original_image_url?: string }
  },
  pageIndex: number,
  quality?: "medium" | "large" | unknown
): string | null {
  if (!i) return null
  const selectedQuality =
    quality === "medium" || quality === "large"
      ? quality
      : getFeedImageQuality()

  if (pageIndex === 0) {
    return (
      cardThumbUrlOf(i, selectedQuality) ||
      (selectedQuality === "large"
        ? (i.image_urls?.large ?? i.image_urls?.medium)
        : (i.image_urls?.medium ?? i.image_urls?.large)) ||
      i.image_urls?.square_medium ||
      null
    )
  }
  // 多页作品：依据 selectedQuality 从 meta_pages 中选取对应清晰度且保持原始比例的缩略图
  if (i.meta_pages && i.meta_pages.length > pageIndex) {
    const page = i.meta_pages[pageIndex]
    if (page?.image_urls) {
      if (selectedQuality === "large") {
        return (
          page.image_urls.large ??
          page.image_urls.medium ??
          page.image_urls.square_medium ??
          null
        )
      }
      return (
        page.image_urls.medium ??
        page.image_urls.large ??
        page.image_urls.square_medium ??
        null
      )
    }
  }
  // 若 meta_pages 未返回（如单页数据进入多页长图模式）：以第一页对应清晰度的保持比例缩略图推导
  const first = i.meta_pages?.[0]?.image_urls
  const baseThumb =
    (selectedQuality === "large"
      ? (first?.large ?? first?.medium ?? i.image_urls?.large ?? i.image_urls?.medium)
      : (first?.medium ?? first?.large ?? i.image_urls?.medium ?? i.image_urls?.large)) ??
    i.image_urls?.square_medium ??
    null
  return derivePageURL(baseThumb, pageIndex)
}

/**
 * 将 Pixiv 封面/插画缩略图 URL 升档为高清大图（master1200 / original）
 * 针对小说封面、系列封面与插画背景横幅：
 * 1. novel-cover-master: 去除 /c/<size>/ 裁剪缩放路径，并将 _square1200. / _custom1200. 替换为 _master1200.
 * 2. img-master: 去除 /c/<size>/ 裁剪缩放路径，并将 _square1200. / _custom1200. 替换为 _master1200.
 */
export function upgradeHighQualityCoverUrl(
  url: string | null | undefined
): string | null {
  if (!url || typeof url !== "string") return null
  if (!url.includes("pximg.net")) return url

  let upgraded = url
  if (upgraded.includes("novel-cover-master")) {
    upgraded = upgraded.replace(/\/c\/[^/]+\//, "/")
    upgraded = upgraded.replace(/_(?:square|custom)1200\./, "_master1200.")
    return upgraded
  }

  if (upgraded.includes("img-master")) {
    upgraded = upgraded.replace(/\/c\/[^/]+\//, "/")
    upgraded = upgraded.replace(/_(?:square|custom)1200\./, "_master1200.")
    return upgraded
  }

  return upgraded
}

/**
 * 跨页面同规格大图复用与缓存穿透机制：
 * 当从特辑等外部信息流进入详情页且要求「大图画质」时，检查本地是否已存在该作品的大图级别缓存（如特辑大图）。
 * 若已存在，将其直接链接/复用给详情页目标大图 URL，避免同规格图片因 URL 细微差异产生二次网络下载与闪屏。
 */
export function seedIllustDetailFromCache(
  i: {
    id: number
    image_urls?: PixivImageUrls | { square_medium?: string; medium?: string; large?: string; original?: string }
    extra_preview_url?: string
    meta_pages?: { image_urls: PixivImageUrls }[]
  } | null | undefined,
  quality: "large" | "original"
): void {
  if (!i || quality !== "large") return
  const targetUrl = imageUrlOf(i as any, 0, "large")
  if (!targetUrl || targetUrl.includes("/img-original/")) return

  const targetPath = cacheFilePath(targetUrl)
  if (FileManager.existsSync(targetPath)) return

  // 寻找候选大图来源（特辑大图 > 去前缀大图 > medium）
  const candidateUrls = [
    i.extra_preview_url,
    upgradeHighQualityCoverUrl(i.image_urls?.large),
    i.image_urls?.large,
    upgradeHighQualityCoverUrl(i.image_urls?.medium),
  ].filter((u): u is string => Boolean(u && u !== targetUrl))

  for (const candUrl of candidateUrls) {
    const candPath = cachedFilePath(candUrl)
    if (candPath) {
      try {
        FileManager.copyFileSync(candPath, targetPath)
        const meta = loadMeta()
        const stat = FileManager.statSync(targetPath)
        touch(meta, cacheKey(targetUrl), targetUrl, stat.size, fileNameOf(targetPath))
        saveMetaDeferred(meta)
        break
      } catch {}
    }
  }
}

/**
 * 从本地已有缓存（如特辑大图、其它规格大图）向主站标准大图同步预热缓存：
 * 在进入 illust 详情页路由时同步调用，确保详情页挂载首帧即命中磁盘大图，
 * 彻底消除进页后的重复下载、URL突变与排版闪动。
 */
export function seedIllustFromPixivCache(illustID: number): void {
  if (!illustID || typeof illustID !== "number") return
  const illust = getCachedIllust(illustID)
  if (!illust) return

  const detailQuality = getDetailImageQuality()
  seedIllustDetailFromCache(illust, detailQuality)
}

/**
 * 智能解析当前作品最佳可用垫底图 URL：
 * 优先返回本地已命中磁盘缓存的最高规格图片（特辑大图 > master1200大图 > 缩略图），
 * 确保详情页在首帧挂载时无论大图或原图下载与否，均能立刻获得清晰底图垫底，杜绝空白与闪屏。
 */
export function resolveIllustUnderlayUrl(
  i: {
    image_urls?: PixivImageUrls | { square_medium?: string; medium?: string; large?: string; original?: string }
    extra_preview_url?: string
    meta_pages?: { image_urls: PixivImageUrls }[]
    meta_single_page?: { original_image_url?: string }
  } | null | undefined,
  pageIndex = 0
): string | null {
  if (!i) return null

  // 1. 若本地已缓存了该作品的特辑高清大图，优先使用特辑大图垫底
  if (pageIndex === 0 && i.extra_preview_url && cachedFilePath(i.extra_preview_url)) {
    return i.extra_preview_url
  }

  // 2. 若本地已缓存了对应页的大图，优先使用大图垫底
  const largeUrl = imageUrlOf(i as any, pageIndex, "large")
  if (largeUrl && cachedFilePath(largeUrl)) {
    return largeUrl
  }

  // 3. 检查是否有保持原比例的中等缩略图已缓存
  const thumbUrl = pageThumbUrlOf(i, pageIndex)
  if (thumbUrl && cachedFilePath(thumbUrl)) {
    return thumbUrl
  }

  // 4. 未命中本地缓存时回退候选
  return i.extra_preview_url || thumbUrl || null
}

const pixivisionCoverMap = new Map<number, string>()

export function recordPixivisionCoverUrl(articleId: number, url: string): void {
  if (articleId > 0 && url) {
    pixivisionCoverMap.set(articleId, url)
  }
}

export function getPixivisionCoverUrl(articleId: number): string | null {
  return pixivisionCoverMap.get(articleId) ?? null
}


