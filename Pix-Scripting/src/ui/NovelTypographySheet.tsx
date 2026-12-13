import {
  Button,
  Device,
  Divider,
  HStack,
  Image,
  Menu,
  Picker,
  RoundedRectangle,
  ScrollView,
  Slider,
  Spacer,
  Text,
  useCallback,
  useEffect,
  useState,
  VStack,
  ZStack,
  type Color,
} from "scripting"
import { appGlass } from "./components/glass"
import { sheetDetents, sheetTopBar } from "./components/pageChrome"
import { SheetScaffold } from "./components/SheetScaffold"
import { isScriptingPro } from "../platform/pro"
import { triggerHaptic } from "../platform/haptics"
import { loadSettings } from "../store/settings"
import {
  clearCustomBgImage,
  DEFAULT_NOVEL_READER_SETTINGS,
  isPaperThemeDisablingAmbient,
  loadNovelReaderSettings,
  NOVEL_LINE_HEIGHT_PRESETS,
  NOVEL_PAPER_THEMES,
  NOVEL_TYPOGRAPHY_PRESETS,
  onNovelReaderSettingsChanged,
  saveCustomBgImage,
  saveNovelReaderSettings,
  snapLineHeightRatio,
  type NovelChapterStyle,
  type NovelContentWidth,
  type NovelCustomBgFit,
  type NovelCustomBgTone,
  type NovelEmptyLineMode,
  type NovelFontWeight,
  type NovelLayoutDirection,
  type NovelLetterSpacing,
  type NovelPageMargin,
  type NovelPaperThemeId,
  type NovelParagraphIndent,
  type NovelParagraphSpacing,
  type NovelReaderSettings,
  type NovelTextAlign,
  type NovelTypographyPreset,
} from "../store/novelReaderSettings"

const PRESET_ICON_COLORS: Record<string, Color> = {
  default: "systemBlue",
  book: "#B86B2B" as Color,
  bunko: "#2D8A6E" as Color,
  night: "systemIndigo",
}

const FONT_WEIGHT_OPTIONS: { id: NovelFontWeight; label: string }[] = [
  { id: "thin", label: "极细" },
  { id: "light", label: "细体" },
  { id: "regular", label: "常规" },
  { id: "medium", label: "中等" },
  { id: "semibold", label: "半粗" },
  { id: "bold", label: "加粗" },
]

function isPresetMatched(
  settings: NovelReaderSettings,
  preset: NovelTypographyPreset
): boolean {
  const p = preset.patch
  if (p.paperTheme !== undefined && settings.paperTheme !== p.paperTheme) return false
  if (p.layoutDirection !== undefined && settings.layoutDirection !== p.layoutDirection) return false
  if (p.fontId !== undefined && settings.fontId !== p.fontId) return false
  if (p.fontWeight !== undefined && settings.fontWeight !== p.fontWeight) return false
  if (p.paragraphIndent !== undefined && settings.paragraphIndent !== p.paragraphIndent) return false
  if (p.chapterStyle !== undefined && settings.chapterStyle !== p.chapterStyle) return false
  return true
}

function MenuPickerRow<T extends string>(props: {
  label: string
  value: T
  options: { value: T; label: string }[]
  menuTextColor: Color
  menuIconColor: Color
  onSelect: (val: T) => void
}) {
  const { label, value, options, menuTextColor, menuIconColor, onSelect } = props
  const currentLabel = options.find((opt) => opt.value === value)?.label ?? options[0]?.label ?? ""
  return (
    <HStack alignment="center" padding={{ horizontal: 16, vertical: 13 }} frame={{ maxWidth: "infinity" }}>
      <Text font="body">{label}</Text>
      <Spacer />
      <Menu
        label={
          <HStack spacing={4} alignment="center">
            <Text font="body" foregroundStyle={menuTextColor}>
              {currentLabel}
            </Text>
            <Image systemName="chevron.up.chevron.down" font="caption2" foregroundStyle={menuIconColor} />
          </HStack>
        }
      >
        <Picker
          title=""
          value={value}
          onChanged={(val: string) => {
            if (val !== value) {
              triggerHaptic("selection")
              onSelect(val as T)
            }
          }}
        >
          {options.map((opt) => (
            <Text key={opt.value} tag={opt.value}>
              {opt.label}
            </Text>
          ))}
        </Picker>
      </Menu>
    </HStack>
  )
}

export function NovelTypographySheet(props: {
  onClose?: () => void
  allowContentWidth?: boolean
}) {
  const { onClose, allowContentWidth = Device.isiPad } = props
  const [settings, setSettings] = useState<NovelReaderSettings>(() => loadNovelReaderSettings())
  const [isPickingFont, setIsPickingFont] = useState(false)
  const [isPickingBg, setIsPickingBg] = useState(false)
  const [fontError, setFontError] = useState<string | null>(null)
  const [bgError, setBgError] = useState<string | null>(null)

  useEffect(() => {
    return onNovelReaderSettingsChanged((updated) => {
      setSettings(updated)
    })
  }, [])

  const updateSetting = useCallback((partial: Partial<NovelReaderSettings>) => {
    const updated = saveNovelReaderSettings(partial)
    setSettings(updated)
  }, [])

  const applyCustomBgUIImage = useCallback(
    (img: UIImage) => {
      const saved = saveCustomBgImage(img)
      if (!saved) {
        setBgError("背景图保存失败，请重试")
        return
      }
      setBgError(null)
      const current = loadNovelReaderSettings()
      updateSetting({
        paperTheme: "custom_image",
        customBgFileName: saved.fileName,
        customBgVersion: current.customBgVersion + 1,
        customBgTone: saved.recommendedTone,
      })
      triggerHaptic("success")
    },
    [updateSetting]
  )

  const handlePickBgFromPhotos = useCallback(async () => {
    if (isPickingBg) return
    setIsPickingBg(true)
    setBgError(null)
    try {
      const picked = await Photos.pickPhotos(1)
      if (picked && picked.length > 0 && picked[0]) {
        applyCustomBgUIImage(picked[0])
      }
    } catch (e: any) {
      setBgError(`选取相册图片失败：${e?.message ?? "未知错误"}`)
    } finally {
      setIsPickingBg(false)
    }
  }, [isPickingBg, applyCustomBgUIImage])

  const handlePickBgFromFiles = useCallback(async () => {
    if (isPickingBg) return
    setIsPickingBg(true)
    setBgError(null)
    try {
      const files = await DocumentPicker.pickFiles({
        types: ["public.image"],
        allowsMultipleSelection: false,
      })
      const filePath = files?.[0]
      if (filePath) {
        const img = UIImage.fromFile(filePath)
        if (!img) {
          setBgError("无法读取所选图片文件")
        } else {
          applyCustomBgUIImage(img)
        }
      }
    } catch (e: any) {
      setBgError(`选取文件失败：${e?.message ?? "未知错误"}`)
    } finally {
      setIsPickingBg(false)
    }
  }, [isPickingBg, applyCustomBgUIImage])

  const handleClearCustomBg = useCallback(() => {
    triggerHaptic("warning")
    setBgError(null)
    const updated = clearCustomBgImage()
    setSettings(updated)
  }, [])

  const handlePickFont = useCallback(async () => {
    if (isPickingFont) return
    setIsPickingFont(true)
    setFontError(null)

    // 1. 检查 Scripting PRO 会员权限
    if (!isScriptingPro()) {
      setIsPickingFont(false)
      const msg = "从系统字体库选取自定义字体需要 Scripting PRO 会员，当前将使用系统默认字体。"
      try {
        if (typeof Dialog !== "undefined" && typeof Dialog.alert === "function") {
          await Dialog.alert({
            title: "需要 Scripting PRO",
            message: msg,
          })
          return
        }
      } catch {}
      setFontError("选取自定义字体需要 Scripting PRO 会员")
      return
    }

    // 2. PRO 用户调用系统字体选择器
    try {
      if (typeof FontPicker !== "undefined" && typeof FontPicker.pickFont === "function") {
        const picked = await FontPicker.pickFont()
        if (picked && picked.trim().length > 0) {
          updateSetting({
            fontId: "custom",
            customFontPostscriptName: picked.trim(),
          })
        }
      } else {
        setFontError("当前运行环境暂不支持系统字体选择器")
      }
    } catch (e: any) {
      console.log("FontPicker error:", e?.message ?? e)
    } finally {
      setIsPickingFont(false)
    }
  }, [isPickingFont, updateSetting])

  const handleReset = useCallback(() => {
    triggerHaptic("warning")
    const current = loadNovelReaderSettings()
    const updated = saveNovelReaderSettings({
      ...DEFAULT_NOVEL_READER_SETTINGS,
      // 保留已导入的背景图文件引用，仅回到默认通透主题
      customBgFileName: current.customBgFileName,
      customBgVersion: current.customBgVersion,
    })
    setSettings(updated)
  }, [])

  const generalSettings = loadSettings()
  const customTint =
    generalSettings.glassCustomTintEnabled && generalSettings.glassTintColor
      ? (generalSettings.glassTintColor as Color)
      : undefined
  const menuTextColor = (customTint ?? "secondaryLabel") as Color
  const menuIconColor = (customTint ?? "tertiaryLabel") as Color
  const accentColor = (customTint ?? "systemBlue") as Color

  const currentWeightLabel =
    FONT_WEIGHT_OPTIONS.find((item) => item.id === settings.fontWeight)?.label ?? "常规"
  const paperDisablesAmbient = isPaperThemeDisablingAmbient(settings)
  const isHorizontal = settings.layoutDirection === "horizontal"
  const isCustomBgTheme = settings.paperTheme === "custom_image"
  const hasCustomBg = Boolean(settings.customBgFileName)
  const hasCustomFont =
    settings.fontId === "custom" && Boolean(settings.customFontPostscriptName)

  return (
    <SheetScaffold detents={sheetDetents([0.6, "large"])} tint={customTint}>
      <ScrollView
        {...sheetTopBar()}
        navigationTitle="版式"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: onClose
            ? [
                <Button
                  title="关闭"
                  systemImage="xmark"
                  action={onClose}
                />,
              ]
            : undefined,
          topBarTrailing: [
            <Menu
              title="重置"
              systemImage="arrow.counterclockwise"
              primaryAction={() => {
                triggerHaptic("medium")
              }}
            >
              <Button
                title="重置为默认版式"
                role="destructive"
                systemImage="arrow.counterclockwise"
                action={handleReset}
              />
            </Menu>,
            onClose ? (
              <Button
                title="完成"
                systemImage="checkmark"
                fontWeight="bold"
                action={onClose}
              />
            ) : undefined,
          ].filter(Boolean) as any,
        }}
      >
        <VStack spacing={14} padding={{ horizontal: 8, top: 6, bottom: 32 }} frame={{ maxWidth: "infinity" }}>
          {/* 0. 一键版式预设（统一液态玻璃容器 + 单行 4 等分轻胶囊，一屏全览不滚动） */}
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={6} alignment="center" padding={{ horizontal: 4 }}>
              <Image systemName="square.grid.2x2" font="headline" foregroundStyle={accentColor} />
              <Text font="headline" fontWeight="bold">
                快捷预设
              </Text>
            </HStack>

            <HStack
              spacing={8}
              padding={{ horizontal: 10, vertical: 10 }}
              frame={{ maxWidth: "infinity" }}
              glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
              contentShape={{ type: "rect", cornerRadius: 14 }}
            >
              {NOVEL_TYPOGRAPHY_PRESETS.map((preset) => {
                const matched = isPresetMatched(settings, preset)
                const iconTint = matched
                  ? accentColor
                  : (PRESET_ICON_COLORS[preset.id] ?? "secondaryLabel")
                return (
                  <Button
                    key={preset.id}
                    buttonStyle="plain"
                    frame={{ maxWidth: "infinity" }}
                    action={() => {
                      triggerHaptic("selection")
                      updateSetting(preset.patch)
                    }}
                  >
                    <ZStack
                      alignment="center"
                      frame={{ maxWidth: "infinity", height: 74 }}
                    >
                      <RoundedRectangle
                        cornerRadius={11}
                        fill={
                          matched
                            ? ("secondarySystemFill" as Color)
                            : ("quaternarySystemFill" as Color)
                        }
                        stroke={
                          matched
                            ? {
                                shapeStyle: accentColor,
                                strokeStyle: { lineWidth: 1.5 },
                              }
                            : undefined
                        }
                        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                      />
                      <VStack
                        alignment="center"
                        spacing={5}
                        padding={{ horizontal: 4, vertical: 6 }}
                      >
                        <Image
                          systemName={preset.icon}
                          font="body"
                          fontWeight="medium"
                          foregroundStyle={iconTint}
                        />
                        <VStack alignment="center" spacing={1}>
                          <Text
                            font="caption"
                            fontWeight={matched ? "semibold" : "medium"}
                            foregroundStyle={matched ? accentColor : "label"}
                            lineLimit={1}
                          >
                            {preset.name.slice(0, 2)}
                          </Text>
                          {preset.name.length > 2 ? (
                            <Text
                              font="caption"
                              fontWeight={matched ? "semibold" : "medium"}
                              foregroundStyle={matched ? accentColor : "label"}
                              lineLimit={1}
                            >
                              {preset.name.slice(2)}
                            </Text>
                          ) : null}
                        </VStack>
                      </VStack>
                    </ZStack>
                  </Button>
                )
              })}
            </HStack>
          </VStack>

          {/* 1. 纸面主题与自定义背景（两行 4 列饱满圆角纸卡，不滚动） */}
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={6} alignment="center" padding={{ horizontal: 4 }} frame={{ maxWidth: "infinity" }}>
              <Image systemName="paintpalette" font="headline" foregroundStyle={accentColor} />
              <Text font="headline" fontWeight="bold">
                纸面主题
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle="secondaryLabel">
                {paperDisablesAmbient ? "已关闭正文环境光" : "跟随环境光与系统"}
              </Text>
            </HStack>

            <VStack
              spacing={0}
              glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
              contentShape={{ type: "rect", cornerRadius: 14 }}
              frame={{ maxWidth: "infinity" }}
            >
              <VStack spacing={12} padding={{ horizontal: 12, vertical: 14 }} frame={{ maxWidth: "infinity" }}>
                {[NOVEL_PAPER_THEMES.slice(0, 4), NOVEL_PAPER_THEMES.slice(4, 8)].map((row, rowIdx) => (
                  <HStack key={`paper-row-${rowIdx}`} spacing={8} frame={{ maxWidth: "infinity" }}>
                    {row.map((theme) => {
                      const selected = settings.paperTheme === theme.id
                      const isCustom = theme.id === "custom_image"
                      return (
                        <Button
                          key={theme.id}
                          buttonStyle="plain"
                          frame={{ maxWidth: "infinity" }}
                          action={() => {
                            triggerHaptic("selection")
                            updateSetting({ paperTheme: theme.id as NovelPaperThemeId })
                          }}
                        >
                          <VStack spacing={6} alignment="center" frame={{ maxWidth: "infinity" }}>
                            <ZStack
                              alignment="center"
                              frame={{ width: 68, height: 42 }}
                            >
                              <RoundedRectangle
                                cornerRadius={11}
                                fill={theme.swatchBg as Color}
                                stroke={{
                                  shapeStyle: selected
                                    ? accentColor
                                    : ("rgba(128, 128, 128, 0.24)" as Color),
                                  strokeStyle: { lineWidth: selected ? 2 : 0.75 },
                                }}
                                frame={{ width: 68, height: 42 }}
                              />
                              {isCustom ? (
                                <Image
                                  systemName={hasCustomBg ? "photo.fill" : "photo.badge.plus"}
                                  font="body"
                                  fontWeight="medium"
                                  foregroundStyle={selected ? accentColor : (theme.swatchText as Color)}
                                />
                              ) : (
                                <Text
                                  font="callout"
                                  fontWeight="semibold"
                                  foregroundStyle={theme.swatchText as Color}
                                >
                                  文
                                </Text>
                              )}
                            </ZStack>
                            <Text
                              font="caption2"
                              fontWeight={selected ? "semibold" : "regular"}
                              foregroundStyle={selected ? accentColor : "secondaryLabel"}
                              lineLimit={1}
                            >
                              {theme.name}
                            </Text>
                          </VStack>
                        </Button>
                      )
                    })}
                    {row.length < 4
                      ? Array.from({ length: 4 - row.length }).map((_, padIdx) => (
                          <VStack
                            key={`paper-pad-${rowIdx}-${padIdx}`}
                            frame={{ maxWidth: "infinity" }}
                          />
                        ))
                      : null}
                  </HStack>
                ))}
              </VStack>

              {isCustomBgTheme ? (
                <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
                  <Divider padding={{ leading: 16 }} />

                  {/* 选取背景图 */}
                  <HStack
                    alignment="center"
                    spacing={8}
                    padding={{ horizontal: 16, vertical: 12 }}
                    frame={{ maxWidth: "infinity" }}
                  >
                    <VStack alignment="leading" spacing={2}>
                      <Text font="body">背景图片</Text>
                      <Text font="caption2" foregroundStyle="secondaryLabel">
                        {hasCustomBg ? "已载入自定义背景" : "尚未选择背景图片"}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Button
                      buttonStyle="plain"
                      action={() => void handlePickBgFromPhotos()}
                    >
                      <HStack
                        spacing={4}
                        alignment="center"
                        padding={{ horizontal: 10, vertical: 6 }}
                        background="tertiarySystemFill"
                        clipShape={{ type: "capsule", style: "continuous" }}
                      >
                        <Image systemName="photo" font="caption" foregroundStyle={accentColor} />
                        <Text font="footnote" fontWeight="medium" foregroundStyle={accentColor}>
                          相册
                        </Text>
                      </HStack>
                    </Button>
                    <Button
                      buttonStyle="plain"
                      action={() => void handlePickBgFromFiles()}
                    >
                      <HStack
                        spacing={4}
                        alignment="center"
                        padding={{ horizontal: 10, vertical: 6 }}
                        background="tertiarySystemFill"
                        clipShape={{ type: "capsule", style: "continuous" }}
                      >
                        <Image systemName="folder" font="caption" foregroundStyle={accentColor} />
                        <Text font="footnote" fontWeight="medium" foregroundStyle={accentColor}>
                          文件
                        </Text>
                      </HStack>
                    </Button>
                    {hasCustomBg ? (
                      <Button buttonStyle="plain" action={handleClearCustomBg}>
                        <Image
                          systemName="trash"
                          font="footnote"
                          foregroundStyle="systemRed"
                          padding={{ horizontal: 4, vertical: 6 }}
                        />
                      </Button>
                    ) : null}
                  </HStack>

                  {bgError ? (
                    <Text font="caption2" foregroundStyle="systemRed" padding={{ horizontal: 16, bottom: 8 }}>
                      {bgError}
                    </Text>
                  ) : null}

                  <Divider padding={{ leading: 16 }} />

                  {/* 填充模式 */}
                  <MenuPickerRow<NovelCustomBgFit>
                    label="填充方式"
                    value={settings.customBgFit}
                    menuTextColor={menuTextColor}
                    menuIconColor={menuIconColor}
                    options={[
                      { value: "cover", label: "铺满" },
                      { value: "repeat", label: "平铺" },
                    ]}
                    onSelect={(val) => updateSetting({ customBgFit: val })}
                  />

                  <Divider padding={{ leading: 16 }} />

                  {/* 文字与遮罩色调 */}
                  <MenuPickerRow<NovelCustomBgTone>
                    label="文字与遮罩"
                    value={settings.customBgTone}
                    menuTextColor={menuTextColor}
                    menuIconColor={menuIconColor}
                    options={[
                      { value: "light", label: "浅底深字" },
                      { value: "dark", label: "深底浅字" },
                    ]}
                    onSelect={(val) => updateSetting({ customBgTone: val })}
                  />

                  <Divider padding={{ leading: 16 }} />

                  {/* 遮罩浓度 */}
                  <VStack spacing={6} padding={{ horizontal: 16, vertical: 11 }} frame={{ maxWidth: "infinity" }}>
                    <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
                      <Text font="body">遮罩浓度</Text>
                      <Spacer />
                      <Text font="body" foregroundStyle={menuTextColor}>
                        {Math.round(settings.customBgOverlayOpacity * 100)}%
                      </Text>
                    </HStack>
                    <Slider
                      min={0}
                      max={85}
                      step={5}
                      value={Math.round(settings.customBgOverlayOpacity * 100)}
                      onChanged={(val) =>
                        updateSetting({
                          customBgOverlayOpacity: Math.round(val) / 100,
                        })
                      }
                    />
                  </VStack>

                  <Divider padding={{ leading: 16 }} />

                  {/* 背景模糊 */}
                  <VStack spacing={6} padding={{ horizontal: 16, vertical: 11 }} frame={{ maxWidth: "infinity" }}>
                    <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
                      <Text font="body">背景模糊</Text>
                      <Spacer />
                      <Text font="body" foregroundStyle={menuTextColor}>
                        {settings.customBgBlur === 0 ? "关闭" : `${settings.customBgBlur} px`}
                      </Text>
                    </HStack>
                    <Slider
                      min={0}
                      max={20}
                      step={1}
                      value={settings.customBgBlur}
                      onChanged={(val) =>
                        updateSetting({ customBgBlur: Math.round(val) })
                      }
                    />
                  </VStack>
                </VStack>
              ) : null}
            </VStack>
          </VStack>

          {/* 2. 字体与字号 */}
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={6} alignment="center" padding={{ horizontal: 4 }}>
              <Text font="headline" fontWeight="bold" foregroundStyle={accentColor}>
                Aa
              </Text>
              <Text font="headline" fontWeight="bold">
                字体
              </Text>
            </HStack>

            <VStack
              spacing={0}
              glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
              contentShape={{ type: "rect", cornerRadius: 14 }}
              frame={{ maxWidth: "infinity" }}
            >
              {/* 字体（系统默认 / Pro 自定义字体选择器） */}
              <HStack alignment="center" spacing={6} padding={{ horizontal: 16, vertical: 13 }} frame={{ maxWidth: "infinity" }}>
                <HStack spacing={6} alignment="center">
                  <Text font="body">自定义字体</Text>
                  {!isScriptingPro() ? (
                    <HStack
                      padding={{ horizontal: 5, vertical: 1.5 }}
                      background="secondarySystemFill"
                      clipShape={{ type: "capsule", style: "continuous" }}
                    >
                      <Text
                        font="caption2"
                        fontWeight="bold"
                        foregroundStyle="systemOrange"
                      >
                        PRO
                      </Text>
                    </HStack>
                  ) : null}
                </HStack>
                <Spacer />
                <Button
                  buttonStyle="plain"
                  action={() => void handlePickFont()}
                >
                  <HStack spacing={4} alignment="center">
                    <Text font="body" foregroundStyle={menuTextColor} lineLimit={1}>
                      {hasCustomFont
                        ? settings.customFontPostscriptName!
                        : "系统默认"}
                    </Text>
                    <Image
                      systemName="chevron.right"
                      font="footnote"
                      foregroundStyle={menuIconColor}
                    />
                  </HStack>
                </Button>
                {hasCustomFont ? (
                  <Button
                    buttonStyle="plain"
                    action={() => {
                      triggerHaptic("selection")
                      updateSetting({
                        fontId: "system",
                        customFontPostscriptName: null,
                      })
                    }}
                  >
                    <Image
                      systemName="xmark.circle.fill"
                      font="subheadline"
                      foregroundStyle="tertiaryLabel"
                    />
                  </Button>
                ) : null}
              </HStack>

              {fontError ? (
                <Text font="caption2" foregroundStyle="systemRed" padding={{ horizontal: 16, bottom: 8 }}>
                  {fontError}
                </Text>
              ) : null}

              <Divider padding={{ leading: 16 }} />

              {/* 6 档字重 */}
              <HStack alignment="center" padding={{ horizontal: 16, vertical: 13 }} frame={{ maxWidth: "infinity" }}>
                <Text font="body">字重</Text>
                <Spacer />
                <Menu
                  label={
                    <HStack spacing={4} alignment="center">
                      <Text font="body" foregroundStyle={menuTextColor}>
                        {currentWeightLabel}
                      </Text>
                      <Image systemName="chevron.up.chevron.down" font="caption2" foregroundStyle={menuIconColor} />
                    </HStack>
                  }
                >
                  <Picker
                    title=""
                    value={settings.fontWeight}
                    onChanged={(val: string) =>
                      updateSetting({ fontWeight: val as NovelFontWeight })
                    }
                  >
                    {FONT_WEIGHT_OPTIONS.map((item) => (
                      <Text key={item.id} tag={item.id}>
                        {item.label}
                      </Text>
                    ))}
                  </Picker>
                </Menu>
              </HStack>

              <Divider padding={{ leading: 16 }} />

              {/* 字号 */}
              <VStack spacing={8} padding={{ horizontal: 16, vertical: 13 }} frame={{ maxWidth: "infinity" }}>
                <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
                  <Text font="body">字号</Text>
                  <Spacer />
                  <Text font="body" foregroundStyle={menuTextColor}>
                    {settings.fontSize} pt
                  </Text>
                </HStack>

                <HStack spacing={12} alignment="center" frame={{ maxWidth: "infinity" }}>
                  <Button
                    buttonStyle="plain"
                    action={() => {
                      const nextSize = Math.max(14, settings.fontSize - 1)
                      updateSetting({ fontSize: nextSize })
                    }}
                  >
                    <Text font="subheadline" fontWeight="bold" foregroundStyle={accentColor}>
                      A -
                    </Text>
                  </Button>

                  <Slider
                    min={14}
                    max={32}
                    step={1}
                    value={settings.fontSize}
                    onChanged={(val) => updateSetting({ fontSize: Math.round(val) })}
                  />

                  <Button
                    buttonStyle="plain"
                    action={() => {
                      const nextSize = Math.min(32, settings.fontSize + 1)
                      updateSetting({ fontSize: nextSize })
                    }}
                  >
                    <Text font="subheadline" fontWeight="bold" foregroundStyle={accentColor}>
                      A +
                    </Text>
                  </Button>
                </HStack>
              </VStack>
            </VStack>
          </VStack>

          {/* 3. 版面空间 */}
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={6} alignment="center" padding={{ horizontal: 4 }}>
              <Image systemName="rectangle.and.text.magnifyingglass" font="headline" foregroundStyle={accentColor} />
              <Text font="headline" fontWeight="bold">
                版面空间
              </Text>
            </HStack>

            <VStack
              spacing={0}
              glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
              contentShape={{ type: "rect", cornerRadius: 14 }}
              frame={{ maxWidth: "infinity" }}
            >
              {/* 方向 */}
              <MenuPickerRow<NovelLayoutDirection>
                label="排版方向"
                value={settings.layoutDirection}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "horizontal", label: "横排" },
                  { value: "vertical", label: "竖排" },
                ]}
                onSelect={(val) => updateSetting({ layoutDirection: val })}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 行距（预设档位） */}
              <MenuPickerRow<string>
                label="行距"
                value={String(snapLineHeightRatio(settings.lineHeightRatio))}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={NOVEL_LINE_HEIGHT_PRESETS.map((item) => ({
                  value: String(item.ratio),
                  label: item.label,
                }))}
                onSelect={(val) => {
                  const parsed = parseFloat(val)
                  if (isFinite(parsed)) {
                    updateSetting({ lineHeightRatio: parsed })
                  }
                }}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 段间距 */}
              <MenuPickerRow<NovelParagraphSpacing>
                label="段间距"
                value={settings.paragraphSpacing}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "tight", label: "极紧" },
                  { value: "compact", label: "紧凑" },
                  { value: "normal", label: "标准" },
                  { value: "loose", label: "宽松" },
                  { value: "wide", label: "超宽" },
                ]}
                onSelect={(val) => updateSetting({ paragraphSpacing: val })}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 字间距 */}
              <MenuPickerRow<NovelLetterSpacing>
                label="字间距"
                value={settings.letterSpacing}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "extra_tight", label: "极紧" },
                  { value: "tight", label: "紧凑" },
                  { value: "normal", label: "标准" },
                  { value: "wide", label: "宽松" },
                  { value: "extra_wide", label: "超宽" },
                ]}
                onSelect={(val) => updateSetting({ letterSpacing: val })}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 页边距 */}
              <MenuPickerRow<NovelPageMargin>
                label="页边距"
                value={settings.pageMargin}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "full", label: "极紧" },
                  { value: "narrow", label: "紧凑" },
                  { value: "normal", label: "标准" },
                  { value: "wide", label: "宽松" },
                  { value: "extra_wide", label: "超宽" },
                ]}
                onSelect={(val) => updateSetting({ pageMargin: val })}
              />

              {isHorizontal && allowContentWidth ? (
                <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
                  <Divider padding={{ leading: 16 }} />
                  <MenuPickerRow<NovelContentWidth>
                    label="大屏版心"
                    value={settings.contentWidth}
                    menuTextColor={menuTextColor}
                    menuIconColor={menuIconColor}
                    options={[
                      { value: "comfortable", label: "居中" },
                      { value: "full", label: "铺满" },
                    ]}
                    onSelect={(val) => updateSetting({ contentWidth: val })}
                  />
                </VStack>
              ) : null}
            </VStack>
          </VStack>

          {/* 4. 段落整理与章节装饰 */}
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={6} alignment="center" padding={{ horizontal: 4 }}>
              <Image systemName="text.alignleft" font="headline" foregroundStyle={accentColor} />
              <Text font="headline" fontWeight="bold">
                段落与装饰
              </Text>
            </HStack>

            <VStack
              spacing={0}
              glassEffect={appGlass({ type: "rect", cornerRadius: 14 })}
              contentShape={{ type: "rect", cornerRadius: 14 }}
              frame={{ maxWidth: "infinity" }}
            >
              {isHorizontal ? (
                <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
                  <MenuPickerRow<NovelTextAlign>
                    label="对齐方式"
                    value={settings.textAlign}
                    menuTextColor={menuTextColor}
                    menuIconColor={menuIconColor}
                    options={[
                      { value: "justify", label: "两端对齐" },
                      { value: "left", label: "靠左对齐" },
                    ]}
                    onSelect={(val) => updateSetting({ textAlign: val })}
                  />
                  <Divider padding={{ leading: 16 }} />
                </VStack>
              ) : null}

              {/* 首行缩进 */}
              <MenuPickerRow<NovelParagraphIndent>
                label="首行缩进"
                value={settings.paragraphIndent}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "none", label: "不缩进" },
                  { value: "one", label: "一字符" },
                  { value: "two", label: "两字符" },
                  { value: "four", label: "四字符" },
                ]}
                onSelect={(val) => updateSetting({ paragraphIndent: val })}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 多余空行 */}
              <MenuPickerRow<NovelEmptyLineMode>
                label="多余空行"
                value={settings.emptyLineMode}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "original", label: "保留" },
                  { value: "collapse", label: "合并" },
                ]}
                onSelect={(val) => updateSetting({ emptyLineMode: val })}
              />

              <Divider padding={{ leading: 16 }} />

              {/* 章节标题风格 */}
              <MenuPickerRow<NovelChapterStyle>
                label="章节样式"
                value={settings.chapterStyle}
                menuTextColor={menuTextColor}
                menuIconColor={menuIconColor}
                options={[
                  { value: "centered", label: "典雅居中" },
                  { value: "minimal", label: "极简留白" },
                  { value: "classic", label: "经典竖条" },
                ]}
                onSelect={(val) => updateSetting({ chapterStyle: val })}
              />
            </VStack>
          </VStack>
        </VStack>
      </ScrollView>
    </SheetScaffold>
  )
}

export default NovelTypographySheet
