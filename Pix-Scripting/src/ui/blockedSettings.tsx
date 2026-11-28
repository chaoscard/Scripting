import {
  Button,
  Circle,
  Device,
  Group,
  HStack,
  Image,
  Label,
  List,
  Menu,
  NavigationLink,
  Picker,
  Rectangle,
  ScrollView,
  Section,
  Text,
  useEffect,
  useState,
  VStack,
  ZStack,
} from "scripting"
import {
  clearBlockedTags,
  clearBlockedUsers,
  loadBlocklist,
  onBlocklistChanged,
  unblockTag,
  unblockUser,
  type BlockedUser,
} from "../store/blocklist"
import { loadSettings, onSettingsChanged } from "../store/settings"
import { AvatarImage, EmptyView, appCustomTintBackground } from "./components"
import { AppNavigationLink, useDualRoute } from "./DualRouteContext"
import { useLayoutMetrics, IPAD_WIDE_MIN_WIDTH } from "./Hooks"
import {
  PAGE_TOOLBAR_BACKGROUND,
  PAGE_TOOLBAR_BACKGROUND_VISIBILITY,
} from "./components/pageChrome"
import {
  DockSegmentedBar,
  blockedSettingsSegmentedItems,
  useRegisterBottomAccessory,
} from "./bottomAccessory"
import { triggerHaptic } from "../platform/haptics"
import { session } from "../api/session"
import { useExperimentalAmbientPalette } from "./ambient"

type BlockedScope = "tag" | "user"

export function BlockedSettingsView() {
  const [scope, setScope] = useState<BlockedScope>("tag")
  const [blocklist, setBlocklist] = useState(loadBlocklist())
  const [pageLayout, setPageLayout] = useState(() => loadSettings().pageLayout)
  const isAppleMusic = pageLayout === "appleMusic"
  const { isSplitViewActive } = useDualRoute()
  const layoutMetrics = useLayoutMetrics()
  const isFullScreenPad =
    Device.isiPad &&
    !isSplitViewActive &&
    layoutMetrics.width >= IPAD_WIDE_MIN_WIDTH

  useEffect(() => onBlocklistChanged(() => setBlocklist(loadBlocklist())), [])
  useEffect(() => {
    return onSettingsChanged(() => {
      setPageLayout(loadSettings().pageLayout)
    })
  }, [])

  const segmentedItems = blockedSettingsSegmentedItems<BlockedScope>()

  useRegisterBottomAccessory(
    "blockedSettings",
    <DockSegmentedBar
      items={segmentedItems}
      value={scope}
      onChanged={(val) => setScope(val as BlockedScope)}
    />,
    isAppleMusic
  )

  function clearCurrent() {
    const next =
      scope === "tag"
        ? clearBlockedTags()
        : clearBlockedUsers()
    setBlocklist(next)
  }

  async function handleClearConfirm() {
    if (currentCount === 0) return
    try {
      triggerHaptic("light")
    } catch {}
    const scopeLabel = scope === "tag" ? "标签" : "用户"
    let confirmed = false
    if (typeof Dialog !== "undefined" && typeof Dialog.confirm === "function") {
      confirmed = await Dialog.confirm({
        title: `清空已屏蔽${scopeLabel}`,
        message: `确定要清空全部已屏蔽${scopeLabel}吗？`,
        confirmLabel: "清空",
        cancelLabel: "取消",
      })
    } else {
      confirmed = true
    }
    if (confirmed) {
      try {
        triggerHaptic("warning")
      } catch {}
      clearCurrent()
    }
  }

  const empty =
    scope === "tag"
      ? { text: "暂无已屏蔽标签", systemImage: "tag" }
      : { text: "暂无已屏蔽用户", systemImage: "person.crop.circle.badge.xmark" }

  const currentCount =
    scope === "tag" ? blocklist.blockedTags.length : blocklist.blockedUsers.length

  const user = session.user
  const avatarURL = user?.profile_image_urls?.px_170x170 ?? null
  const { ambientBackground } = useExperimentalAmbientPalette(avatarURL, true)

  const fullTitle = `屏蔽设置 · ${scope === "tag" ? "标签" : "用户"}`
  const navTitle = !isAppleMusic ? fullTitle : "屏蔽设置"

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle={isFullScreenPad ? "" : navTitle}
      navigationBarTitleDisplayMode="inline"
      toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
      toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
      toolbar={{
        principal: isFullScreenPad ? undefined : (
          <Text font="title2" fontWeight="bold">
            {navTitle}
          </Text>
        ),
        topBarTrailing: isFullScreenPad
          ? [
              <Menu
                key="blocked-settings-wide-menu"
                label={
                  <HStack alignment="center" spacing={4}>
                    <Text font="subheadline" fontWeight="semibold">
                      {fullTitle}
                    </Text>
                    <Image
                      systemName="chevron.down"
                      font="caption2"
                      foregroundStyle="secondaryLabel"
                    />
                  </HStack>
                }
              >
                <Picker
                  title="屏蔽类型"
                  value={scope}
                  onChanged={(value: string) => {
                    setScope(value as BlockedScope)
                  }}
                >
                  <Label tag="tag" title="屏蔽标签" systemImage="tag" />
                  <Label tag="user" title="屏蔽用户" systemImage="person.crop.circle.badge.xmark" />
                </Picker>
                <Button
                  title={`清空已屏蔽${scope === "tag" ? "标签" : "用户"}`}
                  systemImage="trash"
                  role="destructive"
                  disabled={currentCount === 0}
                  action={handleClearConfirm}
                />
              </Menu>,
            ]
          : [
              isAppleMusic ? (
                <Button
                  key="clear-button"
                  disabled={currentCount === 0}
                  action={handleClearConfirm}
                >
                  <Image
                    systemName="trash"
                    foregroundStyle={currentCount === 0 ? "secondaryLabel" : "systemRed"}
                  />
                </Button>
              ) : (
                <Menu key="more-menu" label={<Image systemName="ellipsis.circle" />}>
                  <Picker
                    title="屏蔽类型"
                    value={scope}
                    onChanged={(value: string) => {
                      setScope(value as BlockedScope)
                    }}
                  >
                    <Label tag="tag" title="屏蔽标签" systemImage="tag" />
                    <Label tag="user" title="屏蔽用户" systemImage="person.crop.circle.badge.xmark" />
                  </Picker>
                  <Button
                    title={`清空已屏蔽${scope === "tag" ? "标签" : "用户"}`}
                    systemImage="trash"
                    role="destructive"
                    disabled={currentCount === 0}
                    action={handleClearConfirm}
                  />
                </Menu>
              ),
            ],
      }}
    >
      {typeof ambientBackground === "object" && ambientBackground !== null ? (
        ambientBackground
      ) : (
        <Rectangle fill={ambientBackground ?? "clear"} ignoresSafeArea={true} />
      )}
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {currentCount === 0 ? (
          <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <EmptyView text={empty.text} systemImage={empty.systemImage} />
          </ScrollView>
        ) : (
          <List
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            scrollContentBackground={ambientBackground ? "hidden" : undefined}
            toolbarBackground={PAGE_TOOLBAR_BACKGROUND}
            toolbarBackgroundVisibility={PAGE_TOOLBAR_BACKGROUND_VISIBILITY}
            contentMargins={{
              edges: ["top", "horizontal"],
              insets: { top: 0, leading: 8, bottom: 0, trailing: 8 },
              placement: "scrollContent",
            }}
          >
            {scope === "tag" ? (
              <Section header={<Text>已屏蔽标签（{blocklist.blockedTags.length}）</Text>}>
                {blocklist.blockedTags.map((tag) => (
                  <BlockedTagRow
                    key={tag}
                    tag={tag}
                    onRemove={() => setBlocklist(unblockTag(tag))}
                  />
                ))}
              </Section>
            ) : (
              <Section header={<Text>已屏蔽用户（{blocklist.blockedUsers.length}）</Text>}>
                {blocklist.blockedUsers.map((user) => (
                  <BlockedUserRow
                    key={user.id}
                    user={user}
                    onRemove={() => setBlocklist(unblockUser(user.id))}
                  />
                ))}
              </Section>
            )}
          </List>
        )}
      </VStack>
  </ZStack>
  )
}

function BlockedTagRow(props: { tag: string; onRemove: () => void }) {
  const { tag, onRemove } = props
  return (
    <HStack
      alignment="center"
      spacing={10}
      padding={{ vertical: 1 }}
      trailingSwipeActions={{
        allowsFullSwipe: true,
        actions: [
          <Button
            key="delete"
            title=""
            systemImage="trash"
            role="destructive"
            action={onRemove}
          />,
        ],
      }}
    >
      <Image systemName="tag.fill" font="subheadline" foregroundStyle="tintColor" />
      <Text font="body" frame={{ maxWidth: "infinity", alignment: "leading" }} lineLimit={1}>
        {tag}
      </Text>
    </HStack>
  )
}

function BlockedUserRow(props: { user: BlockedUser; onRemove: () => void }) {
  const { user, onRemove } = props
  const rowTint = appCustomTintBackground()
  return (
    <HStack
      alignment="center"
      spacing={8}
      padding={{ vertical: 1 }}
      listRowBackground={rowTint ? <Rectangle fill={rowTint} /> : undefined}
      trailingSwipeActions={{
        allowsFullSwipe: true,
        actions: [
          <Button
            key="delete"
            title=""
            systemImage="trash"
            role="destructive"
            action={onRemove}
          />,
        ],
      }}
    >
      <AppNavigationLink value={`user:${user.id}`} frame={{ maxWidth: "infinity" }}>
        <HStack spacing={8} alignment="center">
          <AvatarImage url={user.avatarURL ?? null} size={24} />
          <VStack alignment="leading" spacing={1}>
            <Text font="subheadline" fontWeight="medium" lineLimit={1}>
              {user.name}
            </Text>
            <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
              {user.account ? `@${user.account}` : `UID: ${user.id}`}
            </Text>
          </VStack>
        </HStack>
      </AppNavigationLink>
    </HStack>
  )
}
