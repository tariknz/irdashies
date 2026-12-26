import { useState, useRef, useCallback, useMemo } from 'react';
import type {
  DriverTagSettings,
  TagGroup,
  DriverTagEntry,
} from '@irdashies/types';
import {
  CaretUpIcon,
  CaretDownIcon,
  MagnifyingGlassIcon,
  XCircleIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { PRESET_DRIVER_TAGS } from '../../../constants/driverTagBadges';
import { renderDriverIcon } from '@irdashies/utils/driverIcons';
import { IconPicker } from '../IconPicker';
import { GroupSelect } from './GroupSelect';
import { useDriverTagGlobalSettings } from './useDriverTagGlobalSettings';
import { useT } from '@irdashies/i18n';

type IconMode = 'name' | 'image';

interface EntryDraft {
  uiKey: string;
  id: string;
  name: string;
  label: string;
  groupId: string;
}

const toEntryDraft = (e: DriverTagEntry, key: string): EntryDraft => ({
  uiKey: key,
  id: e.id ?? '',
  name: e.name ?? '',
  label: e.label ?? '',
  groupId: e.groupId,
});

export const DriverTagsSettings = () => {
  const t = useT('settings');
  const { tagSettings, loading, saveTagSettings } =
    useDriverTagGlobalSettings();

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const [editingGroupColor, setEditingGroupColor] = useState<
    number | undefined
  >(undefined);
  const [editingGroupIcon, setEditingGroupIcon] = useState<string | undefined>(
    undefined
  );
  const [editingGroupIconMode, setEditingGroupIconMode] =
    useState<IconMode>('name');
  const [pendingNewGroup, setPendingNewGroup] = useState<{ id: string } | null>(
    null
  );
  const [entryDrafts, setEntryDrafts] = useState<EntryDraft[]>([]);
  const [entryError, setEntryError] = useState<{
    key: string;
    field: 'id' | 'name';
  } | null>(null);
  const [activeGroupFilter, setActiveGroupFilter] = useState<string | null>(
    null
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [sortField, setSortField] = useState<
    'id' | 'name' | 'label' | 'groupId' | null
  >(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const settings: DriverTagSettings = tagSettings;

  const updateDashboard = useCallback(
    (next: DriverTagSettings) => {
      saveTagSettings(next);
    },
    [saveTagSettings]
  );

  const updateGroup = useCallback(
    (id: string, patch: Partial<TagGroup>) => {
      updateDashboard({
        ...settings,
        groups: settings.groups.map((g) =>
          g.id === id ? { ...g, ...patch } : g
        ),
      });
    },
    [settings, updateDashboard]
  );

  const removeGroup = useCallback(
    (id: string) => {
      updateDashboard({
        ...settings,
        groups: settings.groups.filter((g) => g.id !== id),
        entries: (settings.entries ?? []).filter((e) => e.groupId !== id),
      });
    },
    [settings, updateDashboard]
  );

  const addGroup = useCallback(() => {
    const id = `custom-${Date.now()}`;
    setPendingNewGroup({ id });
    setEditingGroupId(id);
    setEditingGroupName('');
    setEditingGroupColor(0xff0000);
    setEditingGroupIcon(undefined);
    setEditingGroupIconMode('name');
  }, []);

  // Entry management
  const committedEntries = useMemo(
    () => settings.entries ?? [],
    [settings.entries]
  );

  const syncedDrafts = useMemo(() => {
    // Committed entries first in their saved order; use draft value if being edited
    const committed = committedEntries.map((entry, idx) => {
      const key = entry.id
        ? `id-${entry.id}`
        : entry.name
          ? `name-${entry.name}`
          : `group-${entry.groupId}-${idx}`;
      return (
        entryDrafts.find((d) => d.uiKey === key) ?? toEntryDraft(entry, key)
      );
    });
    // New (uncommitted) drafts appear at the bottom, in insertion order
    const newDrafts = entryDrafts.filter((d) => d.uiKey.startsWith('new-'));
    return [...committed, ...newDrafts];
  }, [committedEntries, entryDrafts]);

  const addEntry = useCallback(() => {
    const key = `new-${Date.now()}`;
    const firstGroup =
      PRESET_DRIVER_TAGS[0]?.id ?? settings.groups[0]?.id ?? '';
    const defaultGroup = activeGroupFilter ?? firstGroup;
    setEntryDrafts((prev) => [
      ...prev,
      { uiKey: key, id: '', name: '', label: '', groupId: defaultGroup },
    ]);
  }, [settings.groups, activeGroupFilter]);

  const updateEntryDraft = useCallback(
    (key: string, field: 'id' | 'name' | 'label', value: string) => {
      setEntryError((prev) => (prev?.key === key ? null : prev));
      setEntryDrafts((prev) => {
        const exists = prev.some((d) => d.uiKey === key);
        if (exists) {
          return prev.map((d) =>
            d.uiKey === key ? { ...d, [field]: value } : d
          );
        }
        // Promote committed entry to an editable draft on first edit
        const source = syncedDrafts.find((d) => d.uiKey === key);
        if (!source) return prev;
        return [...prev, { ...source, [field]: value }];
      });
    },
    [syncedDrafts]
  );

  const updateEntryGroup = useCallback(
    (key: string, groupId: string) => {
      setEntryDrafts((prev) =>
        prev.map((d) => (d.uiKey === key ? { ...d, groupId } : d))
      );
      // Also persist the group change immediately
      const draft = syncedDrafts.find((d) => d.uiKey === key);
      if (!draft) return;
      const existing = committedEntries.find((e, idx) => {
        const eKey = e.id
          ? `id-${e.id}`
          : e.name
            ? `name-${e.name}`
            : `group-${e.groupId}-${idx}`;
        return eKey === key;
      });
      if (existing) {
        updateDashboard({
          ...settings,
          entries: committedEntries.map((e) =>
            e === existing ? { ...e, groupId } : e
          ),
        });
      }
    },
    [syncedDrafts, committedEntries, settings, updateDashboard]
  );

  const removeEntry = useCallback(
    (key: string) => {
      setEntryDrafts((prev) => prev.filter((d) => d.uiKey !== key));
      const existing = committedEntries.find((e, idx) => {
        const eKey = e.id
          ? `id-${e.id}`
          : e.name
            ? `name-${e.name}`
            : `group-${e.groupId}-${idx}`;
        return eKey === key;
      });
      if (existing) {
        updateDashboard({
          ...settings,
          entries: committedEntries.filter((e) => e !== existing),
        });
      }
    },
    [committedEntries, settings, updateDashboard]
  );

  const commitEntryDraft = useCallback(
    (key: string) => {
      const draft = entryDrafts.find((d) => d.uiKey === key);
      if (!draft) return;

      if (key.startsWith('new-')) {
        if (!draft.id.trim() && !draft.name.trim()) return;

        const trimmedId = draft.id.trim();
        const trimmedName = draft.name.trim();
        const duplicate = committedEntries.find(
          (e) =>
            (trimmedId && e.id && e.id === trimmedId) ||
            (trimmedName && e.name && e.name === trimmedName)
        );
        if (duplicate) {
          const conflictField =
            trimmedId && duplicate.id === trimmedId ? 'id' : 'name';
          setEntryDrafts((prev) =>
            prev.map((d) =>
              d.uiKey === key ? { ...d, [conflictField]: '' } : d
            )
          );
          setEntryError({ key, field: conflictField });
          return;
        }

        updateDashboard({
          ...settings,
          entries: [
            ...(settings.entries ?? []),
            {
              ...(draft.id.trim() ? { id: draft.id.trim() } : {}),
              ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
              ...(draft.label.trim() ? { label: draft.label.trim() } : {}),
              groupId: draft.groupId,
            },
          ],
        });
        setEntryDrafts((prev) => prev.filter((d) => d.uiKey !== key));
      } else {
        const existing = committedEntries.find((e, idx) => {
          const eKey = e.id
            ? `id-${e.id}`
            : e.name
              ? `name-${e.name}`
              : `group-${e.groupId}-${idx}`;
          return eKey === key;
        });
        if (!existing) return;
        const trimmedId = draft.id.trim();
        const trimmedName = draft.name.trim();
        const duplicate = committedEntries.find(
          (e) =>
            e !== existing &&
            ((trimmedId && e.id && e.id === trimmedId) ||
              (trimmedName && e.name && e.name === trimmedName))
        );
        if (duplicate) {
          const conflictField =
            trimmedId && duplicate.id === trimmedId ? 'id' : 'name';
          const originalValue =
            (conflictField === 'id' ? existing.id : existing.name) ?? '';
          setEntryDrafts((prev) =>
            prev.map((d) =>
              d.uiKey === key ? { ...d, [conflictField]: originalValue } : d
            )
          );
          setEntryError({ key, field: conflictField });
          return;
        }
        updateDashboard({
          ...settings,
          entries: committedEntries.map((e) =>
            e === existing
              ? {
                  ...e,
                  id: draft.id.trim() || undefined,
                  name: draft.name.trim() || undefined,
                  label: draft.label.trim() || undefined,
                }
              : e
          ),
        });
        setEntryDrafts((prev) => prev.filter((d) => d.uiKey !== key));
      }
    },
    [entryDrafts, settings, committedEntries, updateDashboard]
  );

  const renderIcon = (
    icon: unknown,
    size: number,
    className?: string,
    colorNum?: number,
    style?: React.CSSProperties,
    fallbackStyle?: React.CSSProperties,
    weight?: string
  ) =>
    renderDriverIcon(
      icon,
      t,
      size,
      className,
      colorNum,
      style,
      fallbackStyle,
      weight
    );

  const handleSort = useCallback(
    (field: 'id' | 'name' | 'label' | 'groupId') => {
      if (sortField === field) {
        setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortField(field);
        setSortDirection('asc');
      }
    },
    [sortField]
  );

  // Twitch and YouTube are names; the other two are words.
  const presetTags = useMemo(
    () =>
      PRESET_DRIVER_TAGS.map((preset) => ({
        ...preset,
        name:
          preset.id === 'dangerous' || preset.id === 'friend'
            ? t(`driverTags.defaultGroup.${preset.id}`)
            : preset.name,
      })),
    [t]
  );
  const allGroups = useMemo(
    () => [...presetTags, ...(settings.groups ?? [])],
    [presetTags, settings.groups]
  );

  const filteredEntries = useMemo(() => {
    const groupFiltered = syncedDrafts.filter((r) =>
      activeGroupFilter ? r.groupId === activeGroupFilter : true
    );
    if (!searchText.trim()) return groupFiltered;
    const lower = searchText.toLowerCase();
    return groupFiltered.filter((r) => {
      const groupName = allGroups.find((g) => g.id === r.groupId)?.name ?? '';
      return (
        r.id.toLowerCase().includes(lower) ||
        r.name.toLowerCase().includes(lower) ||
        r.label.toLowerCase().includes(lower) ||
        groupName.toLowerCase().includes(lower)
      );
    });
  }, [syncedDrafts, activeGroupFilter, searchText, allGroups]);

  const sortedFilteredEntries = useMemo(() => {
    const newDrafts = filteredEntries.filter((e) => e.uiKey.startsWith('new-'));
    const committed = filteredEntries.filter(
      (e) => !e.uiKey.startsWith('new-')
    );
    if (!sortField) return filteredEntries;
    const sorted = [...committed].sort((a, b) => {
      let aVal: string;
      let bVal: string;
      if (sortField === 'groupId') {
        aVal = allGroups.find((g) => g.id === a.groupId)?.name ?? '';
        bVal = allGroups.find((g) => g.id === b.groupId)?.name ?? '';
      } else {
        aVal = a[sortField] ?? '';
        bVal = b[sortField] ?? '';
      }
      const cmp = aVal.localeCompare(bVal);
      return sortDirection === 'asc' ? cmp : -cmp;
    });
    return [...sorted, ...newDrafts];
  }, [filteredEntries, sortField, sortDirection, allGroups]);

  if (loading) {
    return (
      <div className="p-4 text-slate-400">{t('common:action.loading')}</div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="border-b border-slate-700 px-1 pb-5 pt-1">
        <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
          {t('driverTags.title')}
        </h2>
        <p className="text-slate-400">{t('driverTags.description')}</p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto space-y-6 pt-5 pr-1 [scrollbar-gutter:stable]">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-medium text-slate-200">
              {t('driverTags.displayStyle.label')}
            </h3>
          </div>

          <div className="mt-4">
            <select
              value={
                settings.display?.displayStyle === 'tag'
                  ? 'tag'
                  : settings.display?.iconWeight === 'fill'
                    ? 'badge-fill'
                    : 'badge-regular'
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'tag') {
                  updateDashboard({
                    ...settings,
                    display: {
                      ...(settings.display ?? { enabled: false }),
                      displayStyle: 'tag',
                      widthPx: settings.display?.widthPx ?? 6,
                    },
                  });
                } else {
                  updateDashboard({
                    ...settings,
                    display: {
                      ...(settings.display ?? { enabled: false }),
                      displayStyle: 'badge',
                      widthPx: undefined,
                      iconWeight: val === 'badge-fill' ? 'fill' : 'regular',
                    },
                  });
                }
              }}
              className="settings-field w-full"
            >
              <option value="badge-fill">
                {t('driverTags.displayStyle.badgesFilled')}
              </option>
              <option value="badge-regular">
                {t('driverTags.displayStyle.badgesOutlined')}
              </option>
              <option value="tag">{t('driverTags.displayStyle.tags')}</option>
            </select>
          </div>
        </div>

        <div className="space-y-4 pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg">{t('driverTags.defaultGroups')}</h3>
          </div>

          <div className="flex items-center justify-between gap-3 ps-4">
            {presetTags.map((preset) => (
              <div
                key={preset.id}
                className="inline-flex items-center gap-2 px-2 py-1 rounded bg-slate-800 text-sm text-slate-100"
              >
                {settings.display?.displayStyle === 'tag' ? (
                  <span
                    style={{
                      display: 'inline-block',
                      width: 16,
                      height: 16,
                      borderRadius: 6,
                      background: `#${(preset.color & 0xffffff).toString(16).padStart(6, '0')}`,
                    }}
                  />
                ) : (
                  <span
                    className="inline-flex items-center justify-center w-8 h-8 text-xl leading-none"
                    aria-hidden="true"
                  >
                    {renderIcon(
                      preset.icon,
                      24,
                      undefined,
                      preset.color,
                      undefined,
                      undefined,
                      settings.display?.iconWeight
                    )}
                  </span>
                )}
                <span className="whitespace-nowrap">{preset.name}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-4 pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg">{t('driverTags.customGroups')}</h3>
            <button
              onClick={addGroup}
              className="min-h-9 rounded-md bg-accent-500 px-3 py-1.5 text-sm text-on-accent hover:bg-accent-600"
            >
              {t('driverTags.addGroup')}
            </button>
          </div>
          <div className="pt-3 ps-4">
            <div className="flex flex-col gap-2">
              {[
                ...(settings.groups ?? []),
                ...(pendingNewGroup
                  ? [{ id: pendingNewGroup.id, name: '', color: 0xff0000 }]
                  : []),
              ].map((g) => (
                <div
                  key={g.id}
                  className="inline-flex items-center gap-3 px-2 py-2 min-h-12 rounded bg-slate-700 text-sm text-slate-100"
                >
                  {editingGroupId === g.id ? (
                    <div className="flex w-full flex-wrap items-center gap-3">
                      <input
                        value={editingGroupName}
                        onChange={(e) => setEditingGroupName(e.target.value)}
                        placeholder={t('driverTags.groupName')}
                        className="settings-field min-w-0 flex-1 basis-40"
                      />
                      {settings.display?.displayStyle === 'tag' ? (
                        <>
                          <input
                            type="color"
                            value={
                              editingGroupColor != null
                                ? `#${(editingGroupColor & 0xffffff).toString(16).padStart(6, '0')}`
                                : '#ff0000'
                            }
                            onChange={(e) =>
                              setEditingGroupColor(
                                parseInt(e.target.value.replace('#', ''), 16)
                              )
                            }
                            className="w-10 h-6 p-0 border-0 rounded cursor-pointer"
                          />
                          <span
                            style={{
                              display: 'inline-block',
                              width: 20,
                              height: 20,
                              borderRadius: 6,
                              background:
                                editingGroupColor != null
                                  ? `#${(editingGroupColor & 0xffffff).toString(16).padStart(6, '0')}`
                                  : '#ff0000',
                            }}
                          />
                        </>
                      ) : (
                        <>
                          <div className="flex gap-1">
                            <button
                              onClick={() => {
                                setEditingGroupIconMode('name');
                                if (
                                  typeof editingGroupIcon === 'string' &&
                                  editingGroupIcon.startsWith('data:')
                                )
                                  setEditingGroupIcon(undefined);
                              }}
                              aria-pressed={editingGroupIconMode === 'name'}
                              className="settings-button aria-pressed:border-accent-400 aria-pressed:bg-accent-400/10 aria-pressed:text-accent-200"
                            >
                              {t('driverTags.icon')}
                            </button>
                            <button
                              onClick={() => {
                                setEditingGroupIconMode('image');
                                if (
                                  typeof editingGroupIcon === 'string' &&
                                  !editingGroupIcon.startsWith('data:')
                                )
                                  setEditingGroupIcon(undefined);
                              }}
                              aria-pressed={editingGroupIconMode === 'image'}
                              className="settings-button aria-pressed:border-accent-400 aria-pressed:bg-accent-400/10 aria-pressed:text-accent-200"
                            >
                              {t('driverTags.customImage')}
                            </button>
                          </div>
                          {editingGroupIconMode === 'name' ? (
                            <>
                              <IconPicker
                                value={
                                  typeof editingGroupIcon === 'string' &&
                                  !editingGroupIcon.startsWith('data:')
                                    ? editingGroupIcon || undefined
                                    : undefined
                                }
                                onChange={(iconName) =>
                                  setEditingGroupIcon(iconName)
                                }
                                color={editingGroupColor}
                                weight={settings.display?.iconWeight}
                              />
                              <input
                                type="color"
                                value={`#${((editingGroupColor ?? 0xffffff) & 0xffffff).toString(16).padStart(6, '0')}`}
                                onChange={(e) =>
                                  setEditingGroupColor(
                                    parseInt(
                                      e.target.value.replace('#', ''),
                                      16
                                    )
                                  )
                                }
                                className="w-10 h-6 p-0 border-0 rounded cursor-pointer"
                              />
                            </>
                          ) : (
                            <>
                              <input
                                ref={(el) => {
                                  fileInputRef.current = el;
                                }}
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  const reader = new FileReader();
                                  reader.onload = () =>
                                    setEditingGroupIcon(
                                      reader.result as string
                                    );
                                  reader.readAsDataURL(f);
                                }}
                                className="hidden"
                              />
                              <button
                                onClick={() => fileInputRef.current?.click()}
                                className="settings-button"
                              >
                                {t('driverTags.selectAnImage')}
                              </button>
                              {typeof editingGroupIcon === 'string' &&
                                editingGroupIcon.startsWith('data:') && (
                                  <div style={{ width: 24, height: 24 }}>
                                    <img
                                      src={editingGroupIcon}
                                      alt={t('driverTags.imagePreview.alt')}
                                      className="object-contain"
                                    />
                                  </div>
                                )}
                            </>
                          )}
                        </>
                      )}
                      <div className="flex gap-2">
                        <button
                          disabled={!editingGroupName.trim()}
                          onClick={() => {
                            const iconToSave =
                              editingGroupIconMode === 'image'
                                ? typeof editingGroupIcon === 'string' &&
                                  editingGroupIcon.startsWith('data:')
                                  ? editingGroupIcon
                                  : undefined
                                : typeof editingGroupIcon === 'string' &&
                                    editingGroupIcon.trim()
                                  ? editingGroupIcon.trim()
                                  : undefined;
                            if (pendingNewGroup?.id === g.id) {
                              updateDashboard({
                                ...settings,
                                groups: [
                                  ...(settings.groups ?? []),
                                  {
                                    id: g.id,
                                    name: editingGroupName,
                                    color: editingGroupColor ?? 0xff0000,
                                    icon: iconToSave,
                                  },
                                ],
                              });
                              setPendingNewGroup(null);
                            } else {
                              updateGroup(g.id, {
                                name: editingGroupName,
                                icon: iconToSave,
                                color: editingGroupColor,
                              });
                            }
                            setEditingGroupId(null);
                            setEditingGroupIcon(undefined);
                            setEditingGroupColor(undefined);
                          }}
                          className="min-h-9 rounded-md bg-accent-500 px-3 py-1.5 text-sm text-on-accent transition-colors hover:bg-accent-600 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {t('common:action.save')}
                        </button>
                        <button
                          onClick={() => {
                            if (pendingNewGroup?.id === g.id) {
                              setPendingNewGroup(null);
                            }
                            setEditingGroupId(null);
                            setEditingGroupIcon(undefined);
                            setEditingGroupColor(undefined);
                          }}
                          className="settings-button"
                        >
                          {t('common:action.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {settings.display?.displayStyle === 'tag' ? (
                        <span
                          style={{
                            display: 'inline-block',
                            width: 16,
                            height: 16,
                            borderRadius: 6,
                            background: g.color
                              ? `#${(g.color & 0xffffff).toString(16).padStart(6, '0')}`
                              : '#888',
                          }}
                        />
                      ) : g.icon &&
                        typeof g.icon === 'string' &&
                        g.icon.startsWith('data:') ? (
                        <span
                          className="inline-flex items-center justify-center w-8 h-8 text-xl leading-none"
                          aria-hidden="true"
                        >
                          <div style={{ width: 24, height: 24 }}>
                            <img
                              src={g.icon}
                              alt={g.name}
                              className="object-contain"
                            />
                          </div>
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center justify-center w-8 h-8 text-xl leading-none"
                          aria-hidden="true"
                        >
                          {renderIcon(
                            g.icon,
                            24,
                            undefined,
                            g.color,
                            undefined,
                            undefined,
                            settings.display?.iconWeight
                          )}
                        </span>
                      )}
                      <span className="whitespace-nowrap">{g.name}</span>
                      <div className="ml-auto flex-none inline-flex items-center gap-2">
                        <button
                          onClick={() => {
                            setEditingGroupId(g.id);
                            setEditingGroupName(g.name);
                            setEditingGroupIcon(g.icon);
                            setEditingGroupColor(g.color);
                            setEditingGroupIconMode(
                              typeof g.icon === 'string' &&
                                g.icon.startsWith('data:')
                                ? 'image'
                                : 'name'
                            );
                          }}
                          className="min-h-8 flex-none px-3 py-1 text-sm text-slate-300 hover:bg-settings-hover rounded-md"
                        >
                          {t('common:action.edit')}
                        </button>
                        <button
                          onClick={() => removeGroup(g.id)}
                          className="min-h-8 flex-none px-3 py-1 text-sm text-red-300 hover:bg-red-950/40 rounded-md"
                        >
                          {t('common:action.delete')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="pt-4">
          <h3 className="text-lg">{t('driverTags.assignments.title')}</h3>
          <p className="text-sm text-slate-400">
            {t('driverTags.assignments.description')}
          </p>

          <div className="space-y-4 pt-4">
            <div className="flex items-center justify-center gap-2 mb-3 flex-wrap">
              <button
                onClick={() => setActiveGroupFilter(null)}
                aria-pressed={activeGroupFilter === null}
                className={`px-3 py-1 rounded font-medium transition-colors shadow-sm ${activeGroupFilter === null ? 'bg-accent-500 text-on-accent ring-2 ring-accent-300' : 'bg-slate-700 text-slate-200 hover:bg-settings-hover'}`}
              >
                {t('driverTags.allGroups')}
              </button>
              {presetTags.map((g) => {
                const override = settings.presetOverrides?.[g.id];
                const colorNum = override?.color ?? g.color;
                const icon = override?.icon ?? g.icon;
                const name = override?.name ?? g.name;
                return (
                  <button
                    key={g.id}
                    onClick={() =>
                      setActiveGroupFilter(
                        activeGroupFilter === g.id ? null : g.id
                      )
                    }
                    aria-pressed={activeGroupFilter === g.id}
                    title={name}
                    aria-label={name}
                    className={`px-3 py-1 rounded inline-flex items-center gap-1.5 transition-colors shadow-sm text-sm ${activeGroupFilter === g.id ? 'bg-accent-500 text-on-accent ring-2 ring-accent-300' : 'bg-slate-700 text-slate-200 border border-settings-boundary hover:bg-settings-hover'}`}
                  >
                    {settings.display?.displayStyle === 'tag' ? (
                      <span
                        style={{
                          display: 'inline-block',
                          width: 10,
                          height: 10,
                          borderRadius: 3,
                          background: `#${(colorNum & 0xffffff).toString(16).padStart(6, '0')}`,
                        }}
                      />
                    ) : (
                      <span
                        className="inline-flex items-center leading-none"
                        aria-hidden="true"
                      >
                        {renderIcon(
                          icon,
                          14,
                          undefined,
                          colorNum,
                          undefined,
                          undefined,
                          settings.display?.iconWeight
                        )}
                      </span>
                    )}
                    {name}
                  </button>
                );
              })}
              {(settings.groups ?? []).map((g) => (
                <button
                  key={g.id}
                  onClick={() =>
                    setActiveGroupFilter(
                      activeGroupFilter === g.id ? null : g.id
                    )
                  }
                  aria-pressed={activeGroupFilter === g.id}
                  title={g.name}
                  aria-label={g.name}
                  className={`px-3 py-1 rounded inline-flex items-center gap-1.5 transition-colors shadow-sm text-sm ${activeGroupFilter === g.id ? 'bg-accent-500 text-on-accent ring-2 ring-accent-300' : 'bg-slate-700 text-slate-200 border border-settings-boundary hover:bg-settings-hover'}`}
                >
                  {settings.display?.displayStyle === 'tag' ? (
                    <span
                      style={{
                        display: 'inline-block',
                        width: 10,
                        height: 10,
                        borderRadius: 3,
                        background: g.color
                          ? `#${(g.color & 0xffffff).toString(16).padStart(6, '0')}`
                          : '#888',
                      }}
                    />
                  ) : (
                    <span
                      className="inline-flex items-center leading-none"
                      aria-hidden="true"
                    >
                      {renderIcon(
                        g.icon,
                        14,
                        undefined,
                        g.color,
                        undefined,
                        undefined,
                        settings.display?.iconWeight
                      )}
                    </span>
                  )}
                  {g.name}
                </button>
              ))}
            </div>

            {syncedDrafts.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 pt-4 text-sm text-slate-400 lg:grid lg:grid-cols-[5rem_9rem_9rem_minmax(0,1fr)_6rem]">
                {(
                  [
                    ['id', 'driverTags.column.iRacingId'],
                    ['name', 'driverTags.column.iRacingName'],
                    ['label', 'driverTags.column.driverLabel'],
                    ['groupId', 'driverTags.column.group'],
                  ] as const
                ).map(([field, label]) => {
                  if (field === 'groupId' && searchOpen) {
                    return (
                      <input
                        key={field}
                        autoFocus
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        placeholder={t('driverTags.search.placeholder')}
                        className="settings-field w-full"
                      />
                    );
                  }
                  return (
                    <button
                      key={field}
                      onClick={() => handleSort(field)}
                      className="flex py-0.5 items-center justify-center gap-0.5 text-left hover:text-slate-200 transition-colors"
                    >
                      {t(label)}
                      {sortField === field ? (
                        sortDirection === 'asc' ? (
                          <CaretUpIcon size={10} weight="bold" />
                        ) : (
                          <CaretDownIcon size={10} weight="bold" />
                        )
                      ) : null}
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    setSearchOpen((v) => !v);
                    if (searchOpen) setSearchText('');
                  }}
                  title={
                    searchOpen
                      ? t('driverTags.search.close')
                      : t('driverTags.search.open')
                  }
                  className={`flex w-full py-0.5 items-center justify-center transition-colors ${searchOpen ? 'text-accent-400' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  {searchOpen ? (
                    <XCircleIcon size={14} />
                  ) : (
                    <MagnifyingGlassIcon size={14} />
                  )}
                </button>
              </div>
            )}

            {sortedFilteredEntries.map((row, rowIndex) => (
              <div
                key={row.uiKey}
                className="grid grid-cols-2 items-end gap-3 rounded-md border border-slate-700 p-3 lg:grid-cols-[5rem_9rem_9rem_minmax(0,1fr)_6rem] lg:border-0 lg:p-0"
              >
                <label className="min-w-0">
                  <span className="mb-1 block text-xs text-slate-400 lg:sr-only">
                    {t('driverTags.field.iRacingId')}
                  </span>
                  <input
                    ref={(el) => {
                      inputRefs.current[`${row.uiKey}-id`] = el;
                    }}
                    value={row.id}
                    onChange={(e) =>
                      updateEntryDraft(row.uiKey, 'id', e.target.value)
                    }
                    onBlur={(e) => {
                      const stayingInRow =
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-name`] ||
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-label`];
                      if (!stayingInRow) commitEntryDraft(row.uiKey);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter')
                        (e.currentTarget as HTMLInputElement).blur();
                    }}
                    placeholder={t('driverTags.field.iRacingId.placeholder')}
                    aria-invalid={
                      entryError?.key === row.uiKey && entryError.field === 'id'
                    }
                    aria-describedby={
                      entryError?.key === row.uiKey
                        ? `entry-error-${row.uiKey}`
                        : undefined
                    }
                    className="settings-field w-full"
                  />
                </label>
                <label className="min-w-0">
                  <span className="mb-1 block text-xs text-slate-400 lg:sr-only">
                    {t('driverTags.field.iRacingName')}
                  </span>
                  <input
                    ref={(el) => {
                      inputRefs.current[`${row.uiKey}-name`] = el;
                    }}
                    value={row.name}
                    onChange={(e) =>
                      updateEntryDraft(row.uiKey, 'name', e.target.value)
                    }
                    onBlur={(e) => {
                      const stayingInRow =
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-id`] ||
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-label`];
                      if (!stayingInRow) commitEntryDraft(row.uiKey);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter')
                        (e.currentTarget as HTMLInputElement).blur();
                    }}
                    placeholder={t('driverTags.field.iRacingName.placeholder')}
                    aria-invalid={
                      entryError?.key === row.uiKey &&
                      entryError.field === 'name'
                    }
                    aria-describedby={
                      entryError?.key === row.uiKey
                        ? `entry-error-${row.uiKey}`
                        : undefined
                    }
                    className="settings-field w-full"
                  />
                </label>
                <label className="min-w-0">
                  <span className="mb-1 block text-xs text-slate-400 lg:sr-only">
                    {t('driverTags.field.driverLabel')}
                  </span>
                  <input
                    ref={(el) => {
                      inputRefs.current[`${row.uiKey}-label`] = el;
                    }}
                    value={row.label}
                    onChange={(e) =>
                      updateEntryDraft(row.uiKey, 'label', e.target.value)
                    }
                    onBlur={(e) => {
                      const stayingInRow =
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-id`] ||
                        e.relatedTarget ===
                          inputRefs.current[`${row.uiKey}-name`];
                      if (!stayingInRow) commitEntryDraft(row.uiKey);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter')
                        (e.currentTarget as HTMLInputElement).blur();
                    }}
                    placeholder={t('driverTags.field.driverLabel.placeholder')}
                    className="settings-field w-full min-w-0"
                  />
                </label>
                <div className="min-w-0">
                  <span className="mb-1 block text-xs text-slate-400 lg:sr-only">
                    {t('driverTags.field.group')}
                  </span>
                  <GroupSelect
                    label={
                      row.name && row.id
                        ? t('driverTags.groupFor.nameAndId', {
                            name: row.name,
                            id: row.id,
                          })
                        : row.name || row.id
                          ? t('driverTags.groupFor.name', {
                              name: row.name || row.id,
                            })
                          : t('driverTags.groupFor.newDriver', {
                              number: rowIndex + 1,
                            })
                    }
                    value={row.groupId}
                    onChange={(value) => updateEntryGroup(row.uiKey, value)}
                    groups={allGroups}
                    displayStyle={settings.display?.displayStyle}
                    iconWeight={settings.display?.iconWeight}
                  />
                </div>
                <button
                  onClick={() => removeEntry(row.uiKey)}
                  aria-label={
                    row.name || row.id
                      ? t('driverTags.removeNamed.ariaLabel', {
                          name: row.name || row.id,
                        })
                      : t('driverTags.removeDriver.ariaLabel')
                  }
                  className="col-span-2 inline-flex min-h-9 items-center justify-self-start gap-2 rounded-md px-2 py-1.5 text-sm text-red-200 hover:bg-red-950/40 lg:col-span-1"
                >
                  <TrashIcon size={16} aria-hidden="true" />
                  {t('common:action.remove')}
                </button>
                {entryError?.key === row.uiKey && (
                  <p
                    id={`entry-error-${row.uiKey}`}
                    role="alert"
                    className="col-span-full text-sm text-red-400"
                  >
                    {t('driverTags.driverAlreadyExists')}
                  </p>
                )}
              </div>
            ))}

            <div className="flex mb-3 justify-center pb-2">
              <button
                onClick={addEntry}
                className="min-h-9 rounded-md bg-accent-500 px-3 py-1.5 text-sm text-on-accent hover:bg-accent-600"
              >
                {t('driverTags.addDriver')}
              </button>
            </div>

            {sortedFilteredEntries.length > 0 && (
              <p className="mt-1 text-sm text-slate-400">
                {t('driverTags.matchingNote')}
              </p>
            )}
          </div>
        </div>

        <div className="pt-4">
          <h3 className="text-lg">{t('driverTags.nameDisplay.title')}</h3>
          <p className="text-sm text-slate-400">
            {t('driverTags.nameDisplay.description')}
          </p>

          <div className="space-y-3 mt-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-300">
                {t('driverTags.displayMode.label')}
              </span>
              <select
                value={settings.display?.nameDisplay ?? 'both'}
                onChange={(e) =>
                  updateDashboard({
                    ...settings,
                    display: {
                      ...(settings.display ?? { enabled: false }),
                      nameDisplay: e.target.value as 'both' | 'label' | 'name',
                    },
                  })
                }
                className="settings-field"
              >
                <option value="both">{t('driverTags.displayMode.both')}</option>
                <option value="label">
                  {t('driverTags.displayMode.label-only')}
                </option>
                <option value="name">
                  {t('driverTags.displayMode.name-only')}
                </option>
              </select>
            </div>

            {(settings.display?.nameDisplay ?? 'both') === 'both' && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-300">
                  {t('driverTags.alternateFrequency')}
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="2"
                    max="60"
                    value={settings.display?.alternateFrequency ?? 5}
                    onChange={(e) =>
                      updateDashboard({
                        ...settings,
                        display: {
                          ...(settings.display ?? { enabled: false }),
                          alternateFrequency: parseInt(e.target.value),
                        },
                      })
                    }
                    className="h-2 bg-settings-control rounded-lg appearance-none cursor-pointer"
                  />
                  <span className="text-xs text-slate-400 w-8">
                    {settings.display?.alternateFrequency ?? 5}s
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DriverTagsSettings;
