import {
  Button,
  HStack,
  Image,
  Navigation,
  NavigationStack,
  ScrollView,
  Text,
  VStack,
  ZStack,
  useEffect,
  useRef,
  useState,
  type Color,
} from "scripting"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./pageChrome"
import { triggerStandardHaptic } from "../../platform/haptics"
import { getCachedCustomTint } from "../../store/settings"
import { DreamyFluidBackground } from "./DreamyBackground"
import { shadowAura } from "./shadow"

interface PermissionGuideItem {
  id: string
  title: string
  subtitle: string
  description: string
  symbol: string
  iconColor: Color
  iconBg: Color
  badgeColor: Color
}

const PERMISSION_LIST: PermissionGuideItem[] = [
  {
    id: "fileSystem",
    title: "文件系统",
    subtitle: "设置同步 · 缓存 · 下载管理 · 格式导出",
    description:
      "用于保存偏好设置、浏览历史与阅读排版，缓存图片与动图，以及导出 ZIP / EPUB / CBZ 文件。",
    symbol: "folder.fill",
    iconColor: "white",
    iconBg: "systemBlue",
    badgeColor: "systemBlue",
  },
  {
    id: "photos",
    title: "照片图库",
    subtitle: "保存作品 · 专属相簿 · 背景选图 · 以图搜图",
    description:
      "用于将插画与动图保存至专属相簿，以及从相册选取小说自定义背景图或进行以图搜图。",
    symbol: "photo.on.rectangle.angled",
    iconColor: "white",
    iconBg: "systemPink",
    badgeColor: "systemPink",
  },
  {
    id: "clipboard",
    title: "剪贴板",
    subtitle: "快捷复制 · 配置导入 · 链接识别",
    description:
      "用于一键复制标签、作品链接与 AI 摘要结果，以及快速粘贴 AI 配置和识别剪贴板内容。",
    symbol: "doc.on.clipboard.fill",
    iconColor: "white",
    iconBg: "systemOrange",
    badgeColor: "systemOrange",
  },
  {
    id: "pythonExecution",
    title: "Python 运行",
    subtitle: "动图帧包解压 · 免 PRO 流畅播放",
    description:
      "用于通过内置 Python 标准库解压动图 ZIP 序列帧，无需 Scripting PRO 即可流畅播放动图。",
    symbol: "chevron.left.forwardslash.chevron.right",
    iconColor: "white",
    iconBg: "systemGreen",
    badgeColor: "systemGreen",
  },
  {
    id: "shellExecution",
    title: "Shell 命令",
    subtitle: "动图转码导出 · MP4 / GIF",
    description:
      "用于调用内置 FFmpeg 将动图序列帧合成为高清 MP4 视频或高质量 GIF 动图。",
    symbol: "terminal.fill",
    iconColor: "white",
    iconBg: "systemPurple",
    badgeColor: "systemPurple",
  },
]

/**
 * 权限说明弹窗（与 FeatureHighlightsSheet 视觉同构）
 *
 * 刻意不调用 loadSettings() / PrivacyShield / sheetTopBar()，确保在用户点击「同意」之前
 * 不会触发任何 FileManager 读取，避免抢先弹出系统权限框。
 */
export function PermissionGuideSheet(props: {
  onAgree?: () => void
  onSkip?: () => void
}) {
  const { onAgree, onSkip } = props
  const dismiss = Navigation.useDismiss()
  const customTint = getCachedCustomTint() as Color | undefined
  const buttonTint: Color = customTint ?? "systemBlue"

  const handleAgree = () => {
    triggerStandardHaptic("light")
    if (onAgree) {
      onAgree()
    } else {
      dismiss(true)
    }
  }

  const handleSkip = () => {
    triggerStandardHaptic("light")
    if (onSkip) {
      onSkip()
    } else {
      dismiss(false)
    }
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      presentationDetents={["large"]}
      presentationDragIndicator="visible"
      tint={customTint}
    >
      <NavigationStack
        presentationDetents={["large"]}
        presentationDragIndicator="visible"
        tint={customTint}
      >
        <VStack
          spacing={0}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
          toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
          scrollEdgeEffectStyle={{ style: "soft", edges: "top" }}
          navigationTitle="权限说明"
          navigationBarTitleDisplayMode="inline"
          toolbar={{
            topBarLeading: (
              <Button action={handleSkip}>
                <Image systemName="xmark" font="headline" />
              </Button>
            ),
          }}
        >
          <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <VStack
              alignment="leading"
              spacing={16}
              padding={{ horizontal: 20, top: 8, bottom: 16 }}
            >
              {/* 顶部紧凑醒目标题区 */}
              <VStack
                alignment="center"
                spacing={8}
                frame={{ maxWidth: "infinity", alignment: "center" }}
                padding={{ top: 4, bottom: 4 }}
              >
                <ZStack
                  alignment="center"
                  frame={{ width: 50, height: 50 }}
                  background="systemBlue"
                  clipShape={{ type: "rect", cornerRadius: 15 }}
                  shadow={shadowAura("rgba(0, 122, 255, 0.3)", 8, 3)}
                >
                  <Image
                    systemName="checkmark.shield.fill"
                    font={25}
                    foregroundStyle="white"
                  />
                </ZStack>
                <Text font="title3" fontWeight="bold">
                  欢迎使用 Pix-Scripting
                </Text>
                <Text
                  font="footnote"
                  foregroundStyle="secondaryLabel"
                  multilineTextAlignment="center"
                >
                  为保障完整体验，本脚本需要申请以下 5 项权限
                </Text>
              </VStack>

              {/* 权限用途清单 */}
              <VStack spacing={14}>
                {PERMISSION_LIST.map((item) => (
                  <HStack
                    key={item.id}
                    spacing={12}
                    alignment="top"
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                  >
                    <ZStack
                      alignment="center"
                      frame={{ width: 40, height: 40 }}
                      background={item.iconBg}
                      clipShape={{ type: "rect", cornerRadius: 11 }}
                    >
                      <Image
                        systemName={item.symbol}
                        font={18}
                        foregroundStyle={item.iconColor}
                      />
                    </ZStack>

                    <VStack
                      alignment="leading"
                      spacing={2}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                    >
                      <Text font="subheadline" fontWeight="bold">
                        {item.title}
                      </Text>
                      <Text
                        font="caption"
                        fontWeight="semibold"
                        foregroundStyle={item.badgeColor}
                      >
                        {item.subtitle}
                      </Text>
                      <Text
                        font="caption"
                        foregroundStyle="secondaryLabel"
                        lineSpacing={2}
                      >
                        {item.description}
                      </Text>
                    </VStack>
                  </HStack>
                ))}
              </VStack>

              {/* 隐私与操作说明 + 同意按钮 */}
              <VStack
                alignment="center"
                spacing={10}
                padding={{ top: 12 }}
                frame={{ maxWidth: "infinity" }}
              >
                <Text
                  font="caption2"
                  foregroundStyle="secondaryLabel"
                  lineLimit={1}
                  minScaleFactor={0.85}
                  multilineTextAlignment="center"
                >
                  数据仅存本地或个人 iCloud，可随时在脚本权限中修改
                </Text>
                <Button
                  action={handleAgree}
                  buttonStyle="glassProminent"
                  tint={buttonTint}
                  controlSize="large"
                  frame={{ maxWidth: "infinity" }}
                >
                  <Text font="headline" fontWeight="bold" foregroundStyle="white">
                    同意并申请权限
                  </Text>
                </Button>
              </VStack>
            </VStack>
          </ScrollView>
        </VStack>
      </NavigationStack>
    </ZStack>
  )
}

/**
 * 独立弹窗宿主（供 index.tsx 使用）：
 * 通过 SwiftUI 原生 .sheet 拉起 PermissionGuideSheet，确保与 FeatureHighlightsSheet
 * 拥有完全一致的顶部拖动手柄小横条（presentationDragIndicator="visible"）及圆角质感；
 * 用户操作后收起 Sheet 并 dismiss 自身，将结果返回给顶层 main() 再调用 Script.requestAccess。
 */
export function PermissionGuidePresenter() {
  const dismiss = Navigation.useDismiss()
  const [showSheet, setShowSheet] = useState(false)
  const showSheetRef = useRef(false)
  const resolvedRef = useRef(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!resolvedRef.current) {
        showSheetRef.current = true
        setShowSheet(true)
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [])

  const finish = (agreed: boolean) => {
    if (resolvedRef.current) return
    resolvedRef.current = true
    showSheetRef.current = false
    setShowSheet(false)
    setTimeout(() => {
      dismiss(agreed)
    }, agreed ? 300 : 180)
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      background="systemBackground"
      sheet={{
        isPresented: showSheet,
        onChanged: (val: boolean) => {
          if (!val && showSheetRef.current) {
            finish(false)
          }
        },
        content: (
          <PermissionGuideSheet
            onAgree={() => finish(true)}
            onSkip={() => finish(false)}
          />
        ),
      }}
    >
      <DreamyFluidBackground />
    </ZStack>
  )
}
