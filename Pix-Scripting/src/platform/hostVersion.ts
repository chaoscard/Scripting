function parseVersionParts(version: string): number[] | null {
  const cleaned = version.trim().replace(/^v/i, "")
  if (!cleaned) return null
  const core = cleaned.split("-")[0]
  const segments = core.split(".")
  if (segments.length === 0) return null
  const nums: number[] = []
  for (const seg of segments) {
    if (!/^\d+$/.test(seg)) return null
    nums.push(Number(seg))
  }
  return nums
}

function compareSemVer(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0
    const vb = b[i] ?? 0
    if (va !== vb) return va > vb ? 1 : -1
  }
  return 0
}

/**
 * 判断当前宿主 Scripting 是否达到指定的最低版本与 Build 号要求。
 * - 主版本 > minVersion：直接放行（避免后续版本 Build 号重置导致误拦截）；
 * - 主版本 === minVersion：要求 Build 号 >= minBuild；
 * - 主版本 < minVersion 或无法读取 Device.appVersion：返回 false。
 */
export function isScriptingVersionAtLeast(
  minVersion: string,
  minBuild: number
): boolean {
  try {
    const rawVersion = String((Device as any)?.appVersion ?? "").trim()
    const rawBuild = String((Device as any)?.appBuildNumber ?? "").trim()
    const curParts = parseVersionParts(rawVersion)
    const minParts = parseVersionParts(minVersion)
    if (!curParts || !minParts) return false

    const cmp = compareSemVer(curParts, minParts)
    if (cmp > 0) return true
    if (cmp < 0) return false

    const buildNum = Number.parseInt(rawBuild, 10)
    return Number.isFinite(buildNum) && buildNum >= minBuild
  } catch {
    return false
  }
}
