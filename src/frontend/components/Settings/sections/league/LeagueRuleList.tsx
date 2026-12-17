import { useId, useMemo, useState } from 'react';
import { PlusIcon, TrashIcon, XIcon } from '@phosphor-icons/react';
import {
  compileLeagueCarPattern,
  type LeagueClass,
  type LeagueComparison,
  type LeagueCondition,
  type LeagueConditionType,
} from '@irdashies/types';
import {
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
} from '@irdashies/context';
import { ReorderControls } from '../../components/ReorderControls';
import { LeagueClassSelect } from './LeagueClassSelect';

const CONDITION_LABELS: Record<LeagueConditionType, string> = {
  driver: 'Driver',
  iRating: 'iRating',
  safetyRating: 'Safety rating',
  carName: 'Car name',
  carClass: 'Car class',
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
  }
};

const CarClassInput = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => {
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
        aria-label="Car class in the sim"
        placeholder="Sim class, e.g. GT3, GTD, LMP2"
        list={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="settings-field min-w-0 flex-1 basis-48"
      />
      <datalist id={listId}>
        {sessionClasses.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
};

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
      className="settings-field w-20 px-2 tabular-nums"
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
  const patternErrorId = useId();
  const invalidPattern =
    condition.type === 'carName' &&
    condition.pattern.trim() !== '' &&
    !compileLeagueCarPattern(condition.pattern);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-8 shrink-0 text-xs text-slate-400">
        {index === 0 ? 'If' : 'and'}
      </span>
      <select
        aria-label="Match on"
        value={condition.type}
        onChange={(event) =>
          onChange(emptyCondition(event.target.value as LeagueConditionType))
        }
        className="settings-field w-36"
      >
        {Object.entries(CONDITION_LABELS).map(([type, label]) => (
          <option key={type} value={type}>
            {label}
          </option>
        ))}
      </select>
      {condition.type === 'driver' && (
        <input
          aria-label="iRacing ID, #car number or driver name"
          placeholder="iRacing ID, #car number or driver name"
          value={condition.value}
          onChange={(event) =>
            onChange({ ...condition, value: event.target.value })
          }
          className="settings-field min-w-0 flex-1 basis-48"
        />
      )}
      {(condition.type === 'iRating' || condition.type === 'safetyRating') && (
        <span className="flex shrink-0 items-center gap-2">
          <select
            aria-label="Comparison"
            value={condition.op}
            onChange={(event) =>
              onChange({
                ...condition,
                op: event.target.value as LeagueComparison,
              })
            }
            className="settings-field w-32"
          >
            <option value="lt">less than</option>
            <option value="gt">greater than</option>
          </select>
          <RatingInput
            label={CONDITION_LABELS[condition.type]}
            decimals={condition.type === 'safetyRating' ? 2 : 0}
            max={condition.type === 'safetyRating' ? 4.99 : undefined}
            value={condition.value}
            onChange={(value) => onChange({ ...condition, value })}
          />
        </span>
      )}
      {condition.type === 'carClass' && (
        <CarClassInput
          value={condition.value}
          onChange={(value) => onChange({ ...condition, value })}
        />
      )}
      {condition.type === 'carName' && (
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <input
            aria-label="Car name regular expression"
            aria-invalid={invalidPattern}
            aria-describedby={invalidPattern ? patternErrorId : undefined}
            placeholder="Regular expression, e.g. porsche|ferrari"
            value={condition.pattern}
            onChange={(event) =>
              onChange({ ...condition, pattern: event.target.value })
            }
            className="settings-field min-w-0"
          />
          {invalidPattern && (
            <span id={patternErrorId} className="text-xs text-amber-300">
              Not a valid regular expression: this rule matches no car.
            </span>
          )}
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label="Remove condition"
          title="Remove condition"
          onClick={onRemove}
          className="grid size-8 place-items-center rounded-md text-slate-400 hover:bg-slate-700/50 hover:text-white"
        >
          <XIcon size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

export const ConditionEditor = ({
  conditions,
  onChange,
}: {
  conditions: LeagueCondition[];
  onChange: (conditions: LeagueCondition[]) => void;
}) => (
  <div className="flex min-w-0 flex-1 flex-col gap-2">
    {conditions.map((condition, index) => (
      <ConditionRow
        key={index}
        condition={condition}
        index={index}
        onChange={(next) =>
          onChange(conditions.map((c, i) => (i === index ? next : c)))
        }
        onRemove={
          conditions.length > 1
            ? () => onChange(conditions.filter((_, i) => i !== index))
            : undefined
        }
      />
    ))}
    <button
      type="button"
      onClick={() => onChange([...conditions, emptyCondition('iRating')])}
      className="flex w-fit items-center gap-1 text-xs text-slate-400 hover:text-white"
    >
      <PlusIcon size={12} aria-hidden="true" />
      {conditions.length === 0 ? 'Add a condition' : 'And another condition'}
    </button>
  </div>
);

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

export const LeagueRuleList = <T extends RuleRowValue>({
  rules,
  classes,
  label,
  query = '',
  onChange,
}: {
  rules: T[];
  classes?: LeagueClass[];
  label: string;
  query?: string;
  onChange: (rules: T[]) => void;
}) => {
  const searching = query.trim() !== '';
  const move = (from: number, to: number) => {
    const next = [...rules];
    const [rule] = next.splice(from, 1);
    next.splice(to, 0, rule);
    onChange(next);
  };
  const update = (index: number, patch: Partial<RuleRowValue>) =>
    onChange(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  if (rules.length === 0) {
    return <p className="text-sm text-slate-400">No {label}s yet.</p>;
  }
  const shown = rules.filter((rule) => ruleMatchesSearch(rule, classes, query));
  if (shown.length === 0) {
    return (
      <p role="status" className="text-sm text-slate-400">
        No {label}s match “{query.trim()}”.
      </p>
    );
  }
  return (
    <ol className="divide-y divide-slate-700">
      {rules.map((rule, index) =>
        !shown.includes(rule) ? null : (
          <li key={rule.id} className="flex items-start gap-3 py-3">
            <span className="mt-2 w-6 shrink-0 text-right text-xs tabular-nums text-slate-400">
              {index + 1}
            </span>
            <ConditionEditor
              conditions={rule.conditions}
              onChange={(conditions) => update(index, { conditions })}
            />
            {classes && (
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                <LeagueClassSelect
                  label={`Class for ${label} ${index + 1}`}
                  value={rule.classId}
                  classes={classes}
                  onChange={(classId) => update(index, { classId })}
                />
                <input
                  aria-label={`Nickname for ${label} ${index + 1}`}
                  placeholder="Nickname"
                  value={rule.nickname ?? ''}
                  onChange={(event) =>
                    update(index, {
                      nickname: event.target.value || undefined,
                    })
                  }
                  className="settings-field w-40"
                />
              </div>
            )}
            <ReorderControls
              label={`${label} ${index + 1}`}
              position={index + 1}
              total={rules.length}
              onMoveUp={
                !searching && index > 0
                  ? () => move(index, index - 1)
                  : undefined
              }
              onMoveDown={
                !searching && index < rules.length - 1
                  ? () => move(index, index + 1)
                  : undefined
              }
            />
            <button
              type="button"
              aria-label={`Delete ${label} ${index + 1}`}
              title="Delete"
              onClick={() => onChange(rules.filter((_, i) => i !== index))}
              className="grid size-9 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-700/50 hover:text-red-300"
            >
              <TrashIcon size={16} aria-hidden="true" />
            </button>
          </li>
        )
      )}
    </ol>
  );
};
