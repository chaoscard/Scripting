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
  TextField,
  Toggle,
  VStack,
  useState,
  type Color,
} from "scripting"
import { triggerHaptic } from "../../platform/haptics"
import { useFilter, useSettings } from "../../store"
import {
  FILTERABLE_CATEGORIES,
  isFilterActive,
  type FilterScope,
  type GalleryCategory,
  type SearchFilter,
} from "../../types"
import {
  categoryColor,
  categoryLabel,
  RADIUS,
  sheetDetents,
  SPACING,
  unifiedTopBar,
} from "../theme"

export interface FilterSheetViewProps {
  initialScope?: FilterScope
  onClose: () => void
  onApplied?: (scope: FilterScope, filter: SearchFilter) => void
}

const SCOPE_LABELS: Record<FilterScope, string> = {
  search: "搜索",
  global: "全局",
  watched: "关注",
}

export function FilterSheetView(props: FilterSheetViewProps) {
  const { initialScope = "search", onClose, onApplied } = props
  const [scope, setScope] = useState<FilterScope>(initialScope)
  const [filter, updateFilter, resetCurrentFilter] = useFilter(scope)
  const [settings] = useSettings()

  const active = isFilterActive(filter)

  function patchFilter(patch: Partial<SearchFilter>) {
    const next: SearchFilter = {
      ...filter,
      ...patch,
    }
    updateFilter(next)
    onApplied?.(scope, next)
  }

  function toggleCategory(cat: GalleryCategory) {
    triggerHaptic("selection")
    const currentlyExcluded = Boolean(filter.excludedCategories[cat])
    const nextExcluded = {
      ...filter.excludedCategories,
      [cat]: !currentlyExcluded,
    }
    if (!nextExcluded[cat]) {
      delete nextExcluded[cat]
    }
    patchFilter({ excludedCategories: nextExcluded })
  }

  function handleReset() {
    triggerHaptic("warning")
    resetCurrentFilter()
    onApplied?.(scope, {
      ...filter,
      excludedCategories: {},
      advanced: false,
      onlyWithTorrents: false,
      showExpunged: false,
      minRatingEnabled: false,
      minRating: 2,
      pageRangeEnabled: false,
      minPages: "",
      maxPages: "",
      disableDefaultLanguageFilter: false,
      disableDefaultUploaderFilter: false,
      disableDefaultTagsFilter: false,
    })
  }

  const categoryRows: Array<[GalleryCategory, GalleryCategory | null]> = []
  for (let i = 0; i < FILTERABLE_CATEGORIES.length; i += 2) {
    categoryRows.push([
      FILTERABLE_CATEGORIES[i],
      FILTERABLE_CATEGORIES[i + 1] ?? null,
    ])
  }

  return (
    <NavigationStack presentationDetents={sheetDetents(["large"])}>
      <Form
        navigationTitle="高级筛选"
        navigationBarTitleDisplayMode="inline"
        {...unifiedTopBar()}
        toolbar={{
          topBarLeading: [
            <Button
              key="filter-close"
              title="完成"
              action={onClose}
            />,
          ],
          topBarTrailing: [
            <Button
              key="filter-reset"
              title="重置"
              role="destructive"
              disabled={!active}
              action={handleReset}
            />,
          ],
        }}
      >
        <Section
          header={<Text>应用范围</Text>}
          footer={
            <Text>
              点击分类胶囊可切换「显示」或「排除」（半透明划线表示在结果中排除该分类）。
            </Text>
          }
        >
          <Picker
            title="筛选范围"
            pickerStyle="segmented"
            value={scope}
            onChanged={(val: string) => {
              triggerHaptic("selection")
              setScope(val as FilterScope)
            }}
          >
            <Text key="search" tag="search">{SCOPE_LABELS.search}</Text>
            <Text key="global" tag="global">{SCOPE_LABELS.global}</Text>
            <Text key="watched" tag="watched">{SCOPE_LABELS.watched}</Text>
          </Picker>

          <VStack spacing={SPACING.sm} padding={{ vertical: 6 }}>
            {categoryRows.map(([left, right]) => (
              <HStack key={`cat-row-${left}`} spacing={SPACING.sm}>
                <CategoryToggleChip
                  category={left}
                  excluded={Boolean(filter.excludedCategories[left])}
                  host={settings.host}
                  onToggle={() => toggleCategory(left)}
                />
                {right ? (
                  <CategoryToggleChip
                    category={right}
                    excluded={Boolean(filter.excludedCategories[right])}
                    host={settings.host}
                    onToggle={() => toggleCategory(right)}
                  />
                ) : (
                  <Spacer />
                )}
              </HStack>
            ))}
          </VStack>
        </Section>

        <Section header={<Text>高级选项</Text>}>
          <Toggle
            title="启用高级筛选条件"
            value={filter.advanced}
            onChanged={(val: boolean) => {
              triggerHaptic("selection")
              patchFilter({ advanced: val })
            }}
          />
        </Section>

        {filter.advanced ? (
          <>
            <Section header={<Text>内容条件</Text>}>
              <Toggle
                title="仅显示包含种子的画廊"
                value={filter.onlyWithTorrents}
                onChanged={(val: boolean) => patchFilter({ onlyWithTorrents: val })}
              />
              <Toggle
                title="显示已删除的画廊 (Expunged)"
                value={filter.showExpunged}
                onChanged={(val: boolean) => patchFilter({ showExpunged: val })}
              />
            </Section>

            <Section header={<Text>评分与页数</Text>}>
              <Toggle
                title="设置最低评分"
                value={filter.minRatingEnabled}
                onChanged={(val: boolean) => patchFilter({ minRatingEnabled: val })}
              />
              {filter.minRatingEnabled ? (
                <Picker
                  title="最低星级"
                  pickerStyle="menu"
                  value={filter.minRating}
                  onChanged={(val: number) => patchFilter({ minRating: val })}
                >
                  <Text key="r2" tag={2}>2 星及以上</Text>
                  <Text key="r3" tag={3}>3 星及以上</Text>
                  <Text key="r4" tag={4}>4 星及以上</Text>
                  <Text key="r5" tag={5}>5 星</Text>
                </Picker>
              ) : null}

              <Toggle
                title="设置页数范围"
                value={filter.pageRangeEnabled}
                onChanged={(val: boolean) => patchFilter({ pageRangeEnabled: val })}
              />
              {filter.pageRangeEnabled ? (
                <HStack alignment="center" spacing={SPACING.sm}>
                  <Text font="subheadline" foregroundStyle="secondaryLabel">
                    页数
                  </Text>
                  <TextField
                    title="最少"
                    prompt="最少页数"
                    value={filter.minPages}
                    keyboardType="numberPad"
                    onChanged={(val: string) =>
                      patchFilter({ minPages: val.replace(/[^0-9]/g, "") })
                    }
                  />
                  <Text foregroundStyle="tertiaryLabel">—</Text>
                  <TextField
                    title="最多"
                    prompt="最多页数"
                    value={filter.maxPages}
                    keyboardType="numberPad"
                    onChanged={(val: string) =>
                      patchFilter({ maxPages: val.replace(/[^0-9]/g, "") })
                    }
                  />
                </HStack>
              ) : null}
            </Section>

            <Section
              header={<Text>站点默认过滤器</Text>}
              footer={<Text>禁用你在 E-Hentai 账号设置中配置的默认屏蔽规则。</Text>}
            >
              <Toggle
                title="禁用默认语言过滤"
                value={filter.disableDefaultLanguageFilter}
                onChanged={(val: boolean) =>
                  patchFilter({ disableDefaultLanguageFilter: val })
                }
              />
              <Toggle
                title="禁用默认上传者过滤"
                value={filter.disableDefaultUploaderFilter}
                onChanged={(val: boolean) =>
                  patchFilter({ disableDefaultUploaderFilter: val })
                }
              />
              <Toggle
                title="禁用默认标签过滤"
                value={filter.disableDefaultTagsFilter}
                onChanged={(val: boolean) =>
                  patchFilter({ disableDefaultTagsFilter: val })
                }
              />
            </Section>
          </>
        ) : null}

        <Section>
          <Button
            title="重置当前范围筛选"
            role="destructive"
            tint="systemRed"
            disabled={!active}
            action={handleReset}
          />
        </Section>
      </Form>
    </NavigationStack>
  )
}

function CategoryToggleChip(props: {
  category: GalleryCategory
  excluded: boolean
  host: "ehentai" | "exhentai"
  onToggle: () => void
}) {
  const { category, excluded, host, onToggle } = props
  const bgColor = categoryColor(category, host)

  return (
    <Button
      buttonStyle="plain"
      action={onToggle}
      frame={{ maxWidth: "infinity" }}
    >
      <HStack
        alignment="center"
        spacing={6}
        padding={{ horizontal: 10, vertical: 9 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        background={{
          style: excluded ? ("tertiarySystemFill" as Color) : bgColor,
          shape: { type: "rect", cornerRadius: RADIUS.sm },
        }}
        opacity={excluded ? 0.6 : 1}
      >
        <Image
          systemName={excluded ? "eye.slash" : "checkmark.circle.fill"}
          font="caption"
          foregroundStyle={excluded ? "secondaryLabel" : "#FFFFFF"}
        />
        <VStack alignment="leading" spacing={1}>
          <Text
            font="caption"
            fontWeight="bold"
            foregroundStyle={excluded ? "secondaryLabel" : "#FFFFFF"}
            strikethrough={excluded ? "secondaryLabel" : undefined}
            lineLimit={1}
          >
            {categoryLabel(category, true)}
          </Text>
          <Text
            font="caption2"
            foregroundStyle={excluded ? "tertiaryLabel" : ("rgba(255,255,255,0.82)" as Color)}
            lineLimit={1}
          >
            {category}
          </Text>
        </VStack>
      </HStack>
    </Button>
  )
}
