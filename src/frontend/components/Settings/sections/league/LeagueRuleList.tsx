import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react';
import {
  leagueCarPatternProblem,
  type LeagueClass,
  type LeagueComparison,
  type LeagueCondition,
  type LeagueConditionType,
} from '@irdashies/types';
import {
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
} from '@irdashies/context';
import { useReorderAnimation } from '../../../SortableList/useReorderAnimation';
import { ReorderControls } from '../../components/ReorderControls';
import { LeagueClassSelect } from './LeagueClassSelect';
import { useT } from '@irdashies/i18n';

const CONDITION_LABELS: Record<LeagueConditionType, string> = {
  driver: 'league.rules.match.driver',
  iRating: 'league.rules.match.iRating',
  safetyRating: 'league.rules.match.safetyRating',
  carName: 'league.rules.match.carName',
  carClass: 'league.rules.match.carClass',
  carNumberRange: 'league.rules.match.carNumberRange',
};

const emptyCondition = (type: LeagueConditionType): LeagueCondition => {
  switch (type) {
    case 'driver':
      return { type, value: '' };
    case 'iRating':
      return { type, op: 'gt', value: 2000 };
    case 'safetyRating':
      return { type, op: 'gt', value: 3 };
    case 'carName':
      return { type, pattern: '' };
    case 'carClass':
      return { type, value: '' };
    case 'carNumberRange':
      return { type, min: null, max: null };
  }
};

// The field is a regular expression, so a suggested class name has its
// special characters escaped: picked as offered, it matches that class.
const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CarClassInput = ({
  value,
  invalid,
  describedBy,
  onChange,
}: {
  value: string;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) => {
  const t = useT('settings');
  const listId = useId();
  const drivers = useSessionDrivers();
  const hiddenDrivers = useSessionLeagueHiddenDrivers();
  const sessionClasses = useMemo(() => {
    const names = new Set<string>();
    for (const driver of [...(drivers ?? []), ...(hiddenDrivers ?? [])]) {
      if (driver.CarIsPaceCar || driver.IsSpectator) continue;
      const name = String(
        driver.SimCarClassShortName ?? driver.CarClassShortName ?? ''
      ).trim();
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [drivers, hiddenDrivers]);
  return (
    <>
      <input
        aria-label={t('league.rules.simClass.ariaLabel')}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        placeholder={t('league.rules.simClass.placeholder')}
        list={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="settings-field min-h-7! py-0.5! min-w-0"
      />
      <datalist id={listId}>
        {sessionClasses.map((name) => (
          <option key={name} value={escapeRegExp(name)} />
        ))}
      </datalist>
    </>
  );
};

const CarNumberInput = ({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) => (
  <input
    type="number"
    aria-label={label}
    placeholder={placeholder}
    min={0}
    max={9999}
    step={1}
    value={value ?? ''}
    onChange={(event) => {
      const number = Number(event.target.value);
      onChange(
        event.target.value === '' || !Number.isFinite(number) || number < 0
          ? null
          : Math.trunc(number)
      );
    }}
    className="settings-field min-h-7! w-16 px-1.5 py-0.5! tabular-nums"
  />
);

const formatRating = (value: number, decimals: number) =>
  decimals > 0 ? value.toFixed(decimals) : String(value);

const RatingInput = ({
  label,
  decimals,
  max,
  value,
  onChange,
}: {
  label: string;
  decimals: number;
  max?: number;
  value: number;
  onChange: (value: number) => void;
}) => {
  const [text, setText] = useState(() => formatRating(value, decimals));
  const shown = Number(text) === value ? text : formatRating(value, decimals);
  return (
    <input
      type="number"
      aria-label={label}
      step={decimals > 0 ? 1 / 10 ** decimals : 1}
      min={0}
      max={max}
      value={shown}
      onChange={(event) => {
        setText(event.target.value);
        onChange(Number(event.target.value) || 0);
      }}
      className="settings-field min-h-7! py-0.5! w-20 px-2 tabular-nums"
    />
  );
};

const ConditionRow = ({
  condition,
  index,
  onChange,
  onRemove,
}: {
  condition: LeagueCondition;
  index: number;
  onChange: (condition: LeagueCondition) => void;
  onRemove?: () => void;
}) => {
  const t = useT('settings');
  const patternErrorId = useId();
  const patternText =
    condition.type === 'carName'
      ? condition.pattern
      : condition.type === 'carClass'
        ? condition.value
        : '';
  const patternProblem = leagueCarPatternProblem(patternText);
  const invalidPattern = patternProblem !== undefined;
  const patternError = invalidPattern && (
    <span id={patternErrorId} className="text-xs text-amber-300">
      {patternProblem === 'risky'
        ? t('league.rules.tooComplex')
        : t('league.rules.invalidRegex')}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="w-8 shrink-0 text-xs text-slate-400">
        {index === 0 ? t('league.rules.if') : t('league.rules.and')}
      </span>
      <select
        aria-label={t('league.rules.matchOn.ariaLabel')}
        value={condition.type}
        onChange={(event) =>
          onChange(emptyCondition(event.target.value as LeagueConditionType))
        }
        className="settings-field min-h-7! w-36 shrink-0 py-0.5!"
      >
        {Object.entries(CONDITION_LABELS).map(([type, label]) => (
          <option key={type} value={type}>
            {t(label)}
          </option>
        ))}
      </select>
      {condition.type === 'driver' && (
        <input
          aria-label={t('league.rules.driver.ariaLabel')}
          placeholder={t('league.rules.driver.placeholder')}
          value={condition.value}
          onChange={(event) =>
            onChange({ ...condition, value: event.target.value })
          }
          className="settings-field min-h-7! min-w-40 flex-1 basis-48 py-0.5!"
        />
      )}
      {(condition.type === 'iRating' || condition.type === 'safetyRating') && (
        <span className="flex shrink-0 items-center gap-2">
          <select
            aria-label={t('league.rules.comparison.ariaLabel')}
            value={condition.op}
            onChange={(event) =>
              onChange({
                ...condition,
                op: event.target.value as LeagueComparison,
              })
            }
            className="settings-field min-h-7! w-32 py-0.5!"
          >
            <option value="lt">{t('league.rules.lessThan')}</option>
            <option value="gt">{t('league.rules.greaterThan')}</option>
          </select>
          <RatingInput
            label={t(CONDITION_LABELS[condition.type])}
            decimals={condition.type === 'safetyRating' ? 2 : 0}
            max={condition.type === 'safetyRating' ? 4.99 : undefined}
            value={condition.value}
            onChange={(value) => onChange({ ...condition, value })}
          />
        </span>
      )}
      {condition.type === 'carClass' && (
        <div className="flex min-w-40 flex-1 basis-48 flex-col gap-1">
          <CarClassInput
            value={condition.value}
            invalid={invalidPattern}
            describedBy={invalidPattern ? patternErrorId : undefined}
            onChange={(value) => onChange({ ...condition, value })}
          />
          {patternError}
        </div>
      )}
      {condition.type === 'carNumberRange' && (
        <span className="flex shrink-0 items-center gap-2 text-sm text-slate-300">
          {t('league.rules.between')}
          <CarNumberInput
            label={t('league.rules.lowestCarNumber')}
            placeholder="100"
            value={condition.min}
            onChange={(min) => onChange({ ...condition, min })}
          />
          {t('league.rules.rangeAnd')}
          <CarNumberInput
            label={t('league.rules.highestCarNumber')}
            placeholder="199"
            value={condition.max}
            onChange={(max) => onChange({ ...condition, max })}
          />
        </span>
      )}
      {condition.type === 'carName' && (
        <div className="flex min-w-40 flex-1 basis-48 flex-col gap-1">
          <input
            aria-label={t('league.rules.carName.ariaLabel')}
            aria-invalid={invalidPattern}
            aria-describedby={invalidPattern ? patternErrorId : undefined}
            placeholder={t('league.rules.carName.placeholder')}
            value={condition.pattern}
            onChange={(event) =>
              onChange({ ...condition, pattern: event.target.value })
            }
            className="settings-field min-h-7! py-0.5! min-w-0"
          />
          {patternError}
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={t('league.rules.removeCondition.ariaLabel')}
          title={t('league.rules.removeCondition.ariaLabel')}
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-700/50 hover:text-white"
        >
          <XIcon size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

/** Which list it is, as in the keys of its texts: `league.classRules.add`. */
type RuleTexts = 'classRules' | 'hiddenCars';

export interface RuleRowValue {
  id: string;
  conditions: LeagueCondition[];
  classId?: string;
  nickname?: string;
}

const conditionText = (condition: LeagueCondition) => {
  switch (condition.type) {
    case 'driver':
      return condition.value;
    case 'iRating':
      return String(condition.value);
    case 'safetyRating':
      return `${condition.value} ${condition.value.toFixed(2)}`;
    case 'carName':
      return condition.pattern;
    case 'carClass':
      return condition.value;
    case 'carNumberRange':
      return `${condition.min ?? ''} ${condition.max ?? ''}`;
  }
};

export const ruleMatchesSearch = (
  rule: RuleRowValue,
  classes: readonly LeagueClass[] | undefined,
  query: string
) => {
  const search = query.trim().toLowerCase();
  if (!search) return true;
  const className = classes?.find((c) => c.id === rule.classId)?.name;
  return [
    ...rule.conditions.map(conditionText),
    rule.nickname ?? '',
    className ?? '',
  ].some((text) => text.toLowerCase().includes(search));
};

const PositionInput = ({
  label,
  position,
  total,
  onMove,
}: {
  /** Names the rule: "Position of rule 3". */
  label: string;
  position: number;
  total: number;
  onMove: (position: number) => void;
}) => {
  const t = useT('settings');
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    setText(null);
    const target = Math.trunc(Number(text));
    if (Number.isFinite(target) && text.trim() !== '')
      onMove(Math.min(total, Math.max(1, target)));
  };
  return (
    <input
      type="number"
      aria-label={label}
      title={t('league.rules.position.title')}
      min={1}
      max={total}
      value={text ?? String(position)}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') setText(null);
      }}
      className="settings-field min-h-7! py-0.5! w-14 shrink-0 px-1 text-center text-xs tabular-nums"
    />
  );
};

interface RuleRowProps<T extends RuleRowValue> {
  rule: T;
  index: number;
  total: number;
  classes?: LeagueClass[];
  texts: RuleTexts;
  searching: boolean;
  onUpdate: (id: string, patch: Partial<RuleRowValue>) => void;
  onMove: (id: string, position: number) => void;
  onDelete: (id: string) => void;
}

const RuleRowView = <T extends RuleRowValue>({
  rule,
  index,
  total,
  classes,
  texts,
  searching,
  onUpdate,
  onMove,
  onDelete,
}: RuleRowProps<T>) => {
  const t = useT('settings');
  const name = t(`league.${texts}.itemName`, { number: index + 1 });
  const { conditions } = rule;
  const setConditions = (next: LeagueCondition[]) =>
    onUpdate(rule.id, { conditions: next });
  const conditionRow = (condition: LeagueCondition, position: number) => (
    <ConditionRow
      key={position}
      condition={condition}
      index={position}
      onChange={(next) =>
        setConditions(conditions.map((c, i) => (i === position ? next : c)))
      }
      onRemove={
        conditions.length > 1
          ? () => setConditions(conditions.filter((_, i) => i !== position))
          : undefined
      }
    />
  );
  return (
    <li
      data-rule-id={rule.id}
      className="relative grid items-start gap-x-2 gap-y-1 px-2 py-1"
      style={{
        gridTemplateColumns: classes
          ? 'auto minmax(0, 1fr) auto auto auto auto'
          : 'auto minmax(0, 1fr) auto auto',
      }}
    >
      <PositionInput
        label={t(`league.${texts}.position.ariaLabel`, { number: index + 1 })}
        position={index + 1}
        total={total}
        onMove={(position) => onMove(rule.id, position)}
      />
      <div className="col-start-2 flex min-w-0">
        {conditions[0] && conditionRow(conditions[0], 0)}
      </div>
      {classes && (
        <>
          <LeagueClassSelect
            label={t('league.rules.classFor', { name })}
            compact
            value={rule.classId}
            classes={classes}
            onChange={(classId) => onUpdate(rule.id, { classId })}
          />
          <input
            aria-label={t('league.rules.nickname.ariaLabel', { name })}
            placeholder={t('league.rules.nickname.placeholder')}
            value={rule.nickname ?? ''}
            onChange={(event) =>
              onUpdate(rule.id, {
                nickname: event.target.value || undefined,
              })
            }
            className="settings-field min-h-7! w-36 shrink-0 py-0.5!"
          />
        </>
      )}
      <ReorderControls
        compact
        label={name}
        position={index + 1}
        total={total}
        onMoveUp={
          !searching && index > 0 ? () => onMove(rule.id, index) : undefined
        }
        onMoveDown={
          !searching && index < total - 1
            ? () => onMove(rule.id, index + 2)
            : undefined
        }
      />
      <button
        type="button"
        aria-label={t('league.rules.delete.ariaLabel', { name })}
        title={t('common:action.delete')}
        onClick={() => onDelete(rule.id)}
        className="grid size-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-700/50 hover:text-red-300"
      >
        <TrashIcon size={16} aria-hidden="true" />
      </button>
      {conditions.slice(1).map((condition, offset) => (
        <div key={offset + 1} className="col-start-2 flex min-w-0">
          {conditionRow(condition, offset + 1)}
        </div>
      ))}
      <div className="col-start-2">
        <button
          type="button"
          onClick={() =>
            setConditions([...conditions, emptyCondition('iRating')])
          }
          className="flex w-fit items-center gap-1 text-xs text-slate-400 hover:text-white"
        >
          <PlusIcon size={12} aria-hidden="true" />
          {conditions.length === 0
            ? t('league.rules.addFirstCondition')
            : t('league.rules.addAnotherCondition')}
        </button>
      </div>
    </li>
  );
};

const RuleRow = memo(RuleRowView) as typeof RuleRowView;

export const LeagueRuleList = <T extends RuleRowValue>({
  rules,
  classes,
  texts,
  query = '',
  onQueryChange,
  onAdd,
  onChange,
}: {
  rules: T[];
  classes?: LeagueClass[];
  texts: RuleTexts;
  query?: string;
  onQueryChange?: (query: string) => void;
  onAdd: () => void;
  onChange: (rules: T[]) => void;
}) => {
  const t = useT('settings');
  const searching = query.trim() !== '';
  const latest = useRef({ rules, onChange });
  latest.current = { rules, onChange };
  const scrollRef = useRef<HTMLDivElement>(null);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const previousCount = useRef(rules.length);
  const [overflow, setOverflow] = useState<{
    barWidth: number;
    spacerWidth: number;
  } | null>(null);
  const hasRows = rules.length > 0;

  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) {
      setOverflow(null);
      return;
    }
    const measure = () => {
      const { scrollWidth, clientWidth, offsetWidth } = box;
      const spacerWidth = scrollWidth + offsetWidth - clientWidth;
      setOverflow((current) => {
        if (scrollWidth <= clientWidth + 1) return current ? null : current;
        if (
          current?.barWidth === offsetWidth &&
          current.spacerWidth === spacerWidth
        )
          return current;
        return { barWidth: offsetWidth, spacerWidth };
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, [hasRows, query]);

  useEffect(() => {
    if (rules.length > previousCount.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
    previousCount.current = rules.length;
  }, [rules.length]);

  const onUpdate = useCallback((id: string, patch: Partial<RuleRowValue>) => {
    const { rules: current, onChange: change } = latest.current;
    change(current.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);
  const capture = useReorderAnimation();
  const onMove = useCallback(
    (id: string, position: number) => {
      const { rules: current, onChange: change } = latest.current;
      const from = current.findIndex((r) => r.id === id);
      const to = position - 1;
      if (from < 0 || to === from || to < 0 || to >= current.length) return;
      const rows =
        scrollRef.current?.querySelectorAll<HTMLElement>('[data-rule-id]');
      if (rows) {
        const visible = Array.from(rows);
        capture(
          visible,
          visible.find((row) => row.dataset.ruleId === id)
        );
      }
      const next = [...current];
      const [rule] = next.splice(from, 1);
      next.splice(to, 0, rule);
      change(next);
    },
    [capture]
  );
  const onDelete = useCallback((id: string) => {
    const { rules: current, onChange: change } = latest.current;
    change(current.filter((r) => r.id !== id));
  }, []);

  const shown = useMemo(
    () =>
      new Set(rules.filter((rule) => ruleMatchesSearch(rule, classes, query))),
    [rules, classes, query]
  );

  let body: ReactNode;
  if (rules.length === 0) {
    body = (
      <p className="text-sm text-slate-400">{t(`league.${texts}.empty`)}</p>
    );
  } else if (shown.size === 0) {
    body = (
      <p role="status" className="text-sm text-slate-400">
        {t(`league.${texts}.noMatch`, { query: query.trim() })}
      </p>
    );
  } else {
    body = (
      <div className="flex flex-col gap-1">
        {overflow && (
          <div
            ref={topScrollRef}
            data-rule-scrollbar=""
            aria-hidden="true"
            onScroll={(event) => {
              if (scrollRef.current)
                scrollRef.current.scrollLeft = event.currentTarget.scrollLeft;
            }}
            className="overflow-x-auto overflow-y-hidden"
            style={{ width: overflow.barWidth }}
          >
            <div style={{ width: overflow.spacerWidth, height: 1 }} />
          </div>
        )}
        <div
          ref={scrollRef}
          onScroll={(event) => {
            if (topScrollRef.current)
              topScrollRef.current.scrollLeft = event.currentTarget.scrollLeft;
          }}
          className="max-h-[480px] overflow-auto rounded-md border border-slate-700 [&::-webkit-scrollbar:horizontal]:h-0!"
        >
          <ol className="w-max min-w-full divide-y divide-slate-700">
            {rules.map((rule, index) =>
              shown.has(rule) ? (
                <RuleRow
                  key={rule.id}
                  rule={rule}
                  index={index}
                  total={rules.length}
                  classes={classes}
                  texts={texts}
                  searching={searching}
                  onUpdate={onUpdate}
                  onMove={onMove}
                  onDelete={onDelete}
                />
              ) : null
            )}
          </ol>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {onQueryChange && (
          <label className="flex min-h-9 w-1/2 min-w-48 items-center gap-2 rounded-md border border-settings-boundary bg-slate-900 px-2 text-slate-400 focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-accent-400">
            <MagnifyingGlassIcon size={16} className="shrink-0" />
            <input
              type="search"
              aria-label={t(`league.${texts}.find.ariaLabel`)}
              placeholder={t(`league.${texts}.searchPlaceholder`)}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              className="min-h-9 w-full min-w-0 bg-transparent text-sm text-slate-200 outline-none placeholder:text-slate-400 focus-visible:outline-none!"
            />
          </label>
        )}
        <span
          aria-live="polite"
          className="ml-auto text-sm tabular-nums text-slate-400"
        >
          {searching
            ? t(`league.${texts}.matchCount`, {
                shown: shown.size,
                count: rules.length,
              })
            : t(`league.${texts}.count`, { count: rules.length })}
        </span>
        <button type="button" onClick={onAdd} className="settings-button">
          <PlusIcon size={14} aria-hidden="true" />
          {t(`league.${texts}.add`)}
        </button>
      </div>
      {body}
    </div>
  );
};
