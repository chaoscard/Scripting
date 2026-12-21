import { fetch } from "scripting"
import {
  DEFAULT_API_BASE_URL,
  ACCEPT_LANGUAGE,
  APP_ACCEPT_LANGUAGE,
  APP_OS,
  APP_OS_VERSION,
  APP_VERSION,
  CLIENT_ID,
  CLIENT_SECRET,
  HASH_SALT,
  IMAGE_REFERER,
  IMAGE_USER_AGENT,
  REQUEST_INTERVAL_MS,
  REQUEST_TIMEOUT_SECONDS,
  USER_AGENT,
} from "../config"
import {
  getApiBaseUrl,
  getOauthBaseUrl,
  resolveImageUrl,
} from "../store/settings"

export class PixivError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// 请求限速：所有常规 API 请求进入同一队列，保证实际发起间隔至少为 REQUEST_INTERVAL_MS。
let lastRequestAt = 0
let paceQueue: Promise<void> = Promise.resolve()

function pace(): Promise<void> {
  const task = paceQueue.then(async () => {
    const wait = Math.max(0, lastRequestAt + REQUEST_INTERVAL_MS - Date.now())
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, wait)
      })
    }
    lastRequestAt = Date.now()
  })
  // 即使未来调度逻辑抛错，也不能让后续请求永久停在已拒绝的队列上。
  paceQueue = task.catch(() => {})
  return task
}

export function clientTime(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00")
}

export function clientHash(time: string): string {
  const data = Data.fromString(time + HASH_SALT)!
  return Crypto.md5(data).toHexString()
}

export function standardHeaders(
  accessToken?: string | null
): Record<string, string> {
  const time = clientTime()
  const headers: Record<string, string> = {
    "X-Client-Time": time,
    "X-Client-Hash": clientHash(time),
    "User-Agent": USER_AGENT,
    "Accept-Language": ACCEPT_LANGUAGE,
    "App-Accept-Language": APP_ACCEPT_LANGUAGE,
    "App-OS": APP_OS,
    "App-OS-Version": APP_OS_VERSION,
    "App-Version": APP_VERSION,
  }
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`
  }
  return headers
}

export function isPixivMediaDomain(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === "pximg.net" ||
    host.endsWith(".pximg.net") ||
    host === "pixiv.net" ||
    host.endsWith(".pixiv.net") ||
    host === "pixivision.net" ||
    host.endsWith(".pixivision.net") ||
    host === "pixiv.org" ||
    host.endsWith(".pixiv.org") ||
    host === "pixiv.re" ||
    host.endsWith(".pixiv.re")
  )
}

export function imageHeaders(url?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": IMAGE_USER_AGENT,
    Accept: "image/avif,image/webp,image/jpeg,image/png,*/*",
  }
  if (!url) {
    headers.Referer = IMAGE_REFERER
    return headers
  }
  try {
    const host = new URL(url).hostname
    if (isPixivMediaDomain(host)) {
      headers.Referer = IMAGE_REFERER
    }
  } catch {
    headers.Referer = IMAGE_REFERER
  }
  return headers
}

export type FormValue = string | ReadonlyArray<string>

function formBody(values: Record<string, FormValue>): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(values)) {
    const encodedKey = encodeURIComponent(k)
    if (typeof v === "string") {
      parts.push(`${encodedKey}=${encodeURIComponent(v)}`)
    } else {
      for (const item of v) {
        parts.push(`${encodedKey}=${encodeURIComponent(item)}`)
      }
    }
  }
  return parts.join("&")
}

async function parseError(data: Data | null): Promise<string> {
  if (!data) return ""
  try {
    const raw = data.toRawString() ?? ""
    if (raw.trim().startsWith("<") || /<!DOCTYPE/i.test(raw)) {
      return "" // 过滤 HTML 错误页（如 404/Cloudflare），避免向 UI 抛出原始 HTML 代码
    }
    const json = JSON.parse(raw)
    const err = json?.error
    if (err?.user_message) return err.user_message
    if (err?.message) return err.message
    if (typeof json?.message === "string") return json.message
  } catch {
    try {
      const text = data.toRawString()?.slice(0, 200) ?? ""
      if (text.trim().startsWith("<") || /<!DOCTYPE/i.test(text)) return ""
      return text || ""
    } catch {
      // ignore
    }
  }
  return ""
}

// 安全 JSON 解析器：捕获语法错误（如网络流截断引起的 Unterminated string）并转换为友好提示
function parseApiResponseJson<T>(
  rawText: string | null | undefined,
  fallbackStatus = 0
): T {
  const text = rawText ?? ""
  if (!text.trim()) {
    throw new PixivError(fallbackStatus, "响应内容为空")
  }
  try {
    return JSON.parse(text) as T
  } catch (err: any) {
    const rawMsg = String(err?.message ?? "")
    if (/unterminated|unexpected end|end of json|truncated/i.test(rawMsg)) {
      throw new PixivError(
        fallbackStatus,
        "响应数据不完整，网络可能中断，请重试"
      )
    }
    throw new PixivError(
      fallbackStatus,
      `数据解析失败：${rawMsg || "响应格式异常"}`
    )
  }
}

// 瞬态网络波动与流截断快速重试包装器（针对 GET 幂等请求与 Token 交换）
async function withTransientRetry<T>(
  action: () => Promise<T>,
  retries = 1,
  backoffMs = 350
): Promise<T> {
  let lastError: any
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await action()
    } catch (err: any) {
      lastError = err
      const isTransient =
        err instanceof PixivError &&
        (err.status === 0 ||
          err.status === 502 ||
          err.status === 503 ||
          err.status === 504)
      if (attempt < retries && isTransient) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, backoffMs)
        })
        continue
      }
      throw err
    }
  }
  throw lastError
}

declare const AbortController: any
export type AbortSignal = any

export interface RequestOptions {
  headers?: Record<string, string>
  body?: string
  timeout?: number
  skipPace?: boolean
  allowedOrigin?: string | string[]
  signal?: AbortSignal
}

function assertAllowedURL(url: string, allowedOrigin: string | string[]): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new PixivError(0, "无效的请求地址")
  }
  const allowed = Array.isArray(allowedOrigin) ? allowedOrigin : [allowedOrigin]
  if (
    parsed.protocol !== "https:" ||
    !allowed.includes(parsed.origin) ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw new PixivError(0, "已阻止非预期来源的请求")
  }
}

async function rawRequest(
  url: string,
  method: string,
  opts: RequestOptions = {}
): Promise<{ status: number; data: Data | null }> {
  if (!opts.skipPace) {
    await pace()
  }
  const headers: Record<string, string> = {
    ...opts.headers,
  }
  if (opts.allowedOrigin) {
    assertAllowedURL(url, opts.allowedOrigin)
  }
  const init: any = {
    method,
    headers,
    timeout: opts.timeout ?? REQUEST_TIMEOUT_SECONDS,
    handleRedirect: opts.allowedOrigin
      ? async (request: { url: string }) => {
          try {
            assertAllowedURL(request.url, opts.allowedOrigin!)
            return request
          } catch {
            return null
          }
        }
      : undefined,
  }
  if (opts.signal) {
    init.signal = opts.signal
  }
  if (opts.body !== undefined) {
    init.body = opts.body
  }
  let response: any
  try {
    response = await fetch(url, init)
  } catch (err: any) {
    if (err?.name === "AbortError" || opts.signal?.aborted) {
      throw err
    }
    if (err?.name === "TimeoutError") {
      throw new PixivError(0, "请求超时，请检查网络后重试")
    }
    throw new PixivError(0, `网络错误：${err?.message ?? "未知错误"}`)
  }
  let data: Data | null = null
  try {
    data = await response.data()
  } catch {
    data = null
  }
  return { status: response.status, data }
}

export type QueryValue =
  | string
  | number
  | boolean
  | (string | number | boolean)[]
  | null
  | undefined
export type QueryParams = Record<string, QueryValue>

export function buildQueryString(query?: QueryParams): string {
  if (!query) return ""
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue
    if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item !== undefined && item !== null) {
          params.append(`${k}[${idx}]`, String(item))
        }
      })
    } else {
      params.append(k, String(v))
    }
  }
  return params.toString()
}

export async function apiGet<T = any>(
  path: string,
  query: QueryParams,
  accessToken: string | null
): Promise<T> {
  const params = buildQueryString(query)
  const baseUrl = getApiBaseUrl()
  const url = `${baseUrl}${path}${params ? `?${params}` : ""}`
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "GET", {
      headers: standardHeaders(accessToken),
      allowedOrigin: new URL(baseUrl).origin,
    })
    if (status >= 200 && status < 300) {
      if (!data) throw new PixivError(status, "空响应")
      return parseApiResponseJson<T>(data.toRawString(), status)
    }
    const message = await parseError(data)
    throw new PixivError(status, message || `请求失败（${status}）`)
  })
}

export async function apiPost<T = any>(
  path: string,
  form: Record<string, FormValue>,
  accessToken: string | null
): Promise<T> {
  const baseUrl = getApiBaseUrl()
  const url = `${baseUrl}${path}`
  const { status, data } = await rawRequest(url, "POST", {
    headers: {
      ...standardHeaders(accessToken),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: formBody(form),
    allowedOrigin: new URL(baseUrl).origin,
  })
  if (status >= 200 && status < 300) {
    if (!data) return null as T
    const text = data.toRawString() ?? ""
    if (!text.trim()) return null as T
    try {
      return JSON.parse(text) as T
    } catch {
      // Pixiv 的收藏写入接口可能返回空文本或非 JSON 成功体；
      // HTTP 2xx 已表示服务端接受，不能把响应解析失败误报为保存失败。
      return null as T
    }
  }
  const message = await parseError(data)
  throw new PixivError(status, message || `请求失败（${status}）`)
}

export async function apiGetAbsolute<T = any>(
  url: string,
  accessToken: string | null,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const baseUrl = getApiBaseUrl()
  const apiOrigin = new URL(baseUrl).origin
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "GET", {
      headers: { ...standardHeaders(accessToken), ...(extraHeaders ?? {}) },
      allowedOrigin: [apiOrigin, new URL(DEFAULT_API_BASE_URL).origin],
    })
    if (status >= 200 && status < 300) {
      if (!data) throw new PixivError(status, "空响应")
      return parseApiResponseJson<T>(data.toRawString(), status)
    }
    const message = await parseError(data)
    throw new PixivError(status, message || `请求失败（${status}）`)
  })
}

// OAuth token 端点
export async function oauthTokenRequest<T = any>(
  values: Record<string, string>
): Promise<T> {
  const oauthBase = getOauthBaseUrl()
  const url = `${oauthBase}/auth/token`
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "POST", {
      headers: {
        ...standardHeaders(),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formBody({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...values }),
      allowedOrigin: new URL(oauthBase).origin,
    })
    if (status >= 200 && status < 300) {
      if (!data) throw new PixivError(status, "空响应")
      const json = parseApiResponseJson<any>(data.toRawString(), status)
      // 兼容两种包装：{response: {...}} 或直接 {...}
      return (json?.response ?? json) as T
    }
    const message = await parseError(data)
    throw new PixivError(status, message || `登录失败（${status}）`)
  })
}

// 请求 App API 域内 HTML 文本（小说阅读器页面等），带认证头。
export async function apiGetText(
  url: string,
  accessToken: string | null,
  accept = "text/html",
  extraHeaders?: Record<string, string>
): Promise<string> {
  const baseUrl = getApiBaseUrl()
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "GET", {
      headers: {
        ...standardHeaders(accessToken),
        Accept: accept,
        ...(extraHeaders ?? {}),
      },
      allowedOrigin: [new URL(baseUrl).origin, new URL(DEFAULT_API_BASE_URL).origin],
    })
    if (status < 200 || status >= 300) {
      const message = await parseError(data)
      throw new PixivError(status, message || `请求失败（${status}）`)
    }
    return data?.toRawString() ?? ""
  })
}

// 请求公开网页文本，不携带 Pixiv Authorization，并限制首跳及重定向 Origin。
export async function apiGetPublicText(
  url: string,
  allowedOrigin: string | string[],
  accept = "text/html",
  extraHeaders?: Record<string, string>
): Promise<string> {
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "GET", {
      headers: {
        Accept: accept,
        ...(extraHeaders ?? {}),
      },
      allowedOrigin,
    })
    if (status < 200 || status >= 300) {
      const message = await parseError(data)
      throw new PixivError(status, message || `请求失败（${status}）`)
    }
    return data?.toRawString() ?? ""
  })
}

// 请求公开网页 JSON，不携带 Pixiv Authorization，并限制首跳及重定向 Origin。
export async function apiGetPublicJson<T = any>(
  url: string,
  allowedOrigin: string | string[],
  extraHeaders?: Record<string, string>
): Promise<T> {
  return withTransientRetry(async () => {
    const { status, data } = await rawRequest(url, "GET", {
      headers: {
        Accept: "application/json",
        "User-Agent": IMAGE_USER_AGENT,
        ...(extraHeaders ?? {}),
      },
      allowedOrigin,
    })
    if (status < 200 || status >= 300) {
      const message = await parseError(data)
      throw new PixivError(status, message || `请求失败（${status}）`)
    }
    if (!data) throw new PixivError(status, "空响应")
    return parseApiResponseJson<T>(data.toRawString(), status)
  })
}

// 向 Pixiv 网页版 AJAX 端点发送 JSON POST（依赖 Cookie + x-csrf-token，不携带 App Authorization）。
export async function apiPostWebJson<T = any>(
  url: string,
  payload: unknown,
  allowedOrigin: string | string[],
  extraHeaders?: Record<string, string>
): Promise<T> {
  const { status, data } = await rawRequest(url, "POST", {
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json; charset=utf-8",
      ...(extraHeaders ?? {}),
    },
    body: JSON.stringify(payload),
    allowedOrigin,
  })
  if (status < 200 || status >= 300) {
    const message = await parseError(data)
    throw new PixivError(status, message || `请求失败（${status}）`)
  }
  if (!data) return null as T
  const raw = data.toRawString() ?? ""
  if (!raw.trim()) return null as T
  const parsed = parseApiResponseJson<any>(raw, status)
  if (parsed && parsed.error === true) {
    throw new PixivError(status, String(parsed.message || "网页接口返回错误"))
  }
  return parsed as T
}

export function isAllowedImageDownloadURL(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== "https:") return false
    if (parsed.username !== "" || parsed.password !== "") return false
    const host = parsed.hostname.toLowerCase()

    // 拦截内网或私有/本地保留 IP
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.startsWith("192.168.") ||
      host.startsWith("10.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80")
    ) {
      return false
    }

    return true
  } catch {
    return false
  }
}

// 下载二进制（图片等），带 Referer 与 HTTPS 安全过滤；跳过 API 限速（图片 CDN 并发下载）
// 支持自动解析图片镜像源（如 i.pixiv.re），并在镜像源下载失败时静默回退至官方原始源重试
// 支持通过 AbortSignal 实现秒级中断掐断网络阻塞
export async function downloadBinary(
  url: string,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal
): Promise<Data | null> {
  if (signal?.aborted) {
    return null
  }
  const targetUrl = resolveImageUrl(url)
  if (!isAllowedImageDownloadURL(targetUrl)) {
    console.log("downloadBinary rejected insecure or non-HTTPS URL:", targetUrl.slice(0, 90))
    return null
  }

  try {
    const { status, data } = await rawRequest(targetUrl, "GET", {
      headers: { ...imageHeaders(targetUrl), ...(extraHeaders ?? {}) },
      timeout: 60,
      skipPace: true,
      signal,
    })
    if (status >= 200 && status < 300) {
      return data
    }
  } catch (err: any) {
    if (err?.name === "AbortError" || signal?.aborted) {
      return null
    }
  }

  if (signal?.aborted) {
    return null
  }

  // 容灾降级：若镜像源未成功且与原 URL 不同，尝试回退官方原源重试
  if (targetUrl !== url && isAllowedImageDownloadURL(url)) {
    try {
      const fallbackRes = await rawRequest(url, "GET", {
        headers: { ...imageHeaders(url), ...(extraHeaders ?? {}) },
        timeout: 45,
        skipPace: true,
        signal,
      })
      if (fallbackRes.status >= 200 && fallbackRes.status < 300 && fallbackRes.data) {
        return fallbackRes.data
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || signal?.aborted) {
        return null
      }
    }
  }

  if (!signal?.aborted) {
    console.log("image download failed:", targetUrl.slice(0, 90))
  }
  return null
}
