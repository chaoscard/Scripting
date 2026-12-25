import {
  Button,
  Group,
  HStack,
  Image,
  LazyVStack,
  Picker,
  ProgressView,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useState,
  type Color,
} from "scripting"
import {
  deleteGalleryDownload,
  getDownloadedGalleryCoverPath,
  pauseGalleryDownload,
  resumeGalleryDownload,
  retryFailedGalleryDownload,
} from "../../downloader"
import {
  formatBytes,
  getDownloadsSizeBytes,
} from "../../platform/cache"
import { triggerHaptic } from "../../platform/haptics"
import {
  clearHistory,
  removeHistoryItem,
  useDownloadTasks,
  useHistory,
  useSettings,
} from "../../store"
import {
  getDisplayTitle,
  type DownloadStatus,
  type DownloadTask,
  type Gallery,
  type HistoryEntry,
} from "../../types"
import {
  CategoryBadge,
  EmptyStateView,
  GlassCard,
  RemoteCoverImage,
  StarRatingView,
} from "../components"
import {
  ehAccentColor,
  RADIUS,
  SPACING,
  unifiedTopBar,
} from "../theme"

export interface HistoryDownloadsViewProps {
  onSelectGallery: (gallery: Gallery) => void
  onReadGallery: (gallery: Gallery, initialPage?: number) => void
  onClose?: () => void
}

type SubTab = "history" | "downloads"

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSec < 60) return "刚刚"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`
  const d = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function historyEntryToGallery(entry: HistoryEntry): Gallery {
  return {
    gid: entry.gid,
    token: entry.token,
    title: entry.title,
    jpnTitle: entry.jpnTitle,
    category: entry.category,
    uploader: entry.uploader,
    rating: entry.rating,
    pageCount: entry.pageCount,
    postedDate: entry.postedDate,
    coverUrl: entry.coverUrl,
    galleryUrl: entry.galleryUrl,
    language: entry.language,
    tags: [],
  }
}

function statusMeta(status: DownloadStatus): { label: string; color: Color; icon: string } {
  switch (status) {
    case "completed":
      return { label: "已下载", color: "systemGreen", icon: "checkmark.circle.fill" }
    case "downloading":
      return { label: "下载中", color: "systemBlue", icon: "arrow.down.circle.fill" }
    case "queued":
      return { label: "排队中", color: "systemTeal", icon: "clock.fill" }
    case "paused":
      return { label: "已暂停", color: "systemOrange", icon: "pause.circle.fill" }
    case "failed":
      return { label: "下载失败", color: "systemRed", icon: "exclamationmark.triangle.fill" }
  }
}

export function HistoryDownloadsView(props: HistoryDownloadsViewProps) {
  const { onSelectGallery, onReadGallery, onClose } = props
  const [subTab, setSubTab] = useState<SubTab>("history")
  const [settings] = useSettings()
  const history = useHistory()
  const downloads = useDownloadTasks()
  const [, setRefreshTick] = useState(0)

  const downloadsBytes = getDownloadsSizeBytes()

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle={subTab === "history" ? "浏览历史" : "离线下载"}
      navigationBarTitleDisplayMode="inline"
      {...unifiedTopBar()}
      toolbar={{
        topBarLeading: onClose
          ? [
              <Button
                key="hist-close"
                title="关闭"
                systemImage="xmark"
                action={onClose}
              />,
            ]
          : undefined,
        topBarTrailing:
          subTab === "history" && history.length > 0
            ? [
                <Button
                  key="hist-clear"
                  title="清空"
                  role="destructive"
                  systemImage="trash"
                  action={() => {
                    triggerHaptic("warning")
                    clearHistory()
                  }}
                />,
              ]
            : undefined,
      }}
    >
      <ScrollView>
        <VStack
          alignment="leading"
          spacing={SPACING.md}
          padding={{ horizontal: SPACING.md, vertical: SPACING.sm, bottom: 32 }}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {/* Segmented Switcher: History vs Downloads */}
          <Picker
            title="记录类型"
            pickerStyle="segmented"
            value={subTab}
            onChanged={(val: string) => {
              triggerHaptic("selection")
              setSubTab(val as SubTab)
            }}
          >
            <Text key="history" tag="history">
              浏览历史 ({history.length})
            </Text>
            <Text key="downloads" tag="downloads">
              离线下载 ({downloads.length})
            </Text>
          </Picker>

          {subTab === "history" ? (
            history.length === 0 ? (
              <EmptyStateView
                title="暂无浏览记录"
                subtitle={
                  settings.recordHistory
                    ? "打开任意画廊或阅读漫画后，将自动记录在此处以便续读。"
                    : "当前已在设置中关闭「记录浏览历史」。"
                }
                systemImage="clock.arrow.circlepath"
              />
            ) : (
              <LazyVStack spacing={SPACING.sm}>
                {history.map((entry) => {
                  const gallery = historyEntryToGallery(entry)
                  const title = getDisplayTitle(gallery, settings.displayJapaneseTitle)
                  const hasProgress = entry.lastReadPage > 0

                  return (
                    <GlassCard
                      key={`hist-${entry.gid}`}
                      cornerRadius={RADIUS.lg}
                      contentPadding={10}
                      spacing={0}
                      interactive={true}
                      onTap={() => {
                        triggerHaptic("light")
                        onSelectGallery(gallery)
                      }}
                    >
                      <HStack
                        alignment="top"
                        spacing={SPACING.md}
                        frame={{ maxWidth: "infinity", alignment: "leading" }}
                        contextMenu={{
                          menuItems: (
                            <Group>
                              <Button
                                title="打开详情"
                                systemImage="book.closed"
                                action={() => onSelectGallery(gallery)}
                              />
                              <Button
                                title={
                                  hasProgress
                                    ? `从第 ${entry.lastReadPage} 页继续阅读`
                                    : "立即阅读"
                                }
                                systemImage="play.fill"
                                action={() =>
                                  onReadGallery(
                                    gallery,
                                    hasProgress ? entry.lastReadPage : undefined
                                  )
                                }
                              />
                              <Button
                                title="删除该记录"
                                role="destructive"
                                systemImage="trash"
                                action={() => {
                                  triggerHaptic("light")
                                  removeHistoryItem(entry.gid)
                                }}
                              />
                            </Group>
                          ),
                        }}
                      >
                        <RemoteCoverImage
                          url={entry.coverUrl}
                          aspectRatioValue={0.707}
                          cornerRadius={RADIUS.sm}
                          contentMode="fill"
                          frame={{ width: 78, height: 110 }}
                        />
                        <VStack
                          alignment="leading"
                          spacing={5}
                          frame={{ maxWidth: "infinity", minHeight: 110, alignment: "topLeading" }}
                        >
                          <Text
                            font="subheadline"
                            fontWeight="semibold"
                            foregroundStyle="label"
                            lineLimit={2}
                          >
                            {title}
                          </Text>

                          <HStack alignment="center" spacing={6}>
                            <CategoryBadge
                              category={entry.category}
                              host={settings.host}
                              compact={true}
                            />
                            <StarRatingView rating={entry.rating} compact={true} />
                            <Spacer />
                          </HStack>

                          <Spacer />

                          <HStack alignment="center" spacing={8}>
                            <VStack alignment="leading" spacing={2}>
                              <Text
                                font="caption2"
                                fontWeight="medium"
                                foregroundStyle={hasProgress ? ehAccentColor() : "secondaryLabel"}
                                monospacedDigit={true}
                              >
                                {hasProgress
                                  ? `读至第 ${entry.lastReadPage} / ${entry.pageCount} 页`
                                  : `共 ${entry.pageCount} 页`}
                              </Text>
                              <Text font="caption2" foregroundStyle="tertiaryLabel">
                                {formatRelativeTime(entry.lastOpenAt)}
                              </Text>
                            </VStack>
                            <Spacer />
                            <Button
                              title={hasProgress ? "续读" : "阅读"}
                              systemImage="play.fill"
                              buttonStyle="glassProminent"
                              tint={ehAccentColor()}
                              controlSize="mini"
                              action={() => {
                                triggerHaptic("light")
                                onReadGallery(
                                  gallery,
                                  hasProgress ? entry.lastReadPage : undefined
                                )
                              }}
                            />
                          </HStack>
                        </VStack>
                      </HStack>
                    </GlassCard>
                  )
                })}
              </LazyVStack>
            )
          ) : (
            <VStack alignment="leading" spacing={SPACING.md}>
              {downloads.length > 0 ? (
                <GlassCard cornerRadius={RADIUS.md} contentPadding={12} spacing={4} showShadow={false}>
                  <HStack alignment="center" spacing={8}>
                    <Image
                      systemName="internaldrive.fill"
                      font="subheadline"
                      foregroundStyle={ehAccentColor()}
                    />
                    <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">
                      离线存储占用
                    </Text>
                    <Spacer />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      foregroundStyle="secondaryLabel"
                      monospacedDigit={true}
                    >
                      {formatBytes(downloadsBytes)}
                    </Text>
                  </HStack>
                </GlassCard>
              ) : null}

              {downloads.length === 0 ? (
                <EmptyStateView
                  title="暂无离线下载"
                  subtitle="在画廊详情页点击「下载」按钮，即可将整本画廊缓存到本地离线阅读。"
                  systemImage="arrow.down.circle"
                />
              ) : (
                <LazyVStack spacing={SPACING.sm}>
                  {downloads.map((task) => (
                    <DownloadTaskCard
                      key={`dl-${task.gid}`}
                      task={task}
                      preferJapanese={settings.displayJapaneseTitle}
                      host={settings.host}
                      onOpenDetail={() => onSelectGallery(task.gallery)}
                      onRead={() => onReadGallery(task.gallery)}
                      onMutated={() => setRefreshTick((n) => n + 1)}
                    />
                  ))}
                </LazyVStack>
              )}
            </VStack>
          )}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}

function DownloadTaskCard(props: {
  task: DownloadTask
  preferJapanese: boolean
  host: "ehentai" | "exhentai"
  onOpenDetail: () => void
  onRead: () => void
  onMutated: () => void
}) {
  const { task, preferJapanese, host, onOpenDetail, onRead, onMutated } = props
  const title = getDisplayTitle(task.gallery, preferJapanese)
  const meta = statusMeta(task.status)
  const localCover = getDownloadedGalleryCoverPath(task.gid)
  const progress =
    task.totalPages > 0 ? Math.min(1, task.completedPages / task.totalPages) : 0

  return (
    <GlassCard
      cornerRadius={RADIUS.lg}
      contentPadding={10}
      spacing={0}
      interactive={true}
      onTap={() => {
        triggerHaptic("light")
        if (task.status === "completed") {
          onRead()
        } else {
          onOpenDetail()
        }
      }}
    >
      <HStack
        alignment="top"
        spacing={SPACING.md}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        contextMenu={{
          menuItems: (
            <Group>
              <Button
                title="查看画廊详情"
                systemImage="book.closed"
                action={onOpenDetail}
              />
              {task.completedPages > 0 ? (
                <Button
                  title="离线阅读"
                  systemImage="play.fill"
                  action={onRead}
                />
              ) : null}
              <Button
                title="删除离线文件"
                role="destructive"
                systemImage="trash"
                action={() => {
                  triggerHaptic("warning")
                  deleteGalleryDownload(task.gid)
                  onMutated()
                }}
              />
            </Group>
          ),
        }}
      >
        <RemoteCoverImage
          url={task.gallery.coverUrl}
          localFilePath={localCover}
          aspectRatioValue={0.707}
          cornerRadius={RADIUS.sm}
          contentMode="fill"
          frame={{ width: 78, height: 110 }}
        />

        <VStack
          alignment="leading"
          spacing={6}
          frame={{ maxWidth: "infinity", minHeight: 110, alignment: "topLeading" }}
        >
          <Text
            font="subheadline"
            fontWeight="semibold"
            foregroundStyle="label"
            lineLimit={2}
          >
            {title}
          </Text>

          <HStack alignment="center" spacing={6}>
            <CategoryBadge
              category={task.gallery.category}
              host={host}
              compact={true}
            />
            <HStack spacing={3} alignment="center">
              <Image
                systemName={meta.icon}
                font="caption2"
                foregroundStyle={meta.color}
              />
              <Text font="caption" fontWeight="medium" foregroundStyle={meta.color}>
                {meta.label}
              </Text>
            </HStack>
            <Spacer />
            <Text
              font="caption2"
              foregroundStyle="secondaryLabel"
              monospacedDigit={true}
            >
              {task.completedPages}/{task.totalPages || "?"}P
            </Text>
          </HStack>

          {task.totalPages > 0 && task.status !== "completed" ? (
            <ProgressView value={progress} total={1} />
          ) : null}

          {task.error ? (
            <Text font="caption2" foregroundStyle="systemRed" lineLimit={2}>
              {task.error}
            </Text>
          ) : null}

          <Spacer />

          <HStack alignment="center" spacing={8}>
            {task.status === "downloading" || task.status === "queued" ? (
              <Button
                title="暂停"
                systemImage="pause.fill"
                buttonStyle="glass"
                controlSize="mini"
                action={() => {
                  triggerHaptic("light")
                  pauseGalleryDownload(task.gid)
                  onMutated()
                }}
              />
            ) : task.status === "paused" ? (
              <Button
                title="继续"
                systemImage="play.fill"
                buttonStyle="glass"
                controlSize="mini"
                action={() => {
                  triggerHaptic("light")
                  void resumeGalleryDownload(task.gid)
                  onMutated()
                }}
              />
            ) : task.status === "failed" ? (
              <Button
                title="重试"
                systemImage="arrow.clockwise"
                buttonStyle="glass"
                controlSize="mini"
                action={() => {
                  triggerHaptic("light")
                  void retryFailedGalleryDownload(task.gid)
                  onMutated()
                }}
              />
            ) : (
              <Button
                title="离线阅读"
                systemImage="book.fill"
                buttonStyle="glassProminent"
                tint={ehAccentColor()}
                controlSize="mini"
                action={() => {
                  triggerHaptic("light")
                  onRead()
                }}
              />
            )}

            <Spacer />

            <Button
              buttonStyle="plain"
              action={() => {
                triggerHaptic("warning")
                deleteGalleryDownload(task.gid)
                onMutated()
              }}
            >
              <Image
                systemName="trash"
                font="footnote"
                foregroundStyle="systemRed"
                padding={4}
              />
            </Button>
          </HStack>
        </VStack>
      </HStack>
    </GlassCard>
  )
}
