import {
  Button,
  HStack,
  Image,
  ScrollView,
  Text,
  VStack,
  ZStack,
  type Color,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { appCustomTint, appThemeColor } from "./glass"
import { sheetTopBar } from "./pageChrome"
import { SheetScaffold } from "./SheetScaffold"
import { shadowAura } from "./shadow"

interface FeatureItem {
  id: string
  title: string
  subtitle: string
  description: string
  symbol: string
  iconColor: Color
  iconBg: Color
  badgeColor: Color
}

const FEATURE_LIST: FeatureItem[] = [
  {
    id: "sync",
    title: "跨端同步",
    subtitle: "iCloud 同步 · 我的足迹",
    description: "设置、黑名单与历史自动跨端同步，内置离线足迹统计。",
    symbol: "icloud.fill",
    iconColor: "white",
    iconBg: "systemBlue",
    badgeColor: "systemBlue",
  },
  {
    id: "translation",
    title: "离线翻译",
    subtitle: "系统原生 · 图片与小说",
    description: "支持图片翻译叠加（需 Scripting 3.3.0 (84) 及以上）与小说译文/双语切换，零配置离线可用。",
    symbol: "translate",
    iconColor: "white",
    iconBg: "systemPurple",
    badgeColor: "systemPurple",
  },
  {
    id: "downloader",
    title: "下载归档",
    subtitle: "ZIP · CBZ · EPUB · 动图导出",
    description: "支持多格式导出、创作者全量归档、动图转 MP4 / GIF 与灵动岛监控。",
    symbol: "square.and.arrow.down.fill",
    iconColor: "white",
    iconBg: "systemOrange",
    badgeColor: "systemOrange",
  },
  {
    id: "reader",
    title: "沉浸阅读",
    subtitle: "动态光晕 · 横竖排版 · 纸纹主题",
    description: "画廊动态提取氛围光，小说支持日式竖排、目录与纸纹主题。",
    symbol: "book.pages.fill",
    iconColor: "white",
    iconBg: "systemGreen",
    badgeColor: "systemGreen",
  },
  {
    id: "interaction",
    title: "灵动交互",
    subtitle: "悬浮底栏 · iPad 分栏 · 批量管理",
    description: "支持 Apple Music 悬浮底栏与 iPad 分栏，收藏与历史可多选批处理。",
    symbol: "music.note.list",
    iconColor: "white",
    iconBg: "systemPink",
    badgeColor: "systemPink",
  },
  {
    id: "moreFeatures",
    title: "更多玩法",
    subtitle: "小组件 · 特辑 · 搜图 · 镜像源",
    description: "支持桌面小组件、Pixivision 特辑、SauceNAO 搜图与自定义网关。",
    symbol: "ellipsis.circle.fill",
    iconColor: "white",
    iconBg: "systemTeal",
    badgeColor: "systemTeal",
  },
]

export function FeatureHighlightsSheet(props: { onClose: () => void }) {
  const { onClose } = props
  const customTint = appCustomTint()
  const buttonTint = appThemeColor("systemBlue")

  const handleDismiss = () => {
    try {
      triggerHaptic("light")
    } catch {}
    onClose()
  }

  return (
    <SheetScaffold detents={["large"]} tint={customTint}>
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        {...sheetTopBar()}
        navigationTitle="特色功能"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: (
            <Button action={handleDismiss}>
              <Image
                systemName="xmark"
                font="headline"
              />
            </Button>
          ),
        }}
      >
        <ScrollView
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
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
                background="systemYellow"
                clipShape={{ type: "rect", cornerRadius: 15 }}
                shadow={shadowAura("rgba(255, 179, 0, 0.3)", 8, 3)}
              >
                <Image
                  systemName="lightbulb.fill"
                  font={25}
                  foregroundStyle="white"
                />
              </ZStack>
              <Text font="title3" fontWeight="bold">
                感谢您选择 Pix-Scripting
              </Text>
              <HStack spacing={2} alignment="center">
                <Text font="footnote" foregroundStyle="secondaryLabel">
                  专为
                </Text>
                <Image
                  systemName="apple.logo"
                  font={12}
                  foregroundStyle="secondaryLabel"
                />
                <Text font="footnote" foregroundStyle="secondaryLabel">
                  生态深度优化的多维度玩法与特性
                </Text>
              </HStack>
            </VStack>

            {/* 核心特色功能列表 */}
            <VStack spacing={14}>
              {FEATURE_LIST.map((item) => (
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

            {/* 开始探索按钮：玻璃主按钮并跟随自定义色调 */}
            <VStack
              padding={{ top: 12 }}
              frame={{ maxWidth: "infinity" }}
            >
              <Button
                action={handleDismiss}
                buttonStyle="glassProminent"
                tint={buttonTint}
                controlSize="large"
                frame={{ maxWidth: "infinity" }}
              >
                <Text font="headline" fontWeight="bold" foregroundStyle="white">
                  开始探索
                </Text>
              </Button>
            </VStack>
          </VStack>
        </ScrollView>
      </VStack>
    </SheetScaffold>
  )
}

export default function FeatureHighlightsPreview() {
  return <FeatureHighlightsSheet onClose={() => {}} />
}
