import React, { useState, useMemo } from 'react';
import { Upload, Button, Input, Form, List, Card, Space, message, Typography, Badge } from 'antd';
import {
  InboxOutlined,
  GoogleOutlined,
  WindowsOutlined,
  FolderOpenOutlined,
  FileTextOutlined,
  PlayCircleOutlined,
  AudioOutlined,
  CheckCircleOutlined,
  ArrowRightOutlined,
  CloudOutlined,
} from '@ant-design/icons';
import { apiInstance } from '@utils';
import { AssetSource } from './types';
import { CloudSourceSelector } from './CloudSourceSelector';
import { GoogleDriveProvider } from './providers/gdrive';
import { OneDriveProvider } from './providers/onedrive';
import { AmazonS3Provider } from './providers/s3';
import { PublicUrlProvider } from './providers/url';
import type { JobAsset } from '../../types/dubbing';

const { Text, Paragraph, Title } = Typography;

export interface UploadSourceProps {
  type: 'script' | 'media' | 'video' | 'audio' | 'ccsl' | 'subtitle' | 'translation';
  accept?: string;
  assetId: string;
  asset?: JobAsset;
  onSuccess?: () => void;
  disabled?: boolean;
}

export const UploadSource: React.FC<UploadSourceProps> = ({
  type,
  accept,
  assetId,
  asset,
  onSuccess,
  disabled,
}) => {
  React.useEffect(() => {
    console.log("[UploadSource] Component Mount / Remount");
    return () => console.log("[UploadSource] Component Unmount");
  }, []);

  const draggerContainerRef = React.useRef<HTMLDivElement>(null);

  const [fileList, setFileList] = useState<any[]>(() => {
    const initialFiles: any[] = [];
    if (asset?.source_scripts_file) {
      const name = asset.source_scripts_file.split(/[/\\]/).pop() || asset.source_scripts_file;
      initialFiles.push({
        uid: '-1',
        name,
        status: 'done',
        url: asset.source_scripts_link || undefined,
      });
    }
    if (asset?.source_media_file) {
      const name = asset.source_media_file.split(/[/\\]/).pop() || asset.source_media_file;
      initialFiles.push({
        uid: '-2',
        name,
        status: 'done',
        url: asset.source_media_link || undefined,
      });
    }
    return initialFiles;
  });

  React.useEffect(() => {
    const initialFiles: any[] = [];
    if (asset?.source_scripts_file) {
      const name = asset.source_scripts_file.split(/[/\\]/).pop() || asset.source_scripts_file;
      initialFiles.push({
        uid: '-1',
        name,
        status: 'done',
        url: asset.source_scripts_link || undefined,
      });
    }
    if (asset?.source_media_file) {
      const name = asset.source_media_file.split(/[/\\]/).pop() || asset.source_media_file;
      initialFiles.push({
        uid: '-2',
        name,
        status: 'done',
        url: asset.source_media_link || undefined,
      });
    }
    setFileList(initialFiles);
  }, [asset?.source_scripts_file, asset?.source_media_file, asset?.source_scripts_link, asset?.source_media_link]);

  const triggerFilePicker = () => {
    console.log("[UploadSource] triggerFilePicker requested. Container status:", !!draggerContainerRef.current);
    if (draggerContainerRef.current) {
      const input = draggerContainerRef.current.querySelector('input[type="file"]') as HTMLInputElement;
      if (input) {
        console.log("[UploadSource] Hidden file input element located. Resetting value and firing click event.");
        input.value = ''; // Reset value so same-file re-uploads always fire onChange
        input.click();
      } else {
        console.error("[UploadSource] Hidden file input element not found in DOM.");
      }
    }
  };

  const [source, setSource] = useState<AssetSource>(AssetSource.UPLOAD);

  const handleSourceChange = (newSource: AssetSource) => {
    console.log("[UploadSource] handleSourceChange called with source:", newSource);
    if (newSource === AssetSource.UPLOAD) {
      if (source !== AssetSource.UPLOAD) {
        setSource(AssetSource.UPLOAD);
        console.log("[UploadSource] Source switched to UPLOAD. Scheduling file picker trigger.");
        setTimeout(triggerFilePicker, 100);
      } else {
        console.log("[UploadSource] Already on UPLOAD source. Triggering file picker immediately.");
        triggerFilePicker();
      }
    } else {
      setSource(newSource);
    }
  };

  const [isUploading, setIsUploading] = useState(false);
  const [registering, setRegistering] = useState(false);

  // Instantiated providers
  const providers = useMemo(() => ({
    gdrive: new GoogleDriveProvider(),
    onedrive: new OneDriveProvider(),
    s3: new AmazonS3Provider(),
    url: new PublicUrlProvider(),
  }), []);

  // Drive/OneDrive interactive state
  const [gdriveConnected, setGdriveConnected] = useState(false);
  const [gdriveSelectedFile, setGdriveSelectedFile] = useState<any | null>(null);
  
  const [onedriveConnected, setOnedriveConnected] = useState(false);
  const [onedriveSelectedFile, setOnedriveSelectedFile] = useState<any | null>(null);

  // Form states
  const [s3Form] = Form.useForm();
  const [urlForm] = Form.useForm();

  // Local file upload request handler
  const handleLocalUpload = async (options: any) => {
    const file = options.file as File;
    console.log("[UploadSource] customRequest / handleLocalUpload started. Selected File:", file?.name, "Size:", file?.size);
    
    // Distinguish file type dynamically by extension
    const fileName = file.name.toLowerCase();
    const isScriptFile = ['.docx', '.pdf', '.rtf', '.txt'].some(ext => fileName.endsWith(ext));
    const fileType = isScriptFile ? 'script' : 'media';
    console.log(`[UploadSource] Auto-detected file type for '${file.name}': ${fileType}`);

    const formData = new FormData();
    formData.append('file_type', fileType);
    formData.append('file', file);

    setIsUploading(true);
    console.log("[UploadSource] Setting isUploading to true");
    try {
      console.log("[UploadSource] Sending POST request to core/job_asset/" + assetId + "/upload/");
      await apiInstance.post(`core/job_asset/${assetId}/upload/`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      console.log("[UploadSource] POST upload request succeeded for file:", file.name);
      message.success(`${file.name} uploaded successfully.`);
      options.onSuccess?.('ok');
    } catch (error: any) {
      const msg = error.response?.data?.error || error.message || 'Upload failed';
      console.error("[UploadSource] POST upload request failed. Error:", msg);
      message.error(`${file.name} upload failed: ${msg}`);
      options.onError?.(new Error('upload failed'));
    } finally {
      setIsUploading(false);
      console.log("[UploadSource] Setting isUploading to false");
    }
  };

  // Cloud asset registration handler
  const handleRegisterCloudAsset = async (selectedSource: AssetSource, metadata: any) => {
    setRegistering(true);
    const payload = {
      file_type: type === 'script' ? 'script' : 'media',
      source: selectedSource,
      metadata,
    };

    try {
      // 1. Call specific job asset registration endpoint (for full system integration)
      await apiInstance.post(`core/job_asset/${assetId}/register-asset/`, payload);
      
      // 2. Call global register endpoint (per literal requirement)
      try {
        await apiInstance.post(`assets/register/`, {
          source: selectedSource,
          metadata
        });
      } catch (err) {
        console.warn('Global register endpoint not reachable or mocked', err);
      }

      message.success(`Asset successfully registered from ${selectedSource.toUpperCase()}!`);
      
      // Reset selections
      setGdriveSelectedFile(null);
      setOnedriveSelectedFile(null);
      s3Form.resetFields();
      urlForm.resetFields();

      if (onSuccess) onSuccess();
    } catch (error: any) {
      const msg = error.response?.data?.error || error.message || 'Asset registration failed';
      message.error(msg);
    } finally {
      setRegistering(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Cloud Source Selection Bar */}
      <CloudSourceSelector
        value={source}
        onChange={handleSourceChange}
        disabled={disabled || isUploading || registering}
      />

      {/* 2. Upload/Select Experience Pane */}
      {source === AssetSource.UPLOAD && (
        <div ref={draggerContainerRef}>
          <Upload.Dragger
            accept={accept}
            multiple={true}
            fileList={fileList}
            showUploadList={{ showRemoveIcon: true }}
            customRequest={handleLocalUpload}
            disabled={disabled || isUploading}
            beforeUpload={(file, fileList) => {
              console.log("[UploadSource] beforeUpload executed. File name:", file.name, "File size:", file.size, "Incoming list length:", fileList.length);
              return true;
            }}
            onChange={(info) => {
              console.log("[UploadSource] onChange executed. Current file status:", info.file.status, "FileList length:", info.fileList.length);
              setFileList(info.fileList);
              
              // Coordinate concurrent uploads: check if all active files in the upload list have completed
              const allFinished = info.fileList.every(
                (f) => f.status === 'done' || f.status === 'error' || !f.status
              );
              
              if (allFinished && info.fileList.length > 0) {
                console.log("[UploadSource] All concurrent uploads finished. Invoking onSuccess refresh.");
                if (onSuccess) onSuccess();
              }
            }}
            onRemove={(file) => {
              console.log("[UploadSource] onRemove executed. File name:", file.name);
            }}
          >
            <p className="ant-upload-drag-icon !mb-2">
              <InboxOutlined className="text-3xl" />
            </p>
            <p className="ant-upload-text text-sm">Click or drag script and/or reference media files to upload</p>
            <p className="ant-upload-hint text-xs">
              Supports selecting multiple files concurrently
            </p>
          </Upload.Dragger>
        </div>
      )}

      {source === AssetSource.GDRIVE && (
        <Card size="small" className="border-gray-100 bg-slate-50/50">
          <div className="py-6 text-center space-y-4">
            <GoogleOutlined className="text-4xl text-red-500" />
            <div>
              <Text strong className="block text-sm">Google Drive Integrations</Text>
              <Text type="secondary" className="text-xs">Connect your account to securely pick files.</Text>
            </div>
            <Space>
              <Button
                type="primary"
                danger
                icon={<GoogleOutlined />}
                size="small"
                onClick={async () => {
                  try {
                    const pickedFile = await providers.gdrive.pick();
                    if (pickedFile) {
                      setGdriveSelectedFile(pickedFile);
                      setGdriveConnected(true);
                    }
                  } catch (e) {
                    message.error("Failed to pick file from Google Drive");
                  }
                }}
              >
                Select from Google Drive
              </Button>
            </Space>
          </div>
          {gdriveSelectedFile && (
            <div className="pt-2 mt-4 border-t border-gray-100 flex items-center justify-between">
              <Text type="secondary" className="text-xs">
                Selected: <strong className="text-gray-800">{gdriveSelectedFile.name}</strong>
              </Text>
              <Button
                type="primary"
                size="small"
                loading={registering}
                icon={<CheckCircleOutlined />}
                onClick={async () => {
                  const meta = await providers.gdrive.getMetadata();
                  if (meta) handleRegisterCloudAsset(AssetSource.GDRIVE, meta);
                }}
              >
                Register Asset
              </Button>
            </div>
          )}
        </Card>
      )}

      {source === AssetSource.ONEDRIVE && (
        <Card size="small" className="border-gray-100 bg-slate-50/50">
          <div className="py-6 text-center space-y-4">
            <WindowsOutlined className="text-4xl text-blue-500" />
            <div>
              <Text strong className="block text-sm">OneDrive & SharePoint Integrations</Text>
              <Text type="secondary" className="text-xs">Connect your Office365 workspace to retrieve documents directly.</Text>
            </div>
            <Space>
              <Button
                type="primary"
                icon={<WindowsOutlined />}
                size="small"
                onClick={async () => {
                  try {
                    const pickedFile = await providers.onedrive.pick();
                    if (pickedFile) {
                      setOnedriveSelectedFile(pickedFile);
                      setOnedriveConnected(true);
                    }
                  } catch (e) {
                    message.error("Failed to pick file from OneDrive");
                  }
                }}
              >
                Select from OneDrive
              </Button>
            </Space>
          </div>
          {onedriveSelectedFile && (
            <div className="pt-2 mt-4 border-t border-gray-100 flex items-center justify-between">
              <Text type="secondary" className="text-xs">
                Selected: <strong className="text-gray-800">{onedriveSelectedFile.name}</strong>
              </Text>
              <Button
                type="primary"
                size="small"
                loading={registering}
                icon={<CheckCircleOutlined />}
                onClick={async () => {
                  const meta = await providers.onedrive.getMetadata();
                  if (meta) handleRegisterCloudAsset(AssetSource.ONEDRIVE, meta);
                }}
              >
                Register Asset
              </Button>
            </div>
          )}
        </Card>
      )}

      {source === AssetSource.S3 && (
        <Card size="small" className="border-gray-100 bg-slate-50/50">
          <Form
            form={s3Form}
            layout="vertical"
            size="small"
            onFinish={(values) => {
              providers.s3.setInputs(values.bucket, values.region, values.key);
              const meta = providers.s3.getMetadata();
              meta.then((res) => {
                if (res) handleRegisterCloudAsset(AssetSource.S3, res);
              });
            }}
          >
            <Form.Item
              label={<span className="text-xs font-semibold text-gray-600">S3 Bucket Name</span>}
              name="bucket"
              rules={[{ required: true, message: 'Please enter bucket name' }]}
              className="!mb-2"
            >
              <Input placeholder="e.g. dubplan-reference-assets" />
            </Form.Item>
            <Form.Item
              label={<span className="text-xs font-semibold text-gray-600">AWS Region</span>}
              name="region"
              rules={[{ required: true, message: 'Please enter S3 region' }]}
              className="!mb-2"
            >
              <Input placeholder="e.g. us-east-1" />
            </Form.Item>
            <Form.Item
              label={<span className="text-xs font-semibold text-gray-600">Object Key Path</span>}
              name="key"
              rules={[{ required: true, message: 'Please enter file object key' }]}
              className="!mb-3"
            >
              <Input placeholder="e.g. scripts/Megha_Barsenge_Ep_128_DUBBING_SCRIPT.xlsx" />
            </Form.Item>
            <div className="flex justify-end">
              <Button
                type="primary"
                htmlType="submit"
                loading={registering}
                icon={<CloudOutlined />}
                size="small"
              >
                Register S3 Asset
              </Button>
            </div>
          </Form>
        </Card>
      )}

      {source === AssetSource.URL && (
        <Card size="small" className="border-gray-100 bg-slate-50/50">
          <Form
            form={urlForm}
            layout="vertical"
            size="small"
            onFinish={(values) => {
              providers.url.setUrl(values.url);
              const meta = providers.url.getMetadata();
              meta.then((res) => {
                if (res) handleRegisterCloudAsset(AssetSource.URL, res);
              });
            }}
          >
            <Form.Item
              label={<span className="text-xs font-semibold text-gray-600">Public/Signed URL</span>}
              name="url"
              rules={[
                { required: true, message: 'Please enter the reference asset URL' },
                { type: 'url', message: 'Please enter a valid URL' }
              ]}
              className="!mb-3"
            >
              <Input placeholder="e.g. https://www.youtube.com/watch?v=... or https://cdn.dubplan.com/ep_128.mp4" />
            </Form.Item>
            <Paragraph type="secondary" className="text-[11px] !mb-3">
              Supports: YouTube URLs, direct MP4 URLs, AWS S3 Signed URLs, and CDN paths. No pre-validation is performed.
            </Paragraph>
            <div className="flex justify-end">
              <Button
                type="primary"
                htmlType="submit"
                loading={registering}
                icon={<ArrowRightOutlined />}
                size="small"
              >
                Register URL Asset
              </Button>
            </div>
          </Form>
        </Card>
      )}
    </div>
  );
};
