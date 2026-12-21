import { Script, type ScriptingApi } from "scripting"

export const CORE_SCRIPT_PERMISSIONS: ScriptingApi[] = [
  "fileSystem",
  "photos",
  "clipboard",
]

export const UGOIRA_SCRIPT_PERMISSIONS: ScriptingApi[] = [
  "pythonExecution",
  "shellExecution",
]

const PERMISSION_GUIDE_STORAGE_KEY = "pix_permission_guide_granted_v2"

let allPermissionsPromise: Promise<ScriptingApi[]> | null = null

export function hasFileSystemAccessNow(): boolean {
  try {
    // existsSync 不触发权限校验；readDirectorySync 为同步只读校验，无权限时会立即抛错且不抢弹系统框
    FileManager.readDirectorySync(FileManager.documentsDirectory, false)
    return true
  } catch {
    return false
  }
}

export function hasCompletedPermissionGuide(): boolean {
  try {
    if (Storage.get<boolean>(PERMISSION_GUIDE_STORAGE_KEY) !== true) {
      return false
    }
    // 若用户后续在 Scripting「设置 → 脚本权限」中重置或撤销了文件权限，自动重新展示权限说明引导
    if (!hasFileSystemAccessNow()) {
      Storage.remove(PERMISSION_GUIDE_STORAGE_KEY)
      return false
    }
    return true
  } catch {
    return false
  }
}

export function markPermissionGuideCompleted(): void {
  try {
    Storage.set(PERMISSION_GUIDE_STORAGE_KEY, true)
  } catch {}
}

async function requestAccessBatch(
  label: string,
  apis: ScriptingApi[]
): Promise<ScriptingApi[]> {
  const env = typeof Script !== "undefined" ? String(Script.env) : "unknown"
  if (typeof Script.requestAccess !== "function") {
    console.log(`[Permissions:${label}] env=${env} Script.requestAccess unavailable`)
    return []
  }
  const startedAt = Date.now()
  try {
    console.log(`[Permissions:${label}] env=${env} requesting:`, JSON.stringify(apis))
    const granted = await Script.requestAccess(apis)
    console.log(
      `[Permissions:${label}] env=${env} elapsed=${Date.now() - startedAt}ms granted:`,
      JSON.stringify(granted)
    )
    return Array.isArray(granted) ? granted : []
  } catch (err: any) {
    console.log(
      `[Permissions:${label}] env=${env} elapsed=${Date.now() - startedAt}ms requestAccess error:`,
      err?.message ?? err
    )
    return []
  }
}

/**
 * 分两组连续申请全部 5 项权限：
 * 1. 设备 API 组（fileSystem / photos / clipboard）
 * 2. 运行执行组（pythonExecution / shellExecution）
 * 两组在真机上分别验证可正常弹窗，避免将设备 API 与执行权限混在单次调用中导致静默失败。
 */
export function requestAllScriptPermissions(): Promise<ScriptingApi[]> {
  if (allPermissionsPromise) {
    return allPermissionsPromise
  }
  allPermissionsPromise = (async () => {
    const core = await requestAccessBatch("core", CORE_SCRIPT_PERMISSIONS)
    const ugoira = await requestAccessBatch("ugoira", UGOIRA_SCRIPT_PERMISSIONS)
    return [...core, ...ugoira]
  })().finally(() => {
    allPermissionsPromise = null
  })
  return allPermissionsPromise
}
