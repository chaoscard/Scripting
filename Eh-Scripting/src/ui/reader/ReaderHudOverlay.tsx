import {
  Button,
  Device,
  GlassEffectContainer,
  HStack,
  Image,
  Menu,
  RoundedRectangle,
  ScrollView,
  Slider,
  Text,
  VStack,
  ZStack,
  useEffect,
  useState,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import type { GalleryPreviewItem, ReadingMode } from "../../types"
import { RemoteCoverImage } from "../components"
import {
  ehAccentColor,
  ehGlassNoTint,
  ehInteractiveGlass,
  RADIUS,
  SHADOW_FLOAT,
  SPACING,
} from "../theme"

export interface ReaderHudOverlayProps {
  visible: boolean
  title: string
  currentPage: number
  totalPages: number
  readingMode: ReadingMode
  previews: GalleryPreviewItem[]
  showCornerIndicator: boolean
  onBack: () => void
  onJumpToPage: (page: number) => void
  onChangeMode: (mode: ReadingMode) => void
  onOpenSettings: () => void
  onReloadCurrent: () => void
  onRetryAllFailed: () => void
}

const QUICK_MODES: ReadonlyArray<{ mode: ReadingMode; label: string; icon: string }> = [
  { mode: "vertical", label: "竖向", icon: "arrow.up.and.down" },
  { mode: "ltr", label: "左→右", icon: "arrow.right" },
  { mode: "rtl", label: "右→左", icon: "arrow.left" },
  { mode: "dualRtl", label: "双页", icon: "book.pages" },
]

export function ReaderHudOverlay(props: ReaderHudOverlayProps) {
  const {
    visible,
    title,
    currentPage,
    totalPages,
    readingMode,
    previews,
    showCornerIndicator,
    onBack,
    onJumpToPage,
    onChangeMode,
    onOpenSettings,
    onReloadCurrent,
    onRetryAllFailed,
  } = props

  const [sliderDraft, setSliderDraft] = useState(currentPage)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [showThumbStrip, setShowThumbStrip] = useState(false)

  useEffect(() => {
    if (!isScrubbing) {
      setSliderDraft(currentPage)
    }
  }, [currentPage, isScrubbing])

  const isReversedSlider = readingMode === "rtl" || readingMode === "dualRtl"
  const safeTotal = Math.max(1, totalPages)
  const displayedPage = isScrubbing ? Math.round(sliderDraft) : currentPage
  const accent = ehAccentColor()
  const topInset = Device.isiPad ? 22 : 56
  const bottomInset = Device.isiPad ? 22 : 30

  const modeShortLabel =
    readingMode === "vertical"
      ? "竖向条漫"
      : readingMode === "ltr"
        ? "单页 LTR"
        : readingMode === "rtl"
          ? "单页 RTL"
          : readingMode === "dualLtr"
            ? "双页 LTR"
            : "双页 RTL"

  // Map RTL slider values smoothly so dragging right-to-left goes forward in manga
  const sliderVisualValue = isReversedSlider
    ? safeTotal + 1 - sliderDraft
    : sliderDraft

  const handleSliderChange = (rawVal: number) => {
    const mapped = isReversedSlider ? safeTotal + 1 - rawVal : rawVal
    const clamped = Math.max(1, Math.min(safeTotal, Math.round(mapped)))
    setSliderDraft(clamped)
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
    >
      {/* Subtle corner page indicator when HUD is hidden */}
      {!visible && showCornerIndicator ? (
        <VStack
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottomTrailing" }}
          padding={{ bottom: bottomInset, trailing: 14 }}
          allowsHitTesting={false}
        >
          <Text
            font="caption2"
            fontWeight="semibold"
            foregroundStyle="rgba(255,255,255,0.88)"
            monospacedDigit={true}
            padding={{ horizontal: 9, vertical: 4 }}
            background={{
              style: "rgba(0,0,0,0.48)",
              shape: "capsule",
            }}
          >
            {`${currentPage} / ${safeTotal}`}
          </Text>
        </VStack>
      ) : null}

      {/* Floating Top Bar */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
        ignoresSafeArea={true}
        opacity={visible ? 1 : 0}
        offset={{ x: 0, y: visible ? 0 : -16 }}
        allowsHitTesting={visible}
        animation={{ animation: Animation.smooth({ duration: 0.22 }), value: visible }}
      >
        <GlassEffectContainer spacing={8}>
          <HStack
            alignment="center"
            spacing={10}
            frame={{ maxWidth: "infinity" }}
            padding={{ top: topInset, horizontal: 14 }}
          >
            {/* Back / Close button */}
            <Button
              buttonStyle="plain"
              action={() => {
                triggerHaptic("light")
                onBack()
              }}
            >
              <ZStack
                frame={{ width: 42, height: 42 }}
                background={{ style: "rgba(18,18,22,0.55)", shape: "circle" }}
                glassEffect={ehGlassNoTint("circle")}
                shadow={SHADOW_FLOAT}
              >
                <Image
                  systemName="xmark"
                  font="body"
                  fontWeight="semibold"
                  foregroundStyle="label"
                />
              </ZStack>
            </Button>

            {/* Center gallery title & page indicator capsule */}
            <HStack
              spacing={8}
              alignment="center"
              padding={{ horizontal: 14, vertical: 8 }}
              frame={{ maxWidth: "infinity" }}
              background={{ style: "rgba(18,18,22,0.55)", shape: "capsule" }}
              glassEffect={ehGlassNoTint("capsule")}
              shadow={SHADOW_FLOAT}
            >
              <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text
                  font="footnote"
                  fontWeight="semibold"
                  foregroundStyle="label"
                  lineLimit={1}
                >
                  {title}
                </Text>
                <Text
                  font="caption2"
                  foregroundStyle="secondaryLabel"
                  monospacedDigit={true}
                  lineLimit={1}
                >
                  {`${displayedPage} / ${safeTotal} · ${modeShortLabel}`}
                </Text>
              </VStack>
            </HStack>

            {/* Reload menu + Settings gear */}
            <HStack
              spacing={0}
              alignment="center"
              background={{ style: "rgba(18,18,22,0.55)", shape: "capsule" }}
              glassEffect={ehGlassNoTint("capsule")}
              shadow={SHADOW_FLOAT}
            >
              <Menu
                label={
                  <ZStack frame={{ width: 40, height: 42 }} contentShape="rect">
                    <Image
                      systemName="arrow.clockwise"
                      font="subheadline"
                      fontWeight="semibold"
                      foregroundStyle="label"
                    />
                  </ZStack>
                }
              >
                <Button
                  title={`换源重载第 ${currentPage} 页（nl）`}
                  systemImage="arrow.triangle.2.circlepath"
                  action={() => {
                    triggerHaptic("light")
                    onReloadCurrent()
                  }}
                />
                <Button
                  title="重试全部失败页"
                  systemImage="exclamationmark.arrow.trianglehead.2.clockwise.rotate.90"
                  action={() => {
                    triggerHaptic("light")
                    onRetryAllFailed()
                  }}
                />
              </Menu>

              <Button
                buttonStyle="plain"
                action={() => {
                  triggerHaptic("light")
                  onOpenSettings()
                }}
              >
                <ZStack frame={{ width: 40, height: 42 }} contentShape="rect">
                  <Image
                    systemName="slider.horizontal.3"
                    font="subheadline"
                    fontWeight="semibold"
                    foregroundStyle="label"
                  />
                </ZStack>
              </Button>
            </HStack>
          </HStack>
        </GlassEffectContainer>
      </VStack>

      {/* Floating Bottom Liquid Glass Dock */}
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}
        ignoresSafeArea={true}
        opacity={visible ? 1 : 0}
        offset={{ x: 0, y: visible ? 0 : 24 }}
        allowsHitTesting={visible}
        animation={{ animation: Animation.smooth({ duration: 0.22 }), value: visible }}
      >
        <VStack
          padding={{ bottom: bottomInset, horizontal: 14 }}
          frame={{ maxWidth: Device.isiPad ? 580 : "infinity" }}
        >
        <VStack
          spacing={SPACING.sm}
          padding={{ horizontal: 14, vertical: 12 }}
          frame={{ maxWidth: "infinity" }}
          background={{
            style: "rgba(18,18,22,0.72)",
            shape: { type: "rect", cornerRadius: RADIUS.xl },
          }}
          glassEffect={ehGlassNoTint({ type: "rect", cornerRadius: RADIUS.xl })}
          shadow={SHADOW_FLOAT}
        >
          {/* Optional Thumbnail Quick-Jump Strip */}
          {showThumbStrip && previews.length > 0 ? (
            <ScrollView axes="horizontal" scrollIndicator="hidden">
              <HStack spacing={8} alignment="center" padding={{ vertical: 2 }}>
                {previews.map((item) => {
                  const isCurrent = item.pageIndex === displayedPage
                  const spriteCrop =
                    item.isSpriteSheet &&
                    item.spriteWidth != null &&
                    item.spriteHeight != null
                      ? {
                          x: item.spriteOffsetX ?? 0,
                          y: item.spriteOffsetY ?? 0,
                          width: item.spriteWidth,
                          height: item.spriteHeight,
                        }
                      : null

                  return (
                    <VStack
                      key={`hud-thumb-${item.pageIndex}`}
                      alignment="center"
                      spacing={3}
                      onTapGesture={() => {
                        triggerHaptic("selection")
                        onJumpToPage(item.pageIndex)
                      }}
                    >
                      <ZStack
                        frame={{ width: 46, height: 64 }}
                        overlay={
                          isCurrent
                            ? {
                                content: (
                                  <RoundedRectangle
                                    cornerRadius={7}
                                    stroke={{
                                      shapeStyle: accent,
                                      strokeStyle: { lineWidth: 2 },
                                    }}
                                    frame={{ width: 46, height: 64 }}
                                  />
                                ),
                                alignment: "center",
                              }
                            : undefined
                        }
                        opacity={isCurrent ? 1 : 0.72}
                      >
                        <RemoteCoverImage
                          url={item.thumbUrl}
                          aspectRatioValue={46 / 64}
                          cornerRadius={7}
                          contentMode="fill"
                          spriteCrop={spriteCrop}
                          frame={{ width: 46, height: 64 }}
                        />
                      </ZStack>
                      <Text
                        font="caption2"
                        fontWeight={isCurrent ? "bold" : "regular"}
                        foregroundStyle={isCurrent ? accent : "secondaryLabel"}
                        monospacedDigit={true}
                      >
                        {item.pageIndex}
                      </Text>
                    </VStack>
                  )
                })}
              </HStack>
            </ScrollView>
          ) : null}

          {/* Page Scrubber Slider Row */}
          {safeTotal > 1 ? (
            <HStack spacing={10} alignment="center">
              <Text
                font="caption"
                fontWeight="semibold"
                foregroundStyle="label"
                monospacedDigit={true}
                frame={{ minWidth: 28, alignment: "center" }}
              >
                {isReversedSlider ? safeTotal : 1}
              </Text>

              <Slider
                min={1}
                max={safeTotal}
                step={1}
                tint={accent}
                value={sliderVisualValue}
                onChanged={handleSliderChange}
                onEditingChanged={(editing) => {
                  setIsScrubbing(editing)
                  if (!editing) {
                    const target = Math.max(1, Math.min(safeTotal, Math.round(sliderDraft)))
                    if (target !== currentPage) {
                      triggerHaptic("selection")
                      onJumpToPage(target)
                    }
                  }
                }}
              />

              <Text
                font="caption"
                fontWeight="semibold"
                foregroundStyle="label"
                monospacedDigit={true}
                frame={{ minWidth: 28, alignment: "center" }}
              >
                {isReversedSlider ? 1 : safeTotal}
              </Text>
            </HStack>
          ) : null}

          {/* Mode Quick-Switch Pills + Thumbnail Strip Toggle */}
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={8} alignment="center">
              {QUICK_MODES.map((item) => {
                const isSelected =
                  item.mode === readingMode ||
                  (item.mode === "dualRtl" && readingMode === "dualLtr")
                return (
                  <Button
                    key={`qmode-${item.mode}`}
                    buttonStyle="plain"
                    fixedSize={{ horizontal: true, vertical: false }}
                    action={() => {
                      triggerHaptic("selection")
                      onChangeMode(item.mode)
                    }}
                  >
                    <HStack
                      spacing={4}
                      alignment="center"
                      padding={{ horizontal: 10, vertical: 6 }}
                      background={
                        isSelected
                          ? { style: accent, shape: "capsule" }
                          : { style: "rgba(255,255,255,0.12)", shape: "capsule" }
                      }
                      glassEffect={isSelected ? undefined : ehInteractiveGlass("capsule")}
                      fixedSize={{ horizontal: true, vertical: false }}
                    >
                      <Image
                        systemName={item.icon}
                        font="caption2"
                        fontWeight="semibold"
                        foregroundStyle={isSelected ? "#FFFFFF" : "label"}
                      />
                      <Text
                        font="caption"
                        fontWeight="semibold"
                        foregroundStyle={isSelected ? "#FFFFFF" : "label"}
                        lineLimit={1}
                        fixedSize={{ horizontal: true, vertical: false }}
                      >
                        {item.label}
                      </Text>
                    </HStack>
                  </Button>
                )
              })}

              {previews.length > 0 ? (
                <Button
                  buttonStyle="plain"
                  fixedSize={{ horizontal: true, vertical: false }}
                  action={() => {
                    triggerHaptic("selection")
                    setShowThumbStrip((prev) => !prev)
                  }}
                >
                  <HStack
                    spacing={4}
                    alignment="center"
                    padding={{ horizontal: 10, vertical: 6 }}
                    background={{
                      style: showThumbStrip ? accent : "rgba(255,255,255,0.12)",
                      shape: "capsule",
                    }}
                    glassEffect={showThumbStrip ? undefined : ehInteractiveGlass("capsule")}
                    fixedSize={{ horizontal: true, vertical: false }}
                  >
                    <Image
                      systemName={showThumbStrip ? "photo.stack.fill" : "photo.stack"}
                      font="caption2"
                      fontWeight="semibold"
                      foregroundStyle={showThumbStrip ? "#FFFFFF" : "label"}
                    />
                    <Text
                      font="caption"
                      fontWeight="semibold"
                      foregroundStyle={showThumbStrip ? "#FFFFFF" : "label"}
                      lineLimit={1}
                      fixedSize={{ horizontal: true, vertical: false }}
                    >
                      预览
                    </Text>
                  </HStack>
                </Button>
              ) : null}
            </HStack>
          </ScrollView>
        </VStack>
        </VStack>
      </VStack>
    </ZStack>
  )
}
