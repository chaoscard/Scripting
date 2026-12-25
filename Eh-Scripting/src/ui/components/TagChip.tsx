import {
  Button,
  Group,
  HStack,
  Image,
  ScrollView,
  Text,
  VStack,
  type Color,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { translateTag } from "../../store/appStore"
import {
  buildTagSearchQuery,
  type GalleryTagGroup,
  type GalleryTagItem,
} from "../../types"
import { ehInteractiveGlass, tagNamespaceLabel } from "../theme"

export interface TagChipProps {
  namespace: string
  name: string
  translatedName?: string
  showNamespacePrefix?: boolean
  backgroundColor?: string
  isVotedUp?: boolean
  isVotedDown?: boolean
  compact?: boolean
  onPress?: (tagQuery: string) => void
}

export function TagChip(props: TagChipProps) {
  const {
    namespace,
    name,
    translatedName,
    showNamespacePrefix = false,
    backgroundColor,
    isVotedUp = false,
    isVotedDown = false,
    compact = false,
    onPress,
  } = props

  const resolvedTranslation =
    translatedName ?? translateTag(namespace, name)?.name ?? undefined
  const displayLabel = resolvedTranslation || name
  const query = buildTagSearchQuery(namespace, name)
  const hasCustomBg = Boolean(backgroundColor && backgroundColor.startsWith("#"))

  const content = (
    <HStack
      spacing={3}
      alignment="center"
      padding={{
        horizontal: compact ? 7 : 10,
        vertical: compact ? 3 : 5,
      }}
      background={
        hasCustomBg
          ? {
              style: backgroundColor as Color,
              shape: "capsule",
            }
          : undefined
      }
      glassEffect={hasCustomBg ? undefined : ehInteractiveGlass("capsule")}
      fixedSize={{ horizontal: true, vertical: false }}
    >
      {showNamespacePrefix && namespace ? (
        <Text
          font={compact ? "caption2" : "caption"}
          fontWeight="semibold"
          foregroundStyle={hasCustomBg ? "rgba(255,255,255,0.8)" : "secondaryLabel"}
          lineLimit={1}
        >
          {tagNamespaceLabel(namespace, true)}:
        </Text>
      ) : null}
      <Text
        font={compact ? "caption2" : "caption"}
        fontWeight="medium"
        foregroundStyle={
          hasCustomBg
            ? "#FFFFFF"
            : isVotedDown
              ? "tertiaryLabel"
              : "label"
        }
        strikethrough={isVotedDown ? "tertiaryLabel" : undefined}
        lineLimit={1}
      >
        {displayLabel}
      </Text>
      {isVotedUp ? (
        <Image
          systemName="arrow.up.circle.fill"
          font="caption2"
          foregroundStyle="systemGreen"
        />
      ) : null}
    </HStack>
  )

  const contextMenu = {
    menuItems: (
      <Group>
        {onPress ? (
          <Button
            title={`搜索「${displayLabel}」`}
            systemImage="magnifyingglass"
            action={() => onPress(query)}
          />
        ) : null}
        <Button
          title="复制搜索语法"
          systemImage="doc.on.doc"
          action={() => {
            try {
              void Pasteboard.setString(query)
            } catch {}
          }}
        />
        <Button
          title="复制原始标签"
          systemImage="tag"
          action={() => {
            try {
              void Pasteboard.setString(name)
            } catch {}
          }}
        />
      </Group>
    ),
  }

  if (onPress) {
    return (
      <Button
        buttonStyle="plain"
        contextMenu={contextMenu}
        action={() => {
          triggerHaptic("selection")
          onPress(query)
        }}
      >
        {content}
      </Button>
    )
  }

  return (
    <HStack contextMenu={contextMenu}>
      {content}
    </HStack>
  )
}

export interface TagNamespaceRowProps {
  group: GalleryTagGroup
  onTagTap?: (tagQuery: string) => void
  compact?: boolean
}

export function TagNamespaceRow(props: TagNamespaceRowProps) {
  const { group, onTagTap, compact = false } = props
  if (!group.tags.length) return null

  return (
    <VStack alignment="leading" spacing={6}>
      <Text
        font="caption"
        fontWeight="bold"
        foregroundStyle="secondaryLabel"
        padding={{ leading: 2 }}
      >
        {tagNamespaceLabel(group.namespace, true)}
      </Text>
      <ScrollView axes="horizontal" scrollIndicator="hidden">
        <HStack spacing={6} alignment="center">
          {group.tags.map((tag: GalleryTagItem) => (
            <TagChip
              key={`${group.namespace}:${tag.name}`}
              namespace={group.namespace}
              name={tag.name}
              backgroundColor={tag.backgroundColor}
              isVotedUp={tag.isVotedUp}
              isVotedDown={tag.isVotedDown}
              compact={compact}
              onPress={onTagTap}
            />
          ))}
        </HStack>
      </ScrollView>
    </VStack>
  )
}
