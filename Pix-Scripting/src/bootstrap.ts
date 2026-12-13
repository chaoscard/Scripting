import { flushHistory, prepareHistoryStorage, warmupHistoryStore } from "./store/history"
import { prepareSettingsStorage } from "./store/settings"
import { prepareBlocklistStorage } from "./store/blocklist"
import { prepareNovelReaderStorage } from "./store/novelReaderSettings"
import { preparePixivisionBookmarksStorage } from "./store/pixivisionBookmarks"
import { flushNovelProgress, prepareNovelProgressStorage } from "./store/novelProgress"
import { flushSearchHistory, prepareSearchHistoryStorage } from "./store/searchHistory"
import { flushSeriesCache, prepareSeriesCacheStorage } from "./store/seriesCache"
import { startHistorySyncScheduler, triggerResumeSync } from "./store/historySync"
import { populateWidgetPool, seedIllustFromWidgetPool, seedPixivisionFromWidgetPool } from "./store/widgetStore"
import { normalizeRoute } from "./store/routeNavigation"
import { abortAllAITasks } from "./api/aiService"
import { DownloadTaskManager } from "./downloader/downloadTaskManager"

let stopSyncScheduler: (() => void) | null = null
let widgetWarmupTimer: any = null

export function seedIfRoute(route?: string | null) {
  if (!route) return
  const norm = normalizeRoute(route)
  if (norm.startsWith("illust:")) {
    const id = Number(norm.slice("illust:".length))
    if (Number.isFinite(id) && id > 0) {
      seedIllustFromWidgetPool(id)
    }
  } else if (norm.startsWith("pixivision:")) {
    const id = Number(norm.slice("pixivision:".length))
    if (Number.isFinite(id) && id > 0) {
      seedPixivisionFromWidgetPool(id)
    }
  }
}

export async function bootstrapStorage() {
  DownloadTaskManager.initialize()

  const storageTasks = [
    { name: "history", task: prepareHistoryStorage() },
    { name: "settings", task: prepareSettingsStorage() },
    { name: "blocklist", task: prepareBlocklistStorage() },
    { name: "novelReader", task: prepareNovelReaderStorage() },
    { name: "pixivisionBookmarks", task: preparePixivisionBookmarksStorage() },
    { name: "novelProgress", task: prepareNovelProgressStorage() },
    { name: "searchHistory", task: prepareSearchHistoryStorage() },
    { name: "seriesCache", task: prepareSeriesCacheStorage() },
  ]

  const storageResults = await Promise.allSettled(storageTasks.map((t) => t.task))
  for (let i = 0; i < storageResults.length; i++) {
    const res = storageResults[i]
    if (res.status === "rejected") {
      console.log(`[Storage] prepare ${storageTasks[i].name} storage notice:`, res.reason?.message ?? res.reason)
    }
  }
}

export function startBackgroundServices() {
  // 后台错峰预热小组件数据池（延迟 3.5s 避让首屏与首图高优先级网络通道）
  if (widgetWarmupTimer != null) {
    clearTimeout(widgetWarmupTimer)
  }
  widgetWarmupTimer = setTimeout(() => {
    widgetWarmupTimer = null
    populateWidgetPool().catch(() => {})
  }, 3500)

  // 静默预热历史记录内存缓存
  warmupHistoryStore()

  // 启动低频 iCloud 同步调度器 (5s启动延迟 + 15分钟周期)
  if (!stopSyncScheduler) {
    stopSyncScheduler = startHistorySyncScheduler()
  }
}

export function stopBackgroundServices() {
  if (widgetWarmupTimer != null) {
    clearTimeout(widgetWarmupTimer)
    widgetWarmupTimer = null
  }
  try {
    if (stopSyncScheduler) {
      stopSyncScheduler()
      stopSyncScheduler = null
    }
  } catch {}
}

export function flushAllCaches() {
  try {
    flushHistory()
    flushNovelProgress()
    flushSearchHistory()
    flushSeriesCache()
  } catch {}
}

export function cleanupAppResources() {
  stopBackgroundServices()
  try {
    abortAllAITasks()
  } catch {}
  flushAllCaches()
}
