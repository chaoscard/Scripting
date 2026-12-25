import {
  Button,
  FlowLayout,
  Group,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  useState,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import {
  translateTag,
  useSettings,
  useTagTranslationMeta,
} from "../../store/appStore"
import {
  buildTagSearchQuery,
  type GalleryTagGroup,
  type GalleryTagItem,
  type TagTranslationEntry,
} from "../../types"
import { GlassSection } from "../components"
import {
  ehInteractiveGlass,
  RADIUS,
  SPACING,
  tagNamespaceLabel,
} from "../theme"

export interface DetailTagsSectionProps {
  tagGroups: GalleryTagGroup[]
  onTagTap?: (tagQuery: string) => void
}

export function DetailTagsSection(props: DetailTagsSectionProps) {
  const { tagGroups, onTagTap } = props
  const [settings] = useSettings()
  // Subscribe to tag translation meta so UI re-renders when translation DB finishes loading
  const tagMeta = useTagTranslationMeta()
  const [selectedInfo, setSelectedInfo] = useState<{
    namespace: string
    name: string
    entry: TagTranslationEntry
  } | null>(null)

  if (!tagGroups || tagGroups.length === 0) return null

  const totalTags = tagGroups.reduce((acc, g) => acc + g.tags.length, 0)

  return (
    <GlassSection
      title="标签"
      systemImage="tag.fill"
      trailing={
        <Text font="caption" foregroundStyle="secondaryLabel">
          {totalTags} 个{settings.translateTags && tagMeta.loaded ? " · 已翻译" : ""}
        </Text>
      }
    >
      <VStack alignment="leading" spacing={SPACING.md}>
        {tagGroups.map((group) => (
          <VStack
            key={`ns-${group.namespace}`}
            alignment="leading"
            spacing={6}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {/* EhPanda namespace badge */}
            <HStack spacing={6} alignment="center">
              <Text
                font="caption"
                fontWeight="bold"
                foregroundStyle="secondaryLabel"
                padding={{ horizontal: 8, vertical: 3 }}
                background={{
                  style: "tertiarySystemFill",
                  shape: { type: "rect", cornerRadius: 6 },
                }}
                lineLimit={1}
              >
                {tagNamespaceLabel(group.namespace, settings.translateTags)}
              </Text>
              {settings.translateTags ? (
                <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={1}>
                  {group.namespace}
                </Text>
              ) : null}
            </HStack>

            {/* Flowing tag chips */}
            <FlowLayout horizontalSpacing={6} verticalSpacing={6}>
              {group.tags.map((tag: GalleryTagItem) => {
                const entry = settings.translateTags
                  ? translateTag(group.namespace, tag.name)
                  : null
                const displayLabel = entry?.name || tag.name
                const query = buildTagSearchQuery(group.namespace, tag.name)
                const isWeak = tag.voteStrength === "weak"

                return (
                  <Button
                    key={`${group.namespace}:${tag.name}`}
                    buttonStyle="plain"
                    contextMenu={{
                      menuItems: (
                        <Group>
                          {onTagTap ? (
                            <Button
                              title={`搜索「${displayLabel}」`}
                              systemImage="magnifyingglass"
                              action={() => onTagTap(query)}
                            />
                          ) : null}
                          {entry && (entry.intro || entry.links) ? (
                            <Button
                              title="查看标签百科"
                              systemImage="book"
                              action={() =>
                                setSelectedInfo({
                                  namespace: group.namespace,
                                  name: tag.name,
                                  entry,
                                })
                              }
                            />
                          ) : null}
                          <Button
                            title={`复制搜索语法 (${query})`}
                            systemImage="doc.on.doc"
                            action={() => {
                              try {
                                void Pasteboard.setString(query)
                              } catch {}
                            }}
                          />
                          <Button
                            title={`复制原文 (${tag.name})`}
                            systemImage="tag"
                            action={() => {
                              try {
                                void Pasteboard.setString(`${group.namespace}:${tag.name}`)
                              } catch {}
                            }}
                          />
                        </Group>
                      ),
                    }}
                    action={() => {
                      triggerHaptic("selection")
                      onTagTap?.(query)
                    }}
                  >
                    <HStack
                      spacing={4}
                      alignment="center"
                      padding={{ horizontal: 10, vertical: 5 }}
                      glassEffect={ehInteractiveGlass("capsule")}
                      opacity={isWeak ? 0.65 : 1}
                      fixedSize={{ horizontal: true, vertical: false }}
                    >
                      <Text
                        font="caption"
                        fontWeight="medium"
                        foregroundStyle={tag.isVotedDown ? "tertiaryLabel" : "label"}
                        strikethrough={tag.isVotedDown ? "tertiaryLabel" : undefined}
                        lineLimit={1}
                      >
                        {displayLabel}
                      </Text>
                      {tag.isVotedUp ? (
                        <Image
                          systemName="arrow.up.circle.fill"
                          font="caption2"
                          foregroundStyle="systemGreen"
                        />
                      ) : null}
                    </HStack>
                  </Button>
                )
              })}
            </FlowLayout>
          </VStack>
        ))}

        {/* Inline Tag Encyclopedia Card when user selects "查看标签百科" */}
        {selectedInfo ? (
          <VStack
            alignment="leading"
            spacing={6}
            padding={SPACING.md}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={{
              style: "tertiarySystemFill",
              shape: { type: "rect", cornerRadius: RADIUS.md },
            }}
          >
            <HStack alignment="center">
              <Text font="subheadline" fontWeight="bold" foregroundStyle="label">
                {selectedInfo.entry.name}
              </Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {`${selectedInfo.namespace}:${selectedInfo.name}`}
              </Text>
              <Spacer />
              <Button
                buttonStyle="plain"
                action={() => setSelectedInfo(null)}
              >
                <Image
                  systemName="xmark.circle.fill"
                  font="subheadline"
                  foregroundStyle="secondaryLabel"
                />
              </Button>
            </HStack>
            {selectedInfo.entry.intro ? (
              <Text font="footnote" foregroundStyle="secondaryLabel">
                {selectedInfo.entry.intro}
              </Text>
            ) : null}
          </VStack>
        ) : null}
      </VStack>
    </GlassSection>
  )
}
