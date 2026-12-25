import { Device, Script, type PresentationDetent, type ScriptingApi } from "scripting"

export interface AdaptiveLayoutMetrics {
  isIPad: boolean
  isLandscape: boolean
  screenWidth: number
  screenHeight: number
  gridColumns: number
  previewColumns: number
  supportsDualPageDefault: boolean
}

export function isIPadDevice(): boolean {
  try {
    return Boolean(Device.isiPad)
  } catch {
    return false
  }
}

export function isIPhoneDevice(): boolean {
  try {
    return Boolean(Device.isiPhone)
  } catch {
    return !isIPadDevice()
  }
}

export function isLandscapeOrientation(): boolean {
  try {
    const orient = Device.interfaceOrientation
    if (orient === "landscapeLeft" || orient === "landscapeRight") return true
    if (orient === "portrait" || orient === "portraitUpsideDown") return false
    const bounds = Device.sceneBounds ?? Device.screen
    if (bounds && bounds.width > 0 && bounds.height > 0) {
      return bounds.width > bounds.height
    }
  } catch {}
  return false
}

export function getScreenSize(): { width: number; height: number } {
  try {
    const bounds = Device.sceneBounds
    if (bounds && bounds.width > 0 && bounds.height > 0) {
      return { width: bounds.width, height: bounds.height }
    }
    const screen = Device.screen
    if (screen && screen.width > 0 && screen.height > 0) {
      return { width: screen.width, height: screen.height }
    }
  } catch {}
  return { width: 393, height: 852 }
}

export function getIOSMajorVersion(): number {
  try {
    const ver = Device.systemVersion
    const major = parseInt(String(ver ?? "").split(".")[0], 10)
    return Number.isFinite(major) ? major : 26
  } catch {
    return 26
  }
}

export function supportsLiquidGlass(): boolean {
  return getIOSMajorVersion() >= 26
}

export function getAdaptiveLayoutMetrics(): AdaptiveLayoutMetrics {
  const isIPad = isIPadDevice()
  const isLandscape = isLandscapeOrientation()
  const { width, height } = getScreenSize()

  let gridColumns = 2
  if (isIPad) {
    gridColumns = width >= 1000 ? 4 : 3
  } else if (isLandscape) {
    gridColumns = 3
  }

  let previewColumns = 3
  if (isIPad) {
    previewColumns = isLandscape ? 6 : 5
  } else if (isLandscape) {
    previewColumns = 5
  }

  return {
    isIPad,
    isLandscape,
    screenWidth: width,
    screenHeight: height,
    gridColumns,
    previewColumns,
    supportsDualPageDefault: isIPad || isLandscape,
  }
}

/**
 * Adaptive sheet detents matching Pix-Scripting:
 * - iPad always expands to ["large"] to avoid cramped half-sheets
 * - iPhone preserves comfortable one-handed detents
 */
export function adaptiveSheetDetents(
  phoneDetents: PresentationDetent[] = ["medium", "large"]
): PresentationDetent[] {
  return isIPadDevice() ? ["large"] : phoneDetents
}

let cachedFsAccess: boolean | null = null

export function hasFileSystemAccess(forceRefresh: boolean = false): boolean {
  if (!forceRefresh && cachedFsAccess !== null) {
    return cachedFsAccess
  }
  try {
    FileManager.readDirectorySync(FileManager.documentsDirectory, false)
    cachedFsAccess = true
    return true
  } catch {
    cachedFsAccess = false
    return false
  }
}

export async function requestStoragePermissions(): Promise<boolean> {
  const apis: ScriptingApi[] = ["fileSystem", "photos", "clipboard"]
  try {
    if (typeof Script.requestAccess === "function") {
      await Script.requestAccess(apis)
    }
  } catch (err: any) {
    console.warn("[Capabilities] requestStoragePermissions error:", err?.message ?? err)
  }
  return hasFileSystemAccess(true)
}
