import { migrateLocalToCloudIfNeeded, pixivNovelReaderDirectory } from "./dataDirectory"
import { recoverFile, writeTextSafely } from "./safeFile"
import { WEREAD_PAPER_YELLOW_DATA_URL } from "../assets/wereadPaperYellow"

export type NovelFontId = "system" | "custom"

export type NovelFontWeight =
  | "thin"
  | "light"
  | "regular"
  | "medium"
  | "semibold"
  | "bold"

export type NovelLineSpacingLevel = "compact" | "normal" | "loose"
export type NovelLayoutDirection = "horizontal" | "vertical"
export type NovelParagraphSpacing = "tight" | "compact" | "normal" | "loose" | "wide"
export type NovelLetterSpacing = "extra_tight" | "tight" | "normal" | "wide" | "extra_wide"
export type NovelPageMargin = "full" | "narrow" | "normal" | "wide" | "extra_wide"
export type NovelContentWidth = "comfortable" | "full"
export type NovelTextAlign = "justify" | "left"
export type NovelParagraphIndent = "none" | "one" | "two" | "four"
export type NovelEmptyLineMode = "original" | "collapse"
export type NovelChapterStyle = "classic" | "centered" | "minimal"

export type NovelPaperThemeId =
  | "default"
  | "warm_paper"
  | "parchment"
  | "weread_paper"
  | "sage_mist"
  | "charcoal"
  | "oled_black"
  | "custom_image"

export type NovelCustomBgFit = "cover" | "repeat"
export type NovelCustomBgTone = "light" | "dark"

export interface NovelReaderSettings {
  fontId: NovelFontId
  customFontPostscriptName: string | null
  fontWeight: NovelFontWeight
  fontSize: number // 14 ~ 32, 默认 17
  lineSpacingLevel: NovelLineSpacingLevel
  lineHeightRatio: number // 1.3 ~ 2.4, 默认 1.65
  layoutDirection: NovelLayoutDirection
  paragraphSpacing: NovelParagraphSpacing
  letterSpacing: NovelLetterSpacing
  pageMargin: NovelPageMargin
  contentWidth: NovelContentWidth
  textAlign: NovelTextAlign
  paragraphIndent: NovelParagraphIndent
  emptyLineMode: NovelEmptyLineMode
  chapterStyle: NovelChapterStyle
  paperTheme: NovelPaperThemeId
  customBgFileName: string | null
  customBgVersion: number
  customBgFit: NovelCustomBgFit
  customBgTone: NovelCustomBgTone
  customBgOverlayOpacity: number // 0 ~ 0.85, 默认 0.4
  customBgBlur: number // 0 ~ 20, 默认 0
}

export const DEFAULT_NOVEL_READER_SETTINGS: NovelReaderSettings = {
  fontId: "system",
  customFontPostscriptName: null,
  fontWeight: "regular",
  fontSize: 17,
  lineSpacingLevel: "normal",
  lineHeightRatio: 1.65,
  layoutDirection: "horizontal",
  paragraphSpacing: "normal",
  letterSpacing: "normal",
  pageMargin: "normal",
  contentWidth: "comfortable",
  textAlign: "justify",
  paragraphIndent: "none",
  emptyLineMode: "original",
  chapterStyle: "classic",
  paperTheme: "default",
  customBgFileName: null,
  customBgVersion: 0,
  customBgFit: "cover",
  customBgTone: "light",
  customBgOverlayOpacity: 0.4,
  customBgBlur: 0,
}

export interface NovelPaperThemeSpec {
  id: NovelPaperThemeId
  name: string
  swatchBg: string
  swatchText: string
  bg: string
  text: string
  secondary: string
  divider: string
  accent: string
  cardBg: string
  cardBorder: string
  colorScheme: "light" | "dark" | null
  builtinBgKey?: string
  builtinBgDataUrl?: string
}

export const NOVEL_PAPER_THEMES: NovelPaperThemeSpec[] = [
  {
    id: "default",
    name: "默认",
    swatchBg: "#F2F4F8",
    swatchText: "#1C1C1E",
    bg: "#FAFAFA",
    text: "#1C1C1E",
    secondary: "#8E8E93",
    divider: "rgba(128, 128, 128, 0.18)",
    accent: "#007AFF",
    cardBg: "rgba(255, 255, 255, 0.72)",
    cardBorder: "rgba(0, 0, 0, 0.04)",
    colorScheme: null,
  },
  {
    id: "warm_paper",
    name: "暖白纸本",
    swatchBg: "#F8F3E8",
    swatchText: "#2C241E",
    bg: "#F8F3E8",
    text: "#2C241E",
    secondary: "#7B6E60",
    divider: "rgba(92, 74, 52, 0.16)",
    accent: "#9C5B2B",
    cardBg: "rgba(255, 251, 242, 0.84)",
    cardBorder: "rgba(92, 74, 52, 0.10)",
    colorScheme: "light",
  },
  {
    id: "parchment",
    name: "复古羊皮",
    swatchBg: "#EFE4CC",
    swatchText: "#35291E",
    bg: "#EFE4CC",
    text: "#35291E",
    secondary: "#7C6850",
    divider: "rgba(104, 78, 44, 0.18)",
    accent: "#8F4F24",
    cardBg: "rgba(247, 239, 220, 0.84)",
    cardBorder: "rgba(104, 78, 44, 0.12)",
    colorScheme: "light",
  },
  {
    id: "weread_paper",
    name: "绿泡读书",
    swatchBg: "#F9E8CC",
    swatchText: "#3D3427",
    bg: "#F9E8CC",
    text: "#3D3427",
    secondary: "#806E55",
    divider: "rgba(96, 74, 44, 0.16)",
    accent: "#8E5528",
    cardBg: "rgba(252, 243, 224, 0.84)",
    cardBorder: "rgba(96, 74, 44, 0.12)",
    colorScheme: "light",
    builtinBgKey: "builtin:weread_paper_yellow",
    builtinBgDataUrl: WEREAD_PAPER_YELLOW_DATA_URL,
  },
  {
    id: "sage_mist",
    name: "柔雾青绿",
    swatchBg: "#E6EFE6",
    swatchText: "#1F2E24",
    bg: "#E6EFE6",
    text: "#1F2E24",
    secondary: "#5B7263",
    divider: "rgba(44, 86, 58, 0.15)",
    accent: "#2E7D52",
    cardBg: "rgba(240, 247, 240, 0.84)",
    cardBorder: "rgba(44, 86, 58, 0.10)",
    colorScheme: "light",
  },
  {
    id: "charcoal",
    name: "炭灰夜读",
    swatchBg: "#16161D",
    swatchText: "#D8DADF",
    bg: "#16161D",
    text: "#D8DADF",
    secondary: "#8E939E",
    divider: "rgba(255, 255, 255, 0.12)",
    accent: "#64A8FF",
    cardBg: "rgba(34, 34, 44, 0.84)",
    cardBorder: "rgba(255, 255, 255, 0.10)",
    colorScheme: "dark",
  },
  {
    id: "oled_black",
    name: "纯黑 OLED",
    swatchBg: "#000000",
    swatchText: "#C8C8CE",
    bg: "#000000",
    text: "#C8C8CE",
    secondary: "#7C7C82",
    divider: "rgba(255, 255, 255, 0.11)",
    accent: "#4DA2FF",
    cardBg: "rgba(24, 24, 26, 0.86)",
    cardBorder: "rgba(255, 255, 255, 0.10)",
    colorScheme: "dark",
  },
  {
    id: "custom_image",
    name: "自定义图片",
    swatchBg: "#DCE3EC",
    swatchText: "#2C3A4B",
    bg: "#F5F2EB",
    text: "#1F1D1A",
    secondary: "#666057",
    divider: "rgba(60, 52, 42, 0.16)",
    accent: "#007AFF",
    cardBg: "rgba(255, 255, 255, 0.78)",
    cardBorder: "rgba(0, 0, 0, 0.08)",
    colorScheme: "light",
  },
]

export interface NovelTypographyPreset {
  id: string
  name: string
  subtitle: string
  icon: string
  patch: Partial<NovelReaderSettings>
}

export const NOVEL_LINE_HEIGHT_PRESETS: { ratio: number; label: string }[] = [
  { ratio: 1.3, label: "极紧" },
  { ratio: 1.5, label: "紧凑" },
  { ratio: 1.65, label: "标准" },
  { ratio: 1.85, label: "宽松" },
  { ratio: 2.1, label: "超宽" },
]

export function snapLineHeightRatio(ratio: number): number {
  let best = NOVEL_LINE_HEIGHT_PRESETS[2].ratio
  let bestDiff = Infinity
  for (const item of NOVEL_LINE_HEIGHT_PRESETS) {
    const diff = Math.abs(ratio - item.ratio)
    if (diff < bestDiff) {
      bestDiff = diff
      best = item.ratio
    }
  }
  return best
}

export const NOVEL_TYPOGRAPHY_PRESETS: NovelTypographyPreset[] = [
  {
    id: "default",
    name: "默认通透",
    subtitle: "跟随环境光 · 均衡版式",
    icon: "circle.lefthalf.filled",
    patch: {
      paperTheme: "default",
      layoutDirection: "horizontal",
      fontWeight: "regular",
      fontSize: 17,
      lineHeightRatio: 1.65,
      lineSpacingLevel: "normal",
      paragraphSpacing: "normal",
      letterSpacing: "normal",
      pageMargin: "normal",
      textAlign: "justify",
      paragraphIndent: "none",
      emptyLineMode: "original",
      chapterStyle: "classic",
    },
  },
  {
    id: "book",
    name: "纸书精排",
    subtitle: "暖白纸 · 两字缩进 · 居中章",
    icon: "book.closed",
    patch: {
      paperTheme: "warm_paper",
      layoutDirection: "horizontal",
      fontWeight: "regular",
      fontSize: 18,
      lineHeightRatio: 1.85,
      lineSpacingLevel: "loose",
      paragraphSpacing: "compact",
      letterSpacing: "normal",
      pageMargin: "wide",
      textAlign: "justify",
      paragraphIndent: "two",
      emptyLineMode: "collapse",
      chapterStyle: "centered",
    },
  },
  {
    id: "bunko",
    name: "日式文库",
    subtitle: "羊皮纸 · 竖排直书",
    icon: "text.alignright",
    patch: {
      paperTheme: "parchment",
      layoutDirection: "vertical",
      fontWeight: "light",
      fontSize: 18,
      lineHeightRatio: 1.85,
      lineSpacingLevel: "loose",
      paragraphSpacing: "normal",
      letterSpacing: "wide",
      pageMargin: "normal",
      textAlign: "justify",
      paragraphIndent: "none",
      emptyLineMode: "collapse",
      chapterStyle: "minimal",
    },
  },
  {
    id: "night",
    name: "夜读护眼",
    subtitle: "炭灰底 · 细体左对齐",
    icon: "moon.stars",
    patch: {
      paperTheme: "charcoal",
      layoutDirection: "horizontal",
      fontWeight: "light",
      fontSize: 17,
      lineHeightRatio: 1.85,
      lineSpacingLevel: "loose",
      paragraphSpacing: "normal",
      letterSpacing: "normal",
      pageMargin: "normal",
      textAlign: "left",
      paragraphIndent: "none",
      emptyLineMode: "collapse",
      chapterStyle: "minimal",
    },
  },
]

export function isPaperThemeDisablingAmbient(settings: NovelReaderSettings): boolean {
  return settings.paperTheme !== "default"
}

export function resolvePaperThemePalette(settings: NovelReaderSettings): NovelPaperThemeSpec {
  if (settings.paperTheme === "custom_image") {
    if (settings.customBgTone === "dark") {
      return {
        id: "custom_image",
        name: "自定义图片",
        swatchBg: "#1A1B1E",
        swatchText: "#EAEAEF",
        bg: "#121316",
        text: "#EAEAEF",
        secondary: "#A5A8B2",
        divider: "rgba(255, 255, 255, 0.16)",
        accent: "#64A8FF",
        cardBg: "rgba(28, 30, 36, 0.76)",
        cardBorder: "rgba(255, 255, 255, 0.14)",
        colorScheme: "dark",
      }
    }
    return {
      id: "custom_image",
      name: "自定义图片",
      swatchBg: "#F5F2EB",
      swatchText: "#1F1D1A",
      bg: "#F5F2EB",
      text: "#1F1D1A",
      secondary: "#666057",
      divider: "rgba(60, 52, 42, 0.16)",
      accent: "#007AFF",
      cardBg: "rgba(255, 255, 255, 0.78)",
      cardBorder: "rgba(0, 0, 0, 0.08)",
      colorScheme: "light",
    }
  }
  return (
    NOVEL_PAPER_THEMES.find((t) => t.id === settings.paperTheme) ??
    NOVEL_PAPER_THEMES[0]
  )
}

export function resolvePaperThemeColorScheme(
  settings: NovelReaderSettings
): "light" | "dark" | null {
  if (!isPaperThemeDisablingAmbient(settings)) return null
  return resolvePaperThemePalette(settings).colorScheme
}

export function resolvePaperBackdropHex(settings: NovelReaderSettings): string | null {
  if (!isPaperThemeDisablingAmbient(settings)) return null
  return resolvePaperThemePalette(settings).bg
}

export function legacyLineSpacingToRatio(level: NovelLineSpacingLevel): number {
  switch (level) {
    case "compact":
      return 1.45
    case "loose":
      return 1.85
    case "normal":
    default:
      return 1.65
  }
}

export function ratioToLineSpacingLevel(ratio: number): NovelLineSpacingLevel {
  if (ratio <= 1.52) return "compact"
  if (ratio >= 1.8) return "loose"
  return "normal"
}

export function clampLineHeightRatio(ratio: number): number {
  const clamped = Math.max(1.3, Math.min(2.4, ratio))
  return Math.round(clamped * 100) / 100
}

function normalizeSettings(raw: Partial<NovelReaderSettings>): NovelReaderSettings {
  const merged: NovelReaderSettings = {
    ...DEFAULT_NOVEL_READER_SETTINGS,
    ...raw,
  }

  // 兼容旧存档：非 custom 一律收敛为系统默认
  if (merged.fontId !== "custom") {
    merged.fontId = "system"
  }

  // 兼容旧存档缩进取值（original / indent_all / indent_skip_dialogue → none / one / two / four）
  const rawIndent = raw.paragraphIndent as string | undefined
  if (rawIndent === "original") {
    merged.paragraphIndent = "none"
  } else if (rawIndent === "indent_all" || rawIndent === "indent_skip_dialogue") {
    merged.paragraphIndent = "two"
  } else if (
    merged.paragraphIndent !== "none" &&
    merged.paragraphIndent !== "one" &&
    merged.paragraphIndent !== "two" &&
    merged.paragraphIndent !== "four"
  ) {
    merged.paragraphIndent = "none"
  }

  // 旧存档兼容：无 lineHeightRatio 时按旧 lineSpacingLevel 推导，并吸附到预设档位
  if (typeof raw.lineHeightRatio !== "number" || !isFinite(raw.lineHeightRatio)) {
    merged.lineHeightRatio = snapLineHeightRatio(
      legacyLineSpacingToRatio(merged.lineSpacingLevel)
    )
  } else {
    merged.lineHeightRatio = snapLineHeightRatio(clampLineHeightRatio(raw.lineHeightRatio))
    merged.lineSpacingLevel = ratioToLineSpacingLevel(merged.lineHeightRatio)
  }

  merged.fontSize = Math.max(14, Math.min(32, Math.round(merged.fontSize || 17)))
  merged.customBgOverlayOpacity = Math.max(
    0,
    Math.min(0.85, Number(merged.customBgOverlayOpacity ?? 0.4))
  )
  merged.customBgBlur = Math.max(0, Math.min(20, Math.round(Number(merged.customBgBlur ?? 0))))

  return merged
}

const SETTINGS_FILE_NAME = "settings.json"
const CUSTOM_BG_FILE_NAME = "custom_bg.jpg"
const CUSTOM_BG_MAX_EDGE = 1920

function getSettingsPath(): string {
  return `${pixivNovelReaderDirectory()}/${SETTINGS_FILE_NAME}`
}

export function getCustomBgImagePath(fileName?: string | null): string | null {
  const target = (fileName || "").trim()
  if (!target) return null
  return `${pixivNovelReaderDirectory()}/${target}`
}

export async function prepareNovelReaderStorage(): Promise<void> {
  if (!FileManager.isiCloudEnabled) return
  const paths = [getSettingsPath(), getCustomBgImagePath(CUSTOM_BG_FILE_NAME)]
  for (const path of paths) {
    if (!path) continue
    migrateLocalToCloudIfNeeded(path)
    if (
      !FileManager.existsSync(path) ||
      !FileManager.isFileStoredIniCloud(path) ||
      FileManager.isiCloudFileDownloaded(path)
    ) {
      continue
    }
    try {
      await FileManager.downloadFileFromiCloud(path)
    } catch {
      // 忽略下载异常
    }
  }
}

let cachedSettings: NovelReaderSettings | null = null
const listeners = new Set<(settings: NovelReaderSettings) => void>()

export function onNovelReaderSettingsChanged(
  listener: (settings: NovelReaderSettings) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifySettingsChanged(settings: NovelReaderSettings) {
  for (const listener of listeners) {
    try {
      listener(settings)
    } catch {
      // 忽略单个监听器内部异常
    }
  }
}

export function loadNovelReaderSettings(): NovelReaderSettings {
  if (cachedSettings) {
    return cachedSettings
  }

  const path = getSettingsPath()
  migrateLocalToCloudIfNeeded(path)

  try {
    recoverFile(path)
    if (FileManager.existsSync(path)) {
      const raw = FileManager.readAsStringSync(path, "utf-8")
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<NovelReaderSettings>
        cachedSettings = normalizeSettings(parsed)
        return cachedSettings
      }
    }
  } catch {
    // 读取或解析失败，使用默认值
  }

  cachedSettings = { ...DEFAULT_NOVEL_READER_SETTINGS }
  return cachedSettings
}

let saveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleSettingsPersist(settings: NovelReaderSettings) {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
  }
  saveTimer = setTimeout(() => {
    saveTimer = null
    try {
      const path = getSettingsPath()
      writeTextSafely(path, JSON.stringify(settings, null, 2))
    } catch {
      // 写入异常不阻塞 UI
    }
  }, 150)
}

export function saveNovelReaderSettings(
  partial: Partial<NovelReaderSettings>
): NovelReaderSettings {
  const current = loadNovelReaderSettings()
  const nextRaw: Partial<NovelReaderSettings> = {
    ...current,
    ...partial,
  }
  if (typeof partial.lineHeightRatio === "number") {
    nextRaw.lineHeightRatio = clampLineHeightRatio(partial.lineHeightRatio)
    nextRaw.lineSpacingLevel = ratioToLineSpacingLevel(nextRaw.lineHeightRatio)
  } else if (partial.lineSpacingLevel && partial.lineHeightRatio === undefined) {
    nextRaw.lineHeightRatio = legacyLineSpacingToRatio(partial.lineSpacingLevel)
  }

  const updated = normalizeSettings(nextRaw)
  cachedSettings = updated
  scheduleSettingsPersist(updated)
  notifySettingsChanged(updated)
  return updated
}

/** 自定义背景图 data URL 内存缓存，避免重复读磁盘与 Base64 编码 */
let customBgDataUrlCache: { key: string; dataUrl: string | null } | null = null

export function loadCustomBgDataUrl(
  fileName: string | null,
  version: number
): string | null {
  if (!fileName) return null
  const cacheKey = `${fileName}|${version}`
  if (customBgDataUrlCache && customBgDataUrlCache.key === cacheKey) {
    return customBgDataUrlCache.dataUrl
  }
  const path = getCustomBgImagePath(fileName)
  if (!path) return null
  migrateLocalToCloudIfNeeded(path)
  try {
    if (!FileManager.existsSync(path)) {
      customBgDataUrlCache = { key: cacheKey, dataUrl: null }
      return null
    }
    const data = FileManager.readAsDataSync(path)
    if (!data) {
      customBgDataUrlCache = { key: cacheKey, dataUrl: null }
      return null
    }
    const lower = fileName.toLowerCase()
    const mime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg"
    const dataUrl = `data:${mime};base64,${data.toBase64String()}`
    customBgDataUrlCache = { key: cacheKey, dataUrl }
    return dataUrl
  } catch {
    return null
  }
}

/**
 * 将用户选取的 UIImage 压缩并保存到小说阅读目录，同时推导推荐的亮/暗文字方案
 */
export function saveCustomBgImage(
  image: UIImage
): { fileName: string; recommendedTone: NovelCustomBgTone } | null {
  try {
    const dir = pixivNovelReaderDirectory()
    if (!FileManager.existsSync(dir)) {
      FileManager.createDirectorySync(dir, true)
    }

    let outputImage = image
    const w = image.width
    const h = image.height
    if (w > CUSTOM_BG_MAX_EDGE || h > CUSTOM_BG_MAX_EDGE) {
      const scale = CUSTOM_BG_MAX_EDGE / Math.max(w, h)
      const targetW = Math.max(1, Math.round(w * scale))
      const targetH = Math.max(1, Math.round(h * scale))
      const resized = image.preparingThumbnail({ width: targetW, height: targetH })
      if (resized) {
        outputImage = resized
      }
    }

    const jpegData = outputImage.toJPEGData(0.84)
    if (!jpegData) return null

    const targetPath = `${dir}/${CUSTOM_BG_FILE_NAME}`
    FileManager.writeAsDataSync(targetPath, jpegData)
    customBgDataUrlCache = null

    // 使用原生 averageColor() 评估原图平均明暗，自动推导默认亮/暗文字遮罩方案
    let recommendedTone: NovelCustomBgTone = "light"
    try {
      const avg = outputImage.averageColor()
      if (avg) {
        const rawR = avg.red ?? 0
        const rawG = avg.green ?? 0
        const rawB = avg.blue ?? 0
        const scale = Math.max(rawR, rawG, rawB) > 1 ? 255 : 1
        const lum =
          0.2126 * (rawR / scale) +
          0.7152 * (rawG / scale) +
          0.0722 * (rawB / scale)
        if (lum < 0.48) {
          recommendedTone = "dark"
        }
      }
    } catch {
      // 测色失败回退默认亮底方案
    }

    return { fileName: CUSTOM_BG_FILE_NAME, recommendedTone }
  } catch {
    return null
  }
}

export function clearCustomBgImage(): NovelReaderSettings {
  const current = loadNovelReaderSettings()
  const path = getCustomBgImagePath(current.customBgFileName)
  if (path) {
    try {
      if (FileManager.existsSync(path)) {
        FileManager.removeSync(path)
      }
    } catch {
      // 忽略删除异常
    }
  }
  customBgDataUrlCache = null
  return saveNovelReaderSettings({
    customBgFileName: null,
    customBgVersion: current.customBgVersion + 1,
    paperTheme: current.paperTheme === "custom_image" ? "default" : current.paperTheme,
  })
}

/**
 * 根据字体 ID 和 PostScript 名字解析系统 Font
 */
export function resolveFontName(
  fontId: NovelFontId,
  customPostscriptName: string | null
): string | undefined {
  if (fontId === "custom" && customPostscriptName && customPostscriptName.trim().length > 0) {
    return customPostscriptName.trim()
  }
  return undefined // 使用系统默认字体
}

/**
 * 根据字号与行距级别计算像素行间距（保留给旧调用方兼容）
 */
export function calculateLineSpacing(fontSize: number, level: NovelLineSpacingLevel): number {
  switch (level) {
    case "compact":
      return Math.round(fontSize * 0.45)
    case "loose":
      return Math.round(fontSize * 0.85)
    case "normal":
    default:
      return Math.round(fontSize * 0.65)
  }
}
