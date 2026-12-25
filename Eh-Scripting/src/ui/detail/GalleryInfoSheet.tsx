import {
  Button,
  Divider,
  HStack,
  Image,
  NavigationStack,
  ScrollView,
  Spacer,
  Text,
  VStack,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import type { Gallery, GalleryDetail } from "../../types"
import { GlassCard } from "../components"
import { RADIUS, sheetDetents, SPACING } from "../theme"

export interface GalleryInfoSheetProps {
  gallery: Gallery
  detail: GalleryDetail | null
  onClose: () => void
}

function InfoRow(props: { label: string; value: string; copyable?: boolean }) {
  const { label, value, copyable = true } = props
  if (!value) return null

  return (
    <HStack
      alignment="top"
      spacing={SPACING.md}
      padding={{ vertical: 8 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      <Text
        font="footnote"
        fontWeight="semibold"
        foregroundStyle="secondaryLabel"
        frame={{ width: 78, alignment: "leading" }}
      >
        {label}
      </Text>
      <Text
        font="footnote"
        foregroundStyle="label"
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        textSelection={true}
      >
        {value}
      </Text>
      {copyable ? (
        <Button
          buttonStyle="plain"
          action={() => {
            triggerHaptic("selection")
            try {
              void Pasteboard.setString(value)
            } catch {}
          }}
        >
          <Image
            systemName="doc.on.doc"
            font="caption"
            foregroundStyle="tertiaryLabel"
          />
        </Button>
      ) : null}
    </HStack>
  )
}

export function GalleryInfoSheet(props: GalleryInfoSheetProps) {
  const { gallery, detail, onClose } = props

  const rows: Array<{ label: string; value: string }> = [
    { label: "GID", value: gallery.gid },
    { label: "Token", value: gallery.token },
    { label: "英文标题", value: detail?.title || gallery.title },
    { label: "日文标题", value: detail?.jpnTitle || gallery.jpnTitle || "" },
    { label: "画廊链接", value: detail?.galleryUrl || gallery.galleryUrl },
    { label: "分类", value: detail?.category || gallery.category },
    { label: "上传者", value: detail?.uploader || gallery.uploader || "" },
    { label: "发布时间", value: detail?.postedDate || gallery.postedDate },
    { label: "语言", value: detail?.language || gallery.language || "" },
    { label: "页数", value: `${detail?.pageCount ?? gallery.pageCount} 页` },
    { label: "文件大小", value: detail?.fileSizeText || "" },
    {
      label: "评分",
      value: `${(detail?.rating ?? gallery.rating).toFixed(2)} (${detail?.ratingCount ?? 0} 人评价)`,
    },
    { label: "收藏数", value: detail ? `${detail.favoritedCount} 次` : "" },
    { label: "种子数", value: detail ? `${detail.torrentCount} 个` : "" },
    {
      label: "可见性",
      value: detail
        ? detail.visibility.visible
          ? "正常可见"
          : `受限 (${detail.visibility.reason || "未知原因"})`
        : "",
    },
    { label: "父画廊", value: detail?.parentUrl || "" },
  ].filter((r) => r.value.trim().length > 0)

  return (
    <NavigationStack>
      <ScrollView
        navigationTitle="画廊信息"
        navigationBarTitleDisplayMode="inline"
        presentationDetents={sheetDetents(["medium", "large"])}
        presentationDragIndicator="visible"
        toolbar={{
          topBarTrailing: (
            <Button title="完成" action={onClose} />
          ),
        }}
      >
        <VStack spacing={SPACING.md} padding={SPACING.lg}>
          <GlassCard cornerRadius={RADIUS.lg} padding={SPACING.md} spacing={0}>
            {rows.map((row, idx) => (
              <VStack key={`info-${row.label}`} spacing={0}>
                <InfoRow label={row.label} value={row.value} />
                {idx < rows.length - 1 ? <Divider /> : null}
              </VStack>
            ))}
          </GlassCard>

          <HStack spacing={SPACING.sm}>
            <Button
              buttonStyle="glass"
              frame={{ maxWidth: "infinity" }}
              action={() => {
                triggerHaptic("selection")
                try {
                  void Pasteboard.setString(detail?.galleryUrl || gallery.galleryUrl)
                } catch {}
              }}
            >
              <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity" }}>
                <Image systemName="link" font="subheadline" />
                <Text font="subheadline" fontWeight="medium">
                  复制链接
                </Text>
              </HStack>
            </Button>

            <Button
              buttonStyle="glass"
              frame={{ maxWidth: "infinity" }}
              action={() => {
                triggerHaptic("light")
                void Safari.present(detail?.galleryUrl || gallery.galleryUrl, false)
              }}
            >
              <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity" }}>
                <Image systemName="safari" font="subheadline" />
                <Text font="subheadline" fontWeight="medium">
                  浏览器打开
                </Text>
              </HStack>
            </Button>
          </HStack>
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}
