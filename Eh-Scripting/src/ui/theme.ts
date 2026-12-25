import type { Color, CommonViewProps, PresentationDetent, Shape } from "scripting"
import { adaptiveSheetDetents } from "../platform/capabilities"
import { getPreferredColorScheme, getSettings } from "../store/appStore"
import type {
  GalleryCategory,
  GalleryHost,
  ReadingMode,
  TagNamespace,
  TopBarEffect,
  ToplistsRange,
} from "../types"

// ---------------------------------------------------------------------------
// Design Tokens: Spacing, Radii, Shadows
// ---------------------------------------------------------------------------

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const

export const RADIUS = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const

type ShadowValue = NonNullable<CommonViewProps["shadow"]>

export const SHADOW_FLOAT: ShadowValue = {
  color: "#0000002E",
  radius: 8,
  y: 2,
}

export const SHADOW_CARD: ShadowValue = {
  color: "#00000014",
  radius: 14,
  y: 6,
}

export const SHADOW_TEXT: ShadowValue = {
  color: "rgba(0,0,0,0.35)",
  radius: 8,
  y: 2,
}

export function shadowAura(
  color: Color,
  radius: number = 8,
  y: number = 3
): ShadowValue {
  return { color, radius, x: 0, y }
}

// ---------------------------------------------------------------------------
// Exact EhPanda Category Colors (E-Hentai & ExHentai palettes)
// Extracted directly from EhPanda/App/Assets.xcassets/Category/Colors/
// ---------------------------------------------------------------------------

export const EHENTAI_CATEGORY_COLORS: Record<GalleryCategory, Color> = {
  Doujinshi: "#FC4F4F",
  Manga: "#E88C1A",
  "Artist CG": "#C7BF08",
  "Game CG": "#1A9417",
  Western: "#5BC13A",
  "Non-H": "#0F9EBC",
  "Image Set": "#2656AA",
  Cosplay: "#8700C1",
  "Asian Porn": "#B551A5",
  Misc: "#707070",
  Private: "#3A3A3C",
}

export const EXHENTAI_CATEGORY_COLORS: Record<GalleryCategory, Color> = {
  Doujinshi: "#9E2621",
  Manga: "#DB6B23",
  "Artist CG": "#D48F1C",
  "Game CG": "#617D63",
  Western: "#AA9E60",
  "Non-H": "#5EA8CE",
  "Image Set": "#335BA3",
  Cosplay: "#6B33A3",
  "Asian Porn": "#A33382",
  Misc: "#787878",
  Private: "#3A3A3C",
}

export function categoryColor(
  category: GalleryCategory,
  host: GalleryHost = getSettings().host
): Color {
  const palette =
    host === "exhentai" ? EXHENTAI_CATEGORY_COLORS : EHENTAI_CATEGORY_COLORS
  return palette[category] ?? palette.Misc
}

export const CATEGORY_LABELS_ZH: Record<GalleryCategory, string> = {
  Doujinshi: "同人志",
  Manga: "漫画",
  "Artist CG": "画师 CG",
  "Game CG": "游戏 CG",
  Western: "欧美",
  "Non-H": "无 H",
  "Image Set": "图集",
  Cosplay: "Cosplay",
  "Asian Porn": "亚洲写真",
  Misc: "其他",
  Private: "私有",
}

export function categoryLabel(
  category: GalleryCategory,
  localized: boolean = false
): string {
  return localized ? CATEGORY_LABELS_ZH[category] ?? category : category
}

// ---------------------------------------------------------------------------
// Tag Namespaces & Domain Labels
// ---------------------------------------------------------------------------

export const TAG_NAMESPACE_LABELS_ZH: Record<TagNamespace, string> = {
  reclass: "重分类",
  language: "语言",
  parody: "原作",
  character: "角色",
  group: "社团",
  artist: "画师",
  male: "男性",
  female: "女性",
  mixed: "混合",
  cosplayer: "Coser",
  other: "其他",
  location: "地点",
  temp: "临时",
}

export function tagNamespaceLabel(
  namespace: string,
  localized: boolean = true
): string {
  const key = namespace.trim().toLowerCase() as TagNamespace
  if (localized && key in TAG_NAMESPACE_LABELS_ZH) {
    return TAG_NAMESPACE_LABELS_ZH[key]
  }
  if (!key) return "Other"
  return key.charAt(0).toUpperCase() + key.slice(1)
}

export const TOPLISTS_LABELS_ZH: Record<ToplistsRange, string> = {
  yesterday: "昨日",
  pastMonth: "近一月",
  pastYear: "近一年",
  allTime: "总榜",
}

export const READING_MODE_LABELS_ZH: Record<ReadingMode, string> = {
  vertical: "竖向条漫",
  ltr: "单页从左到右",
  rtl: "单页从右到左",
  dualLtr: "双页从左到右",
  dualRtl: "双页从右到左",
}

export const STAR_GOLD_COLOR: Color = "#F5A623"
export const STAR_USER_RATED_COLOR: Color = "#2AC769"

// ---------------------------------------------------------------------------
// Liquid Glass Material System (aligned with Pix-Scripting glass.ts)
// ---------------------------------------------------------------------------

type GlassEffectValue = NonNullable<CommonViewProps["glassEffect"]>

export const DEFAULT_GLASS_TINT_COLOR = "#00C875"

export const GLASS_TINT_PRESETS: ReadonlyArray<{ name: string; hex: string }> = [
  { name: "熊猫绿", hex: "#00C875" },
  { name: "系统蓝", hex: "#007AFF" },
  { name: "绯红", hex: "#FF3B5C" },
  { name: "琥珀橙", hex: "#FF9500" },
  { name: "紫罗兰", hex: "#8E5AF7" },
  { name: "青碧", hex: "#00B4D8" },
]

function parseRGB(value: string): [number, number, number] | null {
  const text = (value ?? "").trim()
  const hex6 = /^#([0-9a-fA-F]{6})$/.exec(text)
  if (hex6) {
    const v = hex6[1]
    return [
      parseInt(v.slice(0, 2), 16),
      parseInt(v.slice(2, 4), 16),
      parseInt(v.slice(4, 6), 16),
    ]
  }
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(text)
  if (hex3) {
    const v = hex3[1]
    return [
      parseInt(v[0] + v[0], 16),
      parseInt(v[1] + v[1], 16),
      parseInt(v[2] + v[2], 16),
    ]
  }
  return null
}

/**
 * Formats an `rgba(r,g,b,a)` Color string without spaces (required by Scripting's Color type).
 */
export function tintRGBA(hexColor: string, strengthPercent: number): Color {
  const [r, g, b] =
    parseRGB(hexColor) ?? parseRGB(DEFAULT_GLASS_TINT_COLOR) ?? [0, 200, 117]
  const clamped = Math.max(0, Math.min(100, Number.isFinite(strengthPercent) ? strengthPercent : 0))
  const alpha = Math.round(clamped * 100) / 10000
  return `rgba(${r},${g},${b},${alpha})` as Color
}

let cachedGlassKey: string | null = null
let cachedGlassInstance: UIGlass | null = null

function resolveCurrentGlass(
  ignoreTint: boolean = false,
  forceInteractive?: boolean,
  variant: "regular" | "clear" = "regular"
): UIGlass | null {
  const settings = getSettings()
  const isTinted = settings.glassCustomTintEnabled === true && !ignoreTint
  const interactive = forceInteractive ?? settings.glassInteractive === true

  if (variant === "regular" && !isTinted && !interactive) {
    return null
  }

  const key = `${variant}|${
    isTinted ? `tint:${settings.glassTintColor}:${settings.glassTintStrength}` : "plain"
  }|${interactive ? "i" : "s"}`

  if (key === cachedGlassKey && cachedGlassInstance) {
    return cachedGlassInstance
  }

  let glass = variant === "clear" ? UIGlass.clear() : UIGlass.regular()
  if (isTinted) {
    glass = glass.tint(tintRGBA(settings.glassTintColor, settings.glassTintStrength))
  }
  glass = glass.interactive(interactive)

  cachedGlassKey = key
  cachedGlassInstance = glass
  return glass
}

/** Standard Liquid Glass surface for cards, containers, and panels */
export function ehGlass(shape: Shape): GlassEffectValue {
  const glass = resolveCurrentGlass(false)
  return glass ? { glass, shape } : shape
}

/** Boolean Liquid Glass shorthand */
export function ehGlassFlag(fallback: boolean = true): GlassEffectValue {
  return resolveCurrentGlass(false) ?? fallback
}

/** Neutral Liquid Glass without custom tint (e.g., overlays over full-bleed artwork) */
export function ehGlassNoTint(shape: Shape): GlassEffectValue {
  const glass = resolveCurrentGlass(true)
  return glass ? { glass, shape } : shape
}

/** Interactive Liquid Glass for buttons, pills, and floating controls */
export function ehInteractiveGlass(shape: Shape): GlassEffectValue {
  const glass = resolveCurrentGlass(false, true)
  return glass ? { glass, shape } : shape
}

/** Clear variant Liquid Glass for immersive reader HUD bars over manga pages */
export function ehClearGlass(shape: Shape, interactive: boolean = true): GlassEffectValue {
  const glass = resolveCurrentGlass(true, interactive, "clear")
  return glass ? { glass, shape } : shape
}

/** Active theme accent color */
export function ehAccentColor(fallback: Color = "#00C875"): Color {
  const settings = getSettings()
  if (settings.glassCustomTintEnabled && settings.glassTintColor) {
    return settings.glassTintColor as Color
  }
  return fallback
}

export function ehCustomTint(): Color | undefined {
  const settings = getSettings()
  if (settings.glassCustomTintEnabled && settings.glassTintColor) {
    return settings.glassTintColor as Color
  }
  return undefined
}

export function ehTintedGlass(hexColor: string, strengthPercent: number, shape: Shape, interactive: boolean = true): GlassEffectValue {
  const glass = UIGlass.regular()
    .tint(tintRGBA(hexColor, strengthPercent))
    .interactive(interactive)
  return { glass, shape }
}

// ---------------------------------------------------------------------------
// Unified Top Navigation Bar & Sheet Chrome
// ---------------------------------------------------------------------------

export const PAGE_TOOLBAR_BACKGROUND: Color = "clear"

export const PAGE_TOOLBAR_BACKGROUND_VISIBILITY: CommonViewProps["toolbarBackgroundVisibility"] =
  {
    visibility: "hidden",
    bars: ["navigationBar"],
  }

const TOP_BAR_EDGE_MAP = {
  system: "automatic",
  soft: "soft",
  tinted: "hard",
} as const

export function topBarScrollEdge(effect: TopBarEffect): {
  scrollEdgeEffectStyle: CommonViewProps["scrollEdgeEffectStyle"]
  scrollEdgeEffectHidden: CommonViewProps["scrollEdgeEffectHidden"]
} {
  if (effect === "clear") {
    return {
      scrollEdgeEffectStyle: undefined,
      scrollEdgeEffectHidden: { edges: "top", hidden: true },
    }
  }
  return {
    scrollEdgeEffectStyle: { style: TOP_BAR_EDGE_MAP[effect], edges: "top" },
    scrollEdgeEffectHidden: undefined,
  }
}

export function unifiedTopBar(): {
  toolbarBackground: CommonViewProps["toolbarBackground"]
  toolbarBackgroundVisibility: CommonViewProps["toolbarBackgroundVisibility"]
  scrollEdgeEffectStyle: CommonViewProps["scrollEdgeEffectStyle"]
  scrollEdgeEffectHidden: CommonViewProps["scrollEdgeEffectHidden"]
  preferredColorScheme?: CommonViewProps["preferredColorScheme"]
} {
  const settings = getSettings()
  return {
    toolbarBackground: PAGE_TOOLBAR_BACKGROUND,
    toolbarBackgroundVisibility: PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
    preferredColorScheme: getPreferredColorScheme(settings),
    ...topBarScrollEdge(settings.topBarEffect),
  }
}

export function sheetDetents(
  phoneDetents: PresentationDetent[] = ["medium", "large"]
): PresentationDetent[] {
  return adaptiveSheetDetents(phoneDetents)
}
