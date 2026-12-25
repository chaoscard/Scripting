import {
  Button,
  Form,
  HStack,
  Image,
  NavigationStack,
  Picker,
  Section,
  Spacer,
  Text,
  Toggle,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { useSettings } from "../../store/appStore"
import type { ReadingMode } from "../../types"
import { READING_MODE_LABELS_ZH, sheetDetents } from "../theme"

export interface ReaderSettingsSheetProps {
  galleryUrl: string
  onReloadCurrentPage: () => void
  onRetryFailedPages: () => void
  onClose: () => void
}

const READING_MODES: readonly ReadingMode[] = [
  "vertical",
  "ltr",
  "rtl",
  "dualLtr",
  "dualRtl",
]

const SPACING_OPTIONS = [0, 4, 8, 12, 16, 20]
const PREFETCH_OPTIONS = [2, 4, 6, 8, 12]

export function ReaderSettingsSheet(props: ReaderSettingsSheetProps) {
  const { galleryUrl, onReloadCurrentPage, onRetryFailedPages, onClose } = props
  const [settings, patchSettings] = useSettings()
  const isDualMode =
    settings.readingMode === "dualLtr" || settings.readingMode === "dualRtl"

  return (
    <NavigationStack>
      <Form
        navigationTitle="阅读设置"
        navigationBarTitleDisplayMode="inline"
        presentationDetents={sheetDetents(["medium", "large"])}
        presentationDragIndicator="visible"
        toolbar={{
          topBarTrailing: <Button title="完成" action={onClose} />,
        }}
      >
        <Section header={<Text>翻页与排版</Text>}>
          <Picker
            title="阅读模式"
            pickerStyle="menu"
            value={settings.readingMode}
            onChanged={(mode: string) => {
              triggerHaptic("selection")
              patchSettings({ readingMode: mode as ReadingMode })
            }}
          >
            {READING_MODES.map((m) => (
              <Text key={m} tag={m}>
                {READING_MODE_LABELS_ZH[m]}
              </Text>
            ))}
          </Picker>

          {isDualMode ? (
            <Toggle
              title="封面单独显示（双页模式）"
              value={settings.dualPageExceptCover}
              onChanged={(val) => {
                triggerHaptic("selection")
                patchSettings({ dualPageExceptCover: val })
              }}
            />
          ) : null}

          {settings.readingMode === "vertical" ? (
            <Picker
              title="竖向页间距"
              pickerStyle="menu"
              value={settings.readerContentSpacing}
              onChanged={(val: number) => {
                triggerHaptic("selection")
                patchSettings({ readerContentSpacing: val })
              }}
            >
              {SPACING_OPTIONS.map((pt) => (
                <Text key={`sp-${pt}`} tag={pt}>
                  {`${pt} pt`}
                </Text>
              ))}
            </Picker>
          ) : null}
        </Section>

        <Section header={<Text>预加载与界面</Text>}>
          <Picker
            title="相邻页预加载数"
            pickerStyle="menu"
            value={settings.prefetchPageCount}
            onChanged={(val: number) => {
              triggerHaptic("selection")
              patchSettings({ prefetchPageCount: val })
            }}
          >
            {PREFETCH_OPTIONS.map((cnt) => (
              <Text key={`pf-${cnt}`} tag={cnt}>
                {`${cnt} 页`}
              </Text>
            ))}
          </Picker>

          <Toggle
            title="翻页时自动隐藏控制栏"
            value={settings.readerAutoHideHud}
            onChanged={(val) => {
              triggerHaptic("selection")
              patchSettings({ readerAutoHideHud: val })
            }}
          />

          <Toggle
            title="隐藏控制栏时显示角标页码"
            value={settings.showPageIndicatorInReader}
            onChanged={(val) => {
              triggerHaptic("selection")
              patchSettings({ showPageIndicatorInReader: val })
            }}
          />
        </Section>

        <Section header={<Text>图片维护</Text>}>
          <Button
            action={() => {
              triggerHaptic("light")
              onReloadCurrentPage()
              onClose()
            }}
          >
            <HStack spacing={8} alignment="center">
              <Image systemName="arrow.triangle.2.circlepath" foregroundStyle="systemBlue" />
              <Text foregroundStyle="label">换源重载当前页（nl）</Text>
              <Spacer />
            </HStack>
          </Button>

          <Button
            action={() => {
              triggerHaptic("light")
              onRetryFailedPages()
              onClose()
            }}
          >
            <HStack spacing={8} alignment="center">
              <Image systemName="arrow.clockwise" foregroundStyle="systemOrange" />
              <Text foregroundStyle="label">重试全部失败图片</Text>
              <Spacer />
            </HStack>
          </Button>

          <Button
            action={() => {
              triggerHaptic("light")
              void Safari.present(galleryUrl, false)
            }}
          >
            <HStack spacing={8} alignment="center">
              <Image systemName="safari" foregroundStyle="secondaryLabel" />
              <Text foregroundStyle="label">在浏览器中打开原画廊</Text>
              <Spacer />
            </HStack>
          </Button>
        </Section>
      </Form>
    </NavigationStack>
  )
}
