const HIRAGANA_KATAKANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u30fc]/g
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g
const CJK_RE = /[\u4e00-\u9fff\u3005]/g
const LATIN_RE = /[A-Za-z\uff21-\uff3a\uff41-\uff5a]/g
const ALPHABETIC_CHAR_RE = /[\u3040-\u30ff\u3005\u4e00-\u9fff\uac00-\ud7afA-Za-z\uff21-\uff3a\uff41-\uff5a]/

export type DetectedLanguage = "ja" | "ko" | "en" | "zh" | undefined

/**
 * 结合 Apple 原生 NaturalLanguage 与字符分布推断源语言，
 * 避免系统翻译反复弹窗询问源语言，并避免中文同语种报错。
 */
export function detectLikelySourceLanguage(sample: string): DetectedLanguage {
  if (!sample) return undefined
  const kanaCount = (sample.match(HIRAGANA_KATAKANA_RE) || []).length
  const hangulCount = (sample.match(HANGUL_RE) || []).length
  const cjkCount = (sample.match(CJK_RE) || []).length
  const latinCount = (sample.match(LATIN_RE) || []).length

  if (kanaCount >= 1 && kanaCount + cjkCount >= latinCount) {
    return "ja"
  }
  if (hangulCount >= 1 && hangulCount >= latinCount) {
    return "ko"
  }

  try {
    if (typeof NaturalLanguage !== "undefined" && typeof NaturalLanguage.languageHypotheses === "function") {
      const hyps = NaturalLanguage.languageHypotheses(sample.slice(0, 2000), {
        maximumCount: 1,
        constraints: ["ja", "en", "ko", "zh-Hans", "zh-Hant"],
      })
      const top = Array.isArray(hyps) ? hyps[0] : undefined
      if (top && typeof top.confidence === "number" && top.confidence >= 0.5 && top.language) {
        const lang = String(top.language).toLowerCase()
        if (lang.startsWith("ja")) return "ja"
        if (lang.startsWith("ko")) return "ko"
        if (lang.startsWith("en")) return "en"
        if (lang.startsWith("zh")) return "zh"
      }
    }
  } catch {}

  if (latinCount >= 3 && latinCount > cjkCount * 2) {
    return "en"
  }
  if (cjkCount >= 2 && kanaCount === 0 && hangulCount === 0 && latinCount < 4) {
    return "zh"
  }
  return undefined
}

/**
 * 判断一段文本是否需要翻译（纯符号/空白/页码原样保留）
 */
export function needsTranslation(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return ALPHABETIC_CHAR_RE.test(trimmed)
}

export function isSystemTranslationAvailable(): boolean {
  return typeof Translation !== "undefined"
}

let rootTranslationHostSingleton: Translation | null = null

/**
 * 全局唯一 Translation 实例：挂载在 App 顶层 RootView 根容器上，全应用共用同一会话。
 */
export function getRootTranslationHost(): Translation | null {
  if (!isSystemTranslationAvailable()) return null
  if (!rootTranslationHostSingleton) {
    rootTranslationHostSingleton = new Translation()
  }
  return rootTranslationHostSingleton
}

function isDevicePreferredLanguageChinese(): boolean {
  try {
    const firstLang = (
      ((Device as any)?.preferredLanguages?.[0] as string | undefined) ||
      ((Device as any)?.systemLocales?.[0] as string | undefined) ||
      ""
    ).toLowerCase()
    return firstLang.startsWith("zh")
  } catch {
    return false
  }
}

/**
 * 调用 iOS 18+ 系统原生翻译（通过顶层单一 translationHost 批量调用 translateBatch）
 */
export async function translateTextsLocally(
  texts: string[],
  options?: {
    source?: string
    target?: string
    batchSize?: number
    onBatchProgress?: (done: number, total: number) => void
    isCancelled?: () => boolean
  }
): Promise<string[]> {
  if (texts.length === 0) return []
  if (!isSystemTranslationAvailable()) {
    throw new Error("当前系统版本不支持本地翻译（需要 iOS 18 或更高版本）")
  }

  const host = getRootTranslationHost() ?? Translation.shared
  const explicitTarget = options?.target
  const batchSize = Math.max(1, Math.min(120, options?.batchSize ?? 100))
  const combinedSample = texts.join("\n").slice(0, 6000)
  const detected = options?.source ?? detectLikelySourceLanguage(combinedSample)

  const targetIsChinese = explicitTarget
    ? explicitTarget.toLowerCase().startsWith("zh")
    : isDevicePreferredLanguageChinese()
  if (detected === "zh" && targetIsChinese) {
    return [...texts]
  }

  const translatableIndices: number[] = []
  const translatableTexts: string[] = []
  for (let i = 0; i < texts.length; i++) {
    if (needsTranslation(texts[i])) {
      translatableIndices.push(i)
      translatableTexts.push(texts[i])
    }
  }

  const output = [...texts]
  if (translatableTexts.length === 0) {
    return output
  }

  const total = translatableTexts.length
  for (let start = 0; start < total; start += batchSize) {
    if (options?.isCancelled?.()) {
      throw new Error("翻译已取消")
    }
    if (start > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 150)
      })
      if (options?.isCancelled?.()) {
        throw new Error("翻译已取消")
      }
    }
    const slice = translatableTexts.slice(start, start + batchSize)
    let translatedSlice: string[]
    try {
      translatedSlice = await host.translateBatch({
        texts: slice,
        ...(detected ? { source: detected } : {}),
        ...(explicitTarget ? { target: explicitTarget } : {}),
      })
    } catch (err: any) {
      console.error("[LocalTranslate] translateBatch error:", err?.message ?? err)
      throw err
    }
    for (let j = 0; j < slice.length; j++) {
      const origIndex = translatableIndices[start + j]
      const res = translatedSlice[j]
      if (typeof res === "string" && res.trim()) {
        output[origIndex] = res.trim()
      }
    }
    options?.onBatchProgress?.(Math.min(total, start + slice.length), total)
  }

  return output
}

export type NovelTranslationMode = "original" | "translated" | "bilingual"

export type NovelChunkTranslationEntry =
  | { kind: "text"; paragraphs: string[] }
  | { kind: "chapter"; title: string }

export type NovelChunkTranslationMap = Record<string, NovelChunkTranslationEntry>

/**
 * 清理单段小说中的 Pixiv 行内标记（保留汉字去掉假名注音、剥离加粗/斜体/着重号壳），
 * 供系统离线翻译引擎获得更准确的自然语句输入。
 */
export function stripPixivNovelMarkup(raw: string): string {
  if (!raw) return ""
  return raw
    .replace(/\[\[rb:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*[^\r\n\]]+?\]\]/gi, "$1")
    .replace(/\[\[emphasismark:\s*([^\r\n>]+?)(?:\s*(?:>|&gt;)[^\r\n\]]+?)?\]\]/gi, "$1")
    .replace(/\[\[jumpuri:\s*([^\r\n>]+?)\s*(?:>|&gt;)\s*[^\r\n\]]+?\]\]/gi, "$1")
    .replace(/(?:\[{1,2}|［{1,2})\s*[bBiI]\s*[:：]\s*([^\r\n\]］]+?)\s*(?:\]{1,2}|］{1,2})/g, "$1")
    .trim()
}
