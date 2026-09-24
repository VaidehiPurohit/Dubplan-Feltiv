import React from 'react';
import { Button, Typography } from 'antd';

const { Title, Paragraph } = Typography;

interface EmptyStateCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionText: string;
  onAction: () => void;
}

export const EmptyStateCard: React.FC<EmptyStateCardProps> = ({
  icon,
  title,
  description,
  actionText,
  onAction,
}) => {
  return (
    <div className="flex flex-col items-center justify-center p-6 bg-white dark:bg-zinc-800 rounded border border-gray-200 dark:border-zinc-700 w-full text-center">
      <div className="text-2xl mb-3 text-gray-400">
        {icon}
      </div>
      <div className="text-[18px] font-semibold text-gray-900 dark:text-gray-100 !mb-1">
        {title}
      </div>
      <div className="text-[14px] text-gray-500 max-w-xs !mb-5">
        {description}
      </div>
      <Button
        type="primary"
        className="!bg-primary !hover:bg-primary/90 !border-0 !text-black !font-semibold !px-6"
        onClick={onAction}
      >
        {actionText}
      </Button>
    </div>
  );
};
