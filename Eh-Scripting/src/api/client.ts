import { fetch } from "scripting"
import {
  DEFAULT_USER_AGENT,
  getHostBaseUrl,
  IMAGE_REQUEST_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
} from "../config"
import { getCookieHeader, getSettings, setCookies } from "../store/appStore"
import type { EhCookies, GalleryHost } from "../types"
import { EhApiError, isAbortError } from "./errors"
import { isSadPandaResponse } from "./parsers/responseError"
import { buildApiEndpointUrl, formUrlEncode } from "./urlBuilder"

const MIN_REQUEST_INTERVAL_MS = 160
let lastRequestAt = 0
let paceChain: Promise<void> = Promise.resolve()

function paceRequest(): Promise<void> {
  const next = paceChain.then(async () => {
    const wait = Math.max(0, lastRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now())
    if (wait > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, wait))
    }
    lastRequestAt = Date.now()
  })
  paceChain = next.catch(() => {})
  return next
}

function detectHostFromUrl(url: string, fallback: GalleryHost): GalleryHost {
  const lower = url.toLowerCase()
  if (lower.includes("exhentai.org")) return "exhentai"
  if (lower.includes("e-hentai.org")) return "ehentai"
  return fallback
}

export function buildCookieHeaderFromCookies(
  cookies: Partial<EhCookies>,
  host: GalleryHost
): string {
  const parts: string[] = []
  if (cookies.ipb_member_id?.trim()) parts.push(`ipb_member_id=${cookies.ipb_member_id.trim()}`)
  if (cookies.ipb_pass_hash?.trim()) parts.push(`ipb_pass_hash=${cookies.ipb_pass_hash.trim()}`)
  if (host === "exhentai" && cookies.igneous?.trim()) {
    parts.push(`igneous=${cookies.igneous.trim()}`)
  }
  if (cookies.sk?.trim()) parts.push(`sk=${cookies.sk.trim()}`)
  if (cookies.hath_perks?.trim()) parts.push(`hath_perks=${cookies.hath_perks.trim()}`)
  parts.push(`nw=${cookies.nw || "1"}`)
  return parts.join("; ")
}

/**
 * Extracts valid `ipb_member_id`, `ipb_pass_hash`, `igneous`, `sk`, `hath_perks`
 * from response `Set-Cookie` headers and `response.cookies`.
 * Ignores tombstone values (`deleted`, `mystery`, `expired`, `yay`).
 */
export function extractAuthCookiesFromResponse(response: Response): Partial<EhCookies> {
  const found: Partial<EhCookies> = {}
  const ignoredValues = new Set(["", "deleted", "null", "expired", "mystery", "yay"])

  const accept = (rawName: string, rawValue: string) => {
    const name = rawName.trim()
    const value = rawValue.trim()
    if (ignoredValues.has(value.toLowerCase())) return
    if (
      name === "ipb_member_id" ||
      name === "ipb_pass_hash" ||
      name === "igneous" ||
      name === "sk" ||
      name === "hath_perks"
    ) {
      found[name] = value
    }
  }

  try {
    if (Array.isArray(response.cookies)) {
      const now = Date.now()
      for (const c of response.cookies) {
        if (c.expiresDate && c.expiresDate.getTime() <= now) continue
        accept(c.name, c.value)
      }
    }
  } catch {}

  try {
    const setCookies = response.headers?.getSetCookie?.() ?? []
    for (const line of setCookies) {
      const firstPart = line.split(";")[0] ?? ""
      const eq = firstPart.indexOf("=")
      if (eq <= 0) continue
      const k = firstPart.slice(0, eq)
      const v = firstPart.slice(eq + 1)
      accept(k, v)
    }
  } catch {}

  return found
}

export interface EhFetchOptions {
  host?: GalleryHost
  method?: "GET" | "POST"
  headers?: Record<string, string>
  body?: string
  cookieOverride?: Partial<EhCookies> | string
  timeoutMs?: number
  retries?: number
  skipPace?: boolean
  persistResponseCookies?: boolean
  signal?: AbortSignal
}

export interface EhTextResponse {
  status: number
  text: string
  url: string
  contentType: string | null
  extractedCookies: Partial<EhCookies>
}

export interface EhBinaryResponse {
  status: number
  data: Data
  url: string
  contentType: string | null
}

function isCloudflareChallenge(response: Response): boolean {
  if (response.status !== 403) return false
  const mitigated = response.headers.get("cf-mitigated") ?? ""
  return mitigated.toLowerCase() === "challenge"
}

export async function ehFetchText(
  url: string,
  options: EhFetchOptions = {}
): Promise<EhTextResponse> {
  const method = options.method ?? "GET"
  const activeHost = options.host ?? detectHostFromUrl(url, getSettings().host)
  const maxRetries = options.retries ?? (method === "GET" ? 2 : 0)
  const timeoutSec = Math.max(5, Math.round((options.timeoutMs ?? REQUEST_TIMEOUT_MS) / 1000))

  const cookieHeader =
    typeof options.cookieOverride === "string"
      ? options.cookieOverride
      : options.cookieOverride
        ? buildCookieHeaderFromCookies(options.cookieOverride, activeHost)
        : getCookieHeader(activeHost)

  const headers: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    Referer: `${getHostBaseUrl(activeHost)}/`,
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...(options.headers ?? {}),
  }

  let lastErr: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new EhApiError("cancelled", "请求已取消")
    }
    if (!options.skipPace) {
      await paceRequest()
    }

    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers,
        body: options.body,
        timeout: timeoutSec,
        signal: options.signal as any,
      })
    } catch (err: unknown) {
      if (isAbortError(err) || options.signal?.aborted) {
        throw new EhApiError("cancelled", "请求已取消")
      }
      const errName = (err as { name?: string })?.name
      if (errName === "TimeoutError") {
        lastErr = new EhApiError("timeout", "请求超时，请检查网络或代理设置后重试")
      } else {
        const msg = (err as { message?: string })?.message ?? "网络连接失败"
        lastErr = new EhApiError("network", `网络错误：${msg}`)
      }
      if (attempt < maxRetries) {
        await new Promise<void>((r) => setTimeout(r, 350 * (attempt + 1)))
        continue
      }
      throw lastErr
    }

    if (isCloudflareChallenge(response)) {
      throw new EhApiError("cloudflareChallenge", "触发 Cloudflare 安全验证，请使用网页登录或稍后重试。", {
        status: 403,
      })
    }

    const extractedCookies = extractAuthCookiesFromResponse(response)
    if (
      options.persistResponseCookies !== false &&
      Object.keys(extractedCookies).length > 0
    ) {
      setCookies(extractedCookies)
    }

    const contentType = response.headers.get("content-type")

    if (response.status === 404) {
      throw new EhApiError("notFound", "请求的页面不存在（404）。", { status: 404 })
    }

    if (response.status >= 500 && attempt < maxRetries) {
      lastErr = new EhApiError("httpError", `服务器暂时不可用（HTTP ${response.status}）`, {
        status: response.status,
      })
      await new Promise<void>((r) => setTimeout(r, 400 * (attempt + 1)))
      continue
    }

    if (response.status >= 400) {
      throw new EhApiError("httpError", `请求失败（HTTP ${response.status}）`, {
        status: response.status,
      })
    }

    let text = ""
    try {
      text = await response.text()
    } catch {
      try {
        const data = await response.data()
        text = data.toRawString("utf-8") ?? ""
      } catch {
        text = ""
      }
    }

    // ExHentai returns either 0 bytes or a sad panda GIF when access is denied
    if (activeHost === "exhentai" && isSadPandaResponse(contentType, text.length)) {
      throw new EhApiError(
        "exHentaiDenied",
        "无法访问 ExHentai（Sad Panda），请确认账号已具备里站权限且 igneous Cookie 有效。"
      )
    }

    return {
      status: response.status,
      text,
      url: response.url || url,
      contentType,
      extractedCookies,
    }
  }

  throw lastErr instanceof Error ? lastErr : new EhApiError("unknown", "请求失败，请重试")
}

export async function ehPostForm(
  url: string,
  params: Record<string, string | string[]>,
  options: Omit<EhFetchOptions, "method" | "body"> = {}
): Promise<EhTextResponse> {
  return ehFetchText(url, {
    ...options,
    method: "POST",
    retries: 0,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(options.headers ?? {}),
    },
    body: formUrlEncode(params),
  })
}

export async function ehPostApi<T = Record<string, unknown>>(
  host: GalleryHost,
  payload: Record<string, unknown>,
  options: Omit<EhFetchOptions, "host" | "method" | "body"> = {}
): Promise<{ rawText: string; json: T }> {
  const apiUrl = buildApiEndpointUrl(host)
  const res = await ehFetchText(apiUrl, {
    ...options,
    host,
    method: "POST",
    retries: options.retries ?? 0,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json,text/plain,*/*",
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(payload),
  })

  try {
    const json = JSON.parse(res.text) as T
    return { rawText: res.text, json }
  } catch {
    throw new EhApiError("parseFailed", "API 响应 JSON 解析失败。")
  }
}

export function buildImageRequestHeaders(
  url: string,
  extraHeaders?: Record<string, string>
): Record<string, string> {
  const lower = url.toLowerCase()
  const isEx = lower.includes("exhentai.org")
  const isEh = lower.includes("e-hentai.org") || lower.includes("ehgt.org") || lower.includes("hath.network")
  const host: GalleryHost = isEx ? "exhentai" : isEh ? "ehentai" : getSettings().host

  const headers: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    Accept: "image/avif,image/webp,image/jpeg,image/png,*/*",
    Referer: `${getHostBaseUrl(host)}/`,
  }

  // ExHentai thumbnails (`s.exhentai.org`) require ExHentai cookies
  if (isEx) {
    const cookie = getCookieHeader("exhentai")
    if (cookie) headers.Cookie = cookie
  }

  if (extraHeaders) {
    Object.assign(headers, extraHeaders)
  }
  return headers
}

export async function ehFetchBinary(
  url: string,
  options: {
    headers?: Record<string, string>
    timeoutMs?: number
    signal?: AbortSignal
  } = {}
): Promise<EhBinaryResponse> {
  const timeoutSec = Math.max(
    8,
    Math.round((options.timeoutMs ?? IMAGE_REQUEST_TIMEOUT_MS) / 1000)
  )
  const headers = buildImageRequestHeaders(url, options.headers)

  let response: Response
  try {
    response = await fetch(url, {
      method: "GET",
      headers,
      timeout: timeoutSec,
      signal: options.signal as any,
    })
  } catch (err: unknown) {
    if (isAbortError(err) || options.signal?.aborted) {
      throw new EhApiError("cancelled", "图片下载已取消")
    }
    throw new EhApiError(
      "network",
      `图片下载失败：${(err as { message?: string })?.message ?? "网络异常"}`
    )
  }

  if (response.status < 200 || response.status >= 300) {
    throw new EhApiError("httpError", `图片请求失败（HTTP ${response.status}）`, {
      status: response.status,
    })
  }

  const data = await response.data()
  return {
    status: response.status,
    data,
    url: response.url || url,
    contentType: response.headers.get("content-type"),
  }
}
