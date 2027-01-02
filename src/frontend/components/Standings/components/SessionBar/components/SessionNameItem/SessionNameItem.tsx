import { memo } from 'react';
import { useSessionBarSnapshot } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { sessionText } from '@irdashies/utils/sessionText';
import { sessionBarItemWrapperClass } from '../../sessionBarItemWrapperClass';
import type { SessionBarItemProps } from '../../sessionBarItemTypes';

export const SessionNameItem = memo(({ standalone }: SessionBarItemProps) => {
  const t = useT('common');
  const session = useSessionBarSnapshot()?.sessionName;

  return (
    <div className={sessionBarItemWrapperClass(standalone)}>
      <div className="flex">{session && sessionText(session, t)}</div>
    </div>
  );
});
SessionNameItem.displayName = 'SessionNameItem';
