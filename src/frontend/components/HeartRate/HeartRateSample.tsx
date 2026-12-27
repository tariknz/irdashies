import { HeartIcon } from '@phosphor-icons/react';
import { useT } from '@irdashies/i18n';

/** HypeRate is externally hosted, so a sample never loads the real embed. */
export const HeartRateSample = ({ bpm }: { bpm: number }) => {
  const t = useT('widgets/heartrate');
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 rounded-md bg-slate-800/80 px-3 text-center text-white">
      <div className="flex items-center gap-3">
        <HeartIcon size={32} weight="fill" className="text-rose-500" />
        <span className="text-3xl tabular-nums">
          {bpm}
          <span className="ml-1 text-sm text-slate-400">{t('sample.bpm')}</span>
        </span>
      </div>
      <p className="text-xs text-slate-400">{t('sample.description')}</p>
    </div>
  );
};
