import type { Color, CommonViewProps } from "scripting"

/**
 * 全工程「阴影（投影）」唯一真源 —— 只保留 4 档 + 1 个彩色柔光函数，调档只改这里。
 * 与 glass.ts（材质）、pageChrome.ts（顶栏）同构：那边管材质与顶栏，这边管投影。
 *
 * 【四档判据】按「元素是否可点 / 是否承载信息」分，不按数值大小分：
 *   shadowFloat     一切能被手指按到的浮层：操作球、页码 / 系列胶囊、角标球、书签钮
 *   shadowCard      承载信息的内容卡片：插画 / 小说 / 特辑 / 系列 / 通知 / 列表容器（hero 大卡同档）
 *   shadowSelected  分栏选中态的主题色发光，必须与 2.5pt 描边环成对出现
 *   shadowText      叠在图片上的白色文字投影（品牌大字、登录副标题）
 *   shadowAura()    彩色柔光：色块 icon、AI 光晕、灵动岛胶囊（唯一允许出现彩色字面量的出口）
 *
 * 【用法】
 *   shadow={shadowFloat}
 *   shadow={isSelected ? shadowSelected : shadowCard}
 *   shadow={shadowAura("rgba(255, 179, 0, 0.3)", 8, 3)}
 *
 * 【不覆盖（已确认的例外）】
 *   - 导出产物：pixivisionExporter 的 HTML、epubExporter 的 EPUB 与 Canvas 封面 —— 对外渲染走纸面感
 *   - WebView 内文 CSS：玻璃阴影走下面的 WEB_GLASS_SHADOW 常量，插图阴影仍写在模板里
 *   - 系统自绘控件（TabView 底栏、buttonStyle="glass"、系统菜单）—— 无接口
 */

type ShadowValue = NonNullable<CommonViewProps["shadow"]>

/** 浮层（最常用）：所有可点球 / 胶囊 / 角标，原 #0000002E / r8 / y2 */
export const shadowFloat: ShadowValue = {
  color: "#0000002E",
  radius: 8,
  y: 2,
}

/** 内容卡片：原 #0000000F，hero 与普通卡统一 r18 / y8 */
export const shadowCard: ShadowValue = {
  color: "#0000000F",
  radius: 18,
  y: 8,
}

/** 分栏选中态：主题色发光，无偏移 */
export const shadowSelected: ShadowValue = {
  color: "accentColor",
  radius: 10,
  y: 0,
}

/** 白色文字投影：品牌大字与登录副标题 */
export const shadowText: ShadowValue = {
  color: "rgba(0, 0, 0, 0.32)",
  radius: 10,
  y: 3,
}

/** 彩色柔光：色块 icon / AI 光晕 / 灵动岛。radius 与 y 由调用方按元素尺寸给 */
export function shadowAura(
  color: Color,
  radius: number = 8,
  y: number = 3
): ShadowValue {
  return { color, radius, x: 0, y }
}

/** WebView 内「玻璃浮层」阴影（对应 .series-nav-*），亮 / 暗两套；数值沿用既有 CSS，不由四档推导 */
export const WEB_GLASS_SHADOW = {
  light:
    "0 4px 14px rgba(0, 0, 0, 0.08), inset 0 0.5px 0.5px rgba(255, 255, 255, 0.6)",
  dark:
    "0 4px 14px rgba(0, 0, 0, 0.28), inset 0 0.5px 0.5px rgba(255, 255, 255, 0.18)",
}
