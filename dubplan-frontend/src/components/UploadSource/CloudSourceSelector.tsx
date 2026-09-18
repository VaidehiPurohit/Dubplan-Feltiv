import React from 'react';
import { Button } from 'antd';
import { AssetSource } from './types';
import {
  UploadOutlined,
  GoogleOutlined,
  WindowsOutlined,
  CloudOutlined,
  LinkOutlined,
} from '@ant-design/icons';

interface CloudSourceSelectorProps {
  value: AssetSource;
  onChange: (value: AssetSource) => void;
  disabled?: boolean;
}

export const CloudSourceSelector: React.FC<CloudSourceSelectorProps> = ({
  value,
  onChange,
  disabled,
}) => {
  const sources = [
    { source: AssetSource.UPLOAD, label: 'Upload', icon: <UploadOutlined /> },
    { source: AssetSource.GDRIVE, label: 'Google Drive', icon: <GoogleOutlined /> },
    { source: AssetSource.ONEDRIVE, label: 'OneDrive', icon: <WindowsOutlined /> },
    { source: AssetSource.S3, label: 'Amazon S3', icon: <CloudOutlined /> },
    { source: AssetSource.URL, label: 'Public URL', icon: <LinkOutlined /> },
  ];

  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {sources.map((item) => {
        const isSelected = value === item.source;
        return (
          <Button
            key={item.source}
            type={isSelected ? 'primary' : 'default'}
            icon={item.icon}
            disabled={disabled}
            onClick={() => onChange(item.source)}
            size="small"
            className="flex items-center"
          >
            {item.label}
          </Button>
        );
      })}
    </div>
  );
};
