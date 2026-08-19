import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import axios from 'axios';
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  List,
  Progress,
  Segmented,
  Skeleton,
  Space,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
  Row,
  Col,
} from 'antd';
import type { UploadProps } from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  InboxOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { useAuth } from '../../contexts/AuthContext';
import { ProjectShell } from '@components/ProjectShell';
import type {
  Character,
  JobAsset,
  ParseStatusResponse,
  TranscriptionClip,
  UploadFileType,
} from '../../types/dubbing';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;

// Response shape of `POST core/job_asset/{id}/parse/` — not one of the
// shared interfaces in dubbing.ts (it's a request-scoped action response,
// not a resource), so it's declared locally, same as the old Script.tsx did.
interface ParseResponse {
  asset: JobAsset;
  characters: Character[];
}

// Shape `process_data` takes once a script has actually been parsed (as
// opposed to the transcribing-phase shape `{ phase, total, clips }` the
// backend writes while a media asset is still being transcribed — see
// ParseStatusResponse). Declared locally: `JobAsset.process_data` is
// intentionally `Record<string, any>` in dubbing.ts since its shape is
// state-dependent.
interface ParsedProcessData {
  characters: unknown[];
  dialogues?: unknown[];
  scenes?: unknown[];
  _masterRegistrySummary?: {
    matchedExisting: number;
    fuzzyMatched: number;
    createdNew: number;
    autoCasted: number;
    preferredActorUnavailable: number;
    warnings: string[];
  };
  debug_info?: {
    validation_report?: {
      total_characters?: number;
      total_dialogues?: number;
      duplicate_character_names?: string[];
      possible_aliases?: [string, string][];
      unknown_speakers?: string[];
      duplicate_dialogues?: [string, string][];
      missing_speaker_names?: string[];
      placeholder_names?: string[];
      small_characters?: string[];
      orphan_dialogues?: string[];
      warnings?: string[];
    };
  };
  statistics?: {
    word_count?: number;
    estimated_duration_minutes?: number;
    [key: string]: unknown;
  };
}

type AiProvider = 'gemini' | 'openai';
type UploadTabKey = 'script' | 'media' | 'paste';

const SOURCE_STATUS_LABELS: Record<JobAsset['source_scripts_status'], string> = {
  NU: 'Not Uploaded',
  U: 'Uploaded',
  NA: 'Not Applicable',
  DT: 'Deleted',
};

const SOURCE_STATUS_COLORS: Record<JobAsset['source_scripts_status'], string> = {
  NU: 'default',
  U: 'success',
  NA: 'default',
  DT: 'error',
};

const DELIVERY_STATUS_LABELS: Record<JobAsset['delivery_scripts_status'], string> = {
  P: 'Planned',
  IN: 'In Progress',
  C: 'Completed',
  D: 'Delivered',
  NA: 'Not Applicable',
  E: 'Error',
  DT: 'Deleted',
};

const DELIVERY_STATUS_COLORS: Record<JobAsset['delivery_scripts_status'], string> = {
  P: 'default',
  IN: 'processing',
  C: 'success',
  D: 'success',
  NA: 'default',
  E: 'error',
  DT: 'error',
};

const CLIP_PHASE_LABELS: Record<ParseStatusResponse['phase'], string> = {
  pending: 'Queueing transcription clip tasks',
  transcribing: 'Transcribing reference audio',
  parsing: 'Extracting characters & lines with AI',
  done: 'Parsing complete',
  error: 'Parsing failed',
};

const CLIP_STATUS_COLOR: Record<TranscriptionClip['status'], string> = {
  pending: 'default',
  processing: 'processing',
  done: 'success',
  error: 'error',
};

const CLIP_STATUS_ICON: Record<TranscriptionClip['status'], React.ReactNode> = {
  pending: <ClockCircleOutlined style={{ color: '#bfbfbf' }} />,
  processing: <LoadingOutlined />,
  done: <CheckCircleOutlined style={{ color: '#52c41a' }} />,
  error: <ExclamationCircleOutlined style={{ color: '#ff4d4f' }} />,
};

const SCRIPT_EXTENSIONS = ['.docx', '.pdf', '.rtf', '.txt'];
const MEDIA_EXTENSIONS = ['.mp4', '.mp3', '.wav', '.m4a'];

function basename(filePath: string): string {
  return filePath.split(/[/\\]/).pop() || filePath;
}

function formatSec(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function isParsedProcessData(data: unknown): data is ParsedProcessData {
  if (!data || typeof data !== 'object') return false;
  return 'characters' in data && Array.isArray((data as ParsedProcessData).characters);
}

function isTranscribingProcessData(data: unknown): data is ParseStatusResponse {
  if (!data || typeof data !== 'object') return false;
  return 'phase' in data && (data as ParseStatusResponse).phase !== 'done';
}

function getCharacterName(char: unknown): string {
  if (!char || typeof char !== 'object') return 'Unknown';
  if ('character_name' in char) return String((char as any).character_name);
  if ('name' in char) return String((char as any).name);
  return 'Unknown';
}

const Script = () => {
  const { canManageProjects } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const projectId = useProjectId();

  const {
    isLoading: isContextLoading,
    isError: isContextError,
    jobId,
    assetId,
  } = useJobContext(projectId);

  // Local state
  const [activeTab, setActiveTab] = useState<UploadTabKey>('script');
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [pastedText, setPastedText] = useState('');
  const [polling, setPolling] = useState(false);
  const [scriptType, setScriptType] = useState<'source' | 'dub'>('source');

  // Queries
  const {
    data: asset,
    isLoading: isAssetLoading,
    isError: isAssetError,
    error: assetError,
  } = useQuery<JobAsset>(
    ['script-asset', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/`),
    { enabled: !!assetId }
  );

  useEffect(() => {
    if (asset && asset.script_type) {
      setScriptType(asset.script_type);
    }
  }, [asset]);

  const invalidateAsset = () => {
    queryClient.invalidateQueries(['script-asset', assetId]);
    queryClient.invalidateQueries(['job-episode-maps']);
  };

  // Mutations: upload
  const uploadMutation = useMutation(
    ({ type, file }: { type: UploadFileType; file: File }) => {
      const formData = new FormData();
      formData.append('file_type', type);
      formData.append('file', file);
      return apiInstance.post(`core/job_asset/${assetId}/upload/`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    {
      onSuccess: () => {
        message.success('Upload complete');
        invalidateAsset();
      },
      onError: (error: any) => {
        const msg = error.response?.data?.error || error.message || 'Upload failed';
        message.error(msg);
      },
    }
  );

  const makeCustomRequest = (type: UploadFileType) => {
    const fn: UploadProps['customRequest'] = (options) => {
      const file = options.file as File;
      uploadMutation.mutate(
        { type, file },
        {
          onSuccess: () => options.onSuccess?.('ok'),
          onError: () => options.onError?.(new Error('upload failed')),
        }
      );
    };
    return fn;
  };

  // Mutations: parse
  const parseMutation = useMutation<ParseResponse>(
    async () => {
      // Step 1: Save script type to DB
      await apiInstance.patch(`core/job_asset/${assetId}/`, { script_type: scriptType });

      // Step 2: Trigger parsing
      const payload = {
        ai_provider: provider,
        ...(activeTab === 'paste' ? { pasted_text: pastedText } : {}),
      };
      return apiInstance.post(`core/job_asset/${assetId}/parse/`, payload);
    },
    {
      onSuccess: (data) => {
        const processData = data.asset.process_data;
        if (isTranscribingProcessData(processData)) {
          setPolling(true);
          invalidateAsset();
        } else {
          const summary = data.asset.process_data?._masterRegistrySummary;
          if (summary) {
            message.success(
              <span>
                {data.characters.length} characters extracted.
                <br />
                Registry matches: Existing: {summary.matchedExisting} | Fuzzy: {summary.fuzzyMatched} | New: {summary.createdNew}
              </span>,
              6
            );
          } else {
            message.success(`${data.characters.length} character(s) extracted`);
          }
          invalidateAsset();
          queryClient.invalidateQueries('characters');
        }
      },
      onError: (error) => {
        message.error(extractParseError(error));
      },
    }
  );

  const extractParseError = (error: any): string => {
    if (axios.isAxiosError(error)) {
      const data = error.response?.data;
      if (data && typeof data === 'object') {
        if ('error' in data) return String(data.error);
        if ('message' in data) return String(data.message);
      }
    }
    return error.message || 'Parsing failed';
  };

  // --- Poll parse-status while a background transcription job runs ------
  const { data: parseStatus } = useQuery<ParseStatusResponse>(
    ['parse-status', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/parse-status/`),
    {
      enabled: !!assetId && polling,
      refetchInterval: (data) => (data && (data.phase === 'done' || data.phase === 'error') ? false : 2000),
    }
  );

  useEffect(() => {
    if (!parseStatus) return;
    if (parseStatus.phase === 'done') {
      setPolling(false);
      invalidateAsset();
      queryClient.invalidateQueries('characters');
      message.success('Parsing complete');
    } else if (parseStatus.phase === 'error') {
      setPolling(false);
      invalidateAsset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parseStatus?.phase]);

  const processData = asset?.process_data;
  const hasParsedContent = isParsedProcessData(processData);
  const isTranscribing = isTranscribingProcessData(processData);
  const canReparse = asset?.source_scripts_status === 'U' && !!asset?.process_data;

  return (
    <ProjectShell projectId={projectId} activeTab="script">
      <Title level={4} className="!mt-0">
        Script
      </Title>

      {isContextLoading && <Skeleton active paragraph={{ rows: 4 }} />}

      {isContextError && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load this project"
          description="The backend may not be reachable, or this project id doesn't exist."
        />
      )}

      {!isContextLoading && !isContextError && (
        <>
          {isAssetLoading && <Skeleton active paragraph={{ rows: 4 }} />}

          {isAssetError && !asset && (
            <Card className="border-0 shadow-none bg-gradient-to-br from-blue-50 to-indigo-50">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No script uploaded yet"
                style={{ paddingTop: 40, paddingBottom: 40 }}
              >
                <p className="text-xs text-gray-500 mb-4">
                  A script file (PDF, DOCX, RTF, or TXT) or reference media needs to be uploaded before parsing.
                </p>
              </Empty>
            </Card>
          )}

          {!isAssetLoading && !isAssetError && !asset && (
            <Card className="border-0 shadow-none bg-gradient-to-br from-blue-50 to-indigo-50">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No script uploaded yet"
                style={{ paddingTop: 40, paddingBottom: 40 }}
              >
                <p className="text-xs text-gray-500 mb-4">
                  A script file (PDF, DOCX, RTF, or TXT) or reference media needs to be uploaded before parsing.
                </p>
              </Empty>
            </Card>
          )}

          {!isAssetLoading && !isAssetError && asset && (
            <div className="space-y-4">
              {/* PAGE-LEVEL SCRIPT TYPE CONTROL */}
              <div className="bg-white p-4 rounded-lg border border-gray-100 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-gray-500 uppercase tracking-wider block">Script Type</span>
                  <Paragraph type="secondary" className="text-xs !mb-0 max-w-xl">
                    Controls parsing logic and review behavior. Choose <strong>Source Script</strong> if you have original speaker dialogue, or <strong>Dub Script</strong> if you are uploading translated lines directly.
                  </Paragraph>
                </div>
                <div className="w-full sm:w-auto min-w-[280px]">
                  <Segmented
                    value={scriptType}
                    onChange={(value) => setScriptType(value as 'source' | 'dub')}
                    options={[
                      { label: 'Source Script', value: 'source' },
                      { label: 'Dub Script', value: 'dub' },
                    ]}
                    disabled={!canManageProjects || parseMutation.isLoading || polling}
                    block
                  />
                </div>
              </div>

              <Row gutter={[16, 16]}>
              {/* LEFT COLUMN: SETUP & ACTION CONTROL PANEL */}
              <Col xs={24} lg={8} className="space-y-4">
                {/* 1. STATUS CARD */}
                <Card size="small" title={<span className="text-sm font-bold text-gray-800">Status</span>}>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-500 font-medium">Source:</span>
                      <Tag color={SOURCE_STATUS_COLORS[asset.source_scripts_status]} className="!m-0 px-2 py-0.5">
                        {SOURCE_STATUS_LABELS[asset.source_scripts_status]}
                      </Tag>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-500 font-medium">Delivery:</span>
                      <Tag color={DELIVERY_STATUS_COLORS[asset.delivery_scripts_status]} className="!m-0 px-2 py-0.5">
                        {DELIVERY_STATUS_LABELS[asset.delivery_scripts_status]}
                      </Tag>
                    </div>
                    {hasParsedContent && (
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gray-500 font-medium">State:</span>
                        <Tag color="green" className="!m-0 px-2 py-0.5">Parsed</Tag>
                      </div>
                    )}
                    
                    <div className="border-t border-gray-100 pt-2.5 text-xs space-y-1.5">
                      <div>
                        <span className="text-gray-400 block mb-0.5 font-medium">Script file:</span>
                        {asset.source_scripts_file ? (
                          asset.source_scripts_link ? (
                            <a href={asset.source_scripts_link} target="_blank" rel="noreferrer" className="font-semibold block truncate">
                              {basename(asset.source_scripts_file)}
                            </a>
                          ) : (
                            <Text strong className="block truncate">{basename(asset.source_scripts_file)}</Text>
                          )
                        ) : (
                          <Text type="secondary">—</Text>
                        )}
                      </div>
                      <div>
                        <span className="text-gray-400 block mb-0.5 font-medium">Reference media:</span>
                        {asset.source_media_file ? (
                          asset.source_media_link ? (
                            <a href={asset.source_media_link} target="_blank" rel="noreferrer" className="font-semibold block truncate">
                              {basename(asset.source_media_file)}
                            </a>
                          ) : (
                            <Text strong className="block truncate">{basename(asset.source_media_file)}</Text>
                          )
                        ) : (
                          <Text type="secondary">—</Text>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>

                {/* 2. AI MODEL SELECTION CARD */}
                {canManageProjects && (
                  <Card size="small" title={<span className="text-sm font-bold text-gray-800">AI Model Provider</span>}>
                    <div className="space-y-3">
                      <Segmented
                        value={provider}
                        onChange={(value) => setProvider(value as AiProvider)}
                        options={[
                          { label: 'Gemini 2.5 Flash', value: 'gemini' },
                          { label: 'GPT-4', value: 'openai' },
                        ]}
                        disabled={parseMutation.isLoading || polling}
                        block
                        size="small"
                      />
                    </div>
                  </Card>
                )}

                {/* 3. PARSE SCRIPT ACTIONS CARD */}
                {canManageProjects && (
                  <Card size="small" title={<span className="text-sm font-bold text-gray-800">Parse Controls</span>}>
                    <div className="space-y-3">
                      <Paragraph type="secondary" className="text-xs !mb-0 leading-relaxed">
                        Process script text, reference media, or pastes to automatically map speakers, continuity reuses, and character profiles.
                      </Paragraph>

                      <Button
                        type="primary"
                        block
                        loading={parseMutation.isLoading}
                        disabled={polling || (activeTab === 'paste' && !pastedText.trim() && asset.source_scripts_status !== 'U')}
                        onClick={() => parseMutation.mutate()}
                      >
                        {scriptType === 'dub' 
                          ? (canReparse ? 'Re-parse Dub Script' : 'Parse Dub Script')
                          : (canReparse ? 'Re-parse Source' : 'Parse Source')
                        }
                      </Button>

                      {parseMutation.isError && (
                        <Alert
                          type="error"
                          showIcon
                          message="Parsing failed"
                          description={extractParseError(parseMutation.error)}
                          className="text-xs mt-2"
                        />
                      )}

                      {polling && parseStatus && (
                        <div className="bg-slate-50 p-2.5 rounded border border-gray-100 mt-2">
                          <Text strong className="text-xs block mb-1.5">{CLIP_PHASE_LABELS[parseStatus.phase]}</Text>
                          <Progress percent={parseStatus.progress} size="small" className="!mb-2" />
                          {parseStatus.clips && parseStatus.clips.length > 0 && (
                            <div className="max-h-[150px] overflow-auto">
                              <List
                                size="small"
                                dataSource={parseStatus.clips}
                                renderItem={(clip, idx) => (
                                  <List.Item key={idx} className="!p-1 border-0">
                                    <Space className="text-[10px]">
                                      <Badge status={CLIP_STATUS_COLOR[clip.status] as any} />
                                      <Text className="text-[10px]">
                                        {formatSec(clip.start_sec)} – {formatSec(clip.end_sec)}
                                      </Text>
                                      <Tag color={CLIP_STATUS_COLOR[clip.status] === 'error' ? 'red' : undefined} className="text-[9px] leading-none px-1 py-0.5">
                                        {clip.status}
                                      </Tag>
                                    </Space>
                                  </List.Item>
                                )}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {!polling && isTranscribing && asset.error_log?.message && (
                        <Alert
                          type="error"
                          showIcon
                          message="Transcription failed"
                          description={String(asset.error_log.message)}
                          className="text-xs mt-2"
                        />
                      )}

                      {(parseMutation.isSuccess || hasParsedContent) && !polling && (
                        <div className="space-y-2 mt-2">
                          {parseMutation.isSuccess && !isTranscribingProcessData(parseMutation.data?.asset.process_data) && (
                            <Alert
                              type="success"
                              showIcon
                              message={`${parseMutation.data?.characters.length ?? 0} characters extracted`}
                              description={
                                <Button
                                  type="link"
                                  className="!pl-0 text-xs !h-auto"
                                  icon={<ArrowRightOutlined />}
                                  onClick={() => router.push(`/project/${projectId}/characters`)}
                                >
                                  Go to Characters
                                </Button>
                              }
                              className="text-xs"
                            />
                          )}
                          {!parseMutation.isSuccess && hasParsedContent && (
                            <Alert
                              type="success"
                              showIcon
                              message="Asset is parsed and ready"
                              description={
                                <Button
                                  type="link"
                                  className="!pl-0 text-xs !h-auto"
                                  icon={<ArrowRightOutlined />}
                                  onClick={() => router.push(`/project/${projectId}/characters`)}
                                >
                                  Go to Characters
                                </Button>
                              }
                              className="text-xs"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </Card>
                )}
              </Col>

              {/* RIGHT COLUMN: SOURCE FILE UPLOAD & PARSED SUMMARY OUTPUT */}
              <Col xs={24} lg={16} className="space-y-4">
                {/* 4. SCRIPT SOURCE & UPLOAD CARD */}
                {canManageProjects && (
                  <Card size="small" title={<span className="text-sm font-bold text-gray-800">Source Files & Script Input</span>}>
                    <Tabs
                      activeKey={activeTab}
                      onChange={(key) => setActiveTab(key as UploadTabKey)}
                      items={[
                        {
                          key: 'script',
                          label: 'Upload Script',
                          children: (
                            <Upload.Dragger
                              accept={SCRIPT_EXTENSIONS.join(',')}
                              multiple={false}
                              showUploadList={{ showRemoveIcon: false }}
                              customRequest={makeCustomRequest('script')}
                              disabled={uploadMutation.isLoading}
                            >
                              <p className="ant-upload-drag-icon !mb-2">
                                <InboxOutlined className="text-3xl" />
                              </p>
                              <p className="ant-upload-text text-sm">Click or drag a script file to upload</p>
                              <p className="ant-upload-hint text-xs">
                                Supports {SCRIPT_EXTENSIONS.join(', ')}
                              </p>
                            </Upload.Dragger>
                          ),
                        },
                        {
                          key: 'media',
                          label: 'Upload Reference Media',
                          children: (
                            <Upload.Dragger
                              accept={MEDIA_EXTENSIONS.join(',')}
                              multiple={false}
                              showUploadList={{ showRemoveIcon: false }}
                              customRequest={makeCustomRequest('media')}
                              disabled={uploadMutation.isLoading}
                            >
                              <p className="ant-upload-drag-icon !mb-2">
                                <InboxOutlined className="text-3xl" />
                              </p>
                              <p className="ant-upload-text text-sm">Click or drag a media file to upload</p>
                              <p className="ant-upload-hint text-xs">
                                Supports {MEDIA_EXTENSIONS.join(', ')} — used for AI transcription when no script is available.
                              </p>
                            </Upload.Dragger>
                          ),
                        },
                        {
                          key: 'paste',
                          label: 'Paste Text',
                          children: (
                            <div className="space-y-2">
                              <Paragraph type="secondary" className="text-xs !mb-1">
                                Paste raw script text directly. It will be sent along with the parse request below.
                              </Paragraph>
                              <TextArea
                                rows={6}
                                placeholder="Paste script text here…"
                                value={pastedText}
                                onChange={(e) => setPastedText(e.target.value)}
                              />
                            </div>
                          ),
                        },
                      ]}
                    />
                  </Card>
                )}

                {/* 5. PARSED SUMMARY CARD (SHOWN ONLY IF PARSED CONTENT AVAILABLE) */}
                {hasParsedContent && isParsedProcessData(processData) && (
                  <Card size="small" title={<span className="text-sm font-bold text-gray-800">Extraction Summary</span>}>
                    <Space size="large" wrap className="mb-3">
                      <Statistic label="Characters" value={processData.characters.length} />
                      {processData.dialogues && (
                        <Statistic label="Dialogues" value={processData.dialogues.length} />
                      )}
                      {processData.scenes && (
                        <Statistic label="Scenes" value={processData.scenes.length} />
                      )}
                      {processData.statistics?.word_count !== undefined && (
                        <Statistic label="Words" value={processData.statistics.word_count} />
                      )}
                      {processData.statistics?.estimated_duration_minutes !== undefined && (
                        <Statistic
                          label="Est. duration"
                          value={`${processData.statistics.estimated_duration_minutes} min`}
                        />
                      )}
                    </Space>

                    {processData._masterRegistrySummary && (
                      <div className="mt-2 mb-3 p-3 bg-gray-50/50 rounded border border-gray-100">
                        <Text strong className="block mb-2 text-xs">Continuity Registry Matches</Text>
                        <Space size="large" wrap>
                          <span className="text-xs">Exact Matches: <strong>{processData._masterRegistrySummary.matchedExisting}</strong></span>
                          <span className="text-xs">Fuzzy Matches: <strong>{processData._masterRegistrySummary.fuzzyMatched}</strong></span>
                          <span className="text-xs">Created New: <strong>{processData._masterRegistrySummary.createdNew}</strong></span>
                        </Space>
                      </div>
                    )}

                    <div className="mb-3 max-h-[120px] overflow-y-auto p-2 bg-slate-50/30 rounded border border-gray-100">
                      <Space size={[4, 4]} wrap>
                        {processData.characters.map((item, idx) => (
                          <Tag key={idx} className="!m-0 text-xs">
                            {getCharacterName(item)}
                          </Tag>
                        ))}
                      </Space>
                    </div>

                    {processData.debug_info?.validation_report && (
                      <div className="mt-3 border-t border-t-gray-100 pt-3">
                        <Text strong className="block mb-3 text-xs">AI Validation Report</Text>
                        <Space direction="vertical" className="w-full" size={8}>
                          {processData.debug_info.validation_report.placeholder_names && processData.debug_info.validation_report.placeholder_names.length > 0 && (
                            <Alert
                              type="warning"
                              showIcon
                              message="Placeholder Names Detected"
                              description={`The parser identified placeholder-like characters: ${processData.debug_info.validation_report.placeholder_names.join(', ')}`}
                              className="text-xs"
                            />
                          )}
                          {processData.debug_info.validation_report.possible_aliases && processData.debug_info.validation_report.possible_aliases.length > 0 && (
                            <Alert
                              type="warning"
                              showIcon
                              message="Possible Character Duplicates/Aliases"
                              description={
                                <div>
                                  <p>Found character names that are highly similar and may refer to the same identity:</p>
                                  <ul className="pl-4 mb-0">
                                    {processData.debug_info.validation_report.possible_aliases.map(([n1, n2], idx) => (
                                      <li key={idx}>{n1} / {n2}</li>
                                    ))}
                                  </ul>
                                </div>
                              }
                              className="text-xs"
                            />
                          )}
                        </Space>
                      </div>
                    )}
                  </Card>
                )}
              </Col>
            </Row>
            </div>
          )}
        </>
      )}
    </ProjectShell>
  );
};

// Small inline metric block for the parse-summary card — kept local since
// nothing else on this page needs it.
const Statistic = ({ label, value }: { label: string; value: number | string }) => (
  <div>
    <div>
      <Text type="secondary">{label}</Text>
    </div>
    <div style={{ fontSize: 20, fontWeight: 600 }}>{value}</div>
  </div>
);

export default Script;
