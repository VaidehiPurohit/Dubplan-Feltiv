import { notification } from 'antd';
import type { ReactNode } from 'react';

type NotificationType = 'success' | 'info' | 'warning' | 'error';

// Small standalone stand-in for FeltivFront's @utils/showNotification —
// DubPlan doesn't need FeltivFront's full notification plumbing yet, just
// the same call shape so API-client error handling reads the same way.
export const showNotification = (
  message: string,
  type: NotificationType = 'error',
  description?: ReactNode
) => {
  notification[type]({
    message: type === 'error' ? 'Error' : message,
    description: type === 'error' ? message : description,
    placement: 'topRight',
  });
};
