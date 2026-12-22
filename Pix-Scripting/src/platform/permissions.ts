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

async function requestAccessBatch(
  label: string,
  apis: ScriptingApi[]
): Promise<ScriptingApi[]> {
  if (typeof Script.requestAccess !== "function") {
    return []
  }
  try {
    const granted = await Script.requestAccess(apis)
    return Array.isArray(granted) ? granted : []
  } catch (err: any) {
    console.error(`[Permissions:${label}] requestAccess error:`, err?.message ?? err)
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
