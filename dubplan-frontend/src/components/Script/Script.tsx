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
  Spin,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
  notification,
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
import { UploadSource } from '@components/UploadSource';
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
type UploadTabKey = 'upload' | 'paste';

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

const SCRIPT_EXTENSIONS = ['.docx', '.pdf', '.rtf', '.txt', '.xlsx', '.xls', '.csv'];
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
  const [activeTab, setActiveTab] = useState<UploadTabKey>('upload');
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [pastedText, setPastedText] = useState('');
  const [polling, setPolling] = useState(false);
  const [scriptType, setScriptType] = useState<'source' | 'dub'>('source');

  console.log("[Script] Component Rendering. activeTab:", activeTab, "provider:", provider, "scriptType:", scriptType, "polling:", polling);

  // Queries
  const {
    data: asset,
    isLoading: isAssetLoading,
    isError: isAssetError,
    error: assetError,
  } = useQuery<JobAsset>(
    ['script-asset', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/`),
    { 
      enabled: !!assetId,
      refetchInterval: (data) => {
        // Poll every 3 seconds while video profiling is in progress
        return data?.profiling_status === 'Running' ? 3000 : false;
      },
      refetchIntervalInBackground: true
    }
  );

  useEffect(() => {
    if (asset && asset.script_type) {
      setScriptType(asset.script_type);
    }
  }, [asset]);

  const { data: characters = [] } = useQuery<Character[]>(
    ['characters', assetId],
    () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
    { enabled: !!assetId }
  );

  const persistedDialogueCount = characters.reduce(
    (sum, c) => sum + (c.dialogue_count ?? 0),
    0
  );

  const persistedWordCount = characters.reduce(
    (sum, c) => sum + (c.word_count ?? 0),
    0
  );

  const invalidateAsset = () => {
    console.log("[Script] invalidateAsset invoked. Invalidating script-asset, job-asset-detail, and job-episode-maps queries...");
    queryClient.invalidateQueries(['script-asset', assetId]);
    queryClient.invalidateQueries(['job-asset-detail', assetId]);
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
      console.log("[Script] parseMutation started! Executing script_type patch...");
      // Step 1: Save script type to DB
      await apiInstance.patch(`core/job_asset/${assetId}/`, { script_type: scriptType });
      console.log("[Script] script_type patch complete.");

      // Step 2: Trigger parsing
      const payload = {
        ai_provider: provider,
        script_type: scriptType,
        ...(activeTab === 'paste' ? { pasted_text: pastedText } : {}),
      };
      console.log("[Script] Sending Axios POST request to parse endpoint with payload:", payload);
      const startTime = Date.now();
      const res = await apiInstance.post(`core/job_asset/${assetId}/parse/`, payload);
      console.log("[Script] Axios response received! Time elapsed:", Date.now() - startTime, "ms, Data:", res);
      return res as any;
    },
    {
      onSuccess: (data) => {
        console.log("[Script] parseMutation onSuccess callback triggered with data:", data);
        const processData = data.asset.process_data;
        if (isTranscribingProcessData(processData)) {
          console.log("[Script] parseMutation onSuccess: detected transcribing. Setting polling to true.");
          setPolling(true);
          console.log("[Script] onSuccess: Calling invalidateAsset()...");
          invalidateAsset();
        } else {
          console.log("[Script] parseMutation onSuccess: detected completed parse.");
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
          
          // Trigger automatic background AI Video Profiling notification
          notification.info({
            message: 'Script parsed successfully',
            description: 'AI Video Profiling has started in the background. Character profiles will update automatically over the next few minutes.',
            duration: 6,
          });
          
          console.log("[Script] onSuccess: Calling invalidateAsset() and invalidating characters query...");
          invalidateAsset();
          queryClient.invalidateQueries('characters');
        }
      },
      onError: (error) => {
        console.error("[Script] parseMutation onError callback triggered. Error:", error);
        message.error(extractParseError(error));
      },
      onSettled: (data, error) => {
        console.log("[Script] parseMutation onSettled callback triggered. Data:", data, "Error:", error);
      }
    }
  );

  useEffect(() => {
    console.log("[Script] parseMutation.isLoading changed to:", parseMutation.isLoading);
  }, [parseMutation.isLoading]);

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

  const renderAIProfilingProgressCard = () => {
    const isProfilingInProgress = asset?.process_data?.profiling_status === 'in-progress';
    const isProfilingCompleted = asset?.process_data?.profiling_status === 'done';
    const totalChunks = asset?.process_data?.total_chunks || 0;
    const processedChunks = asset?.process_data?.processed_chunks || 0;
    const percent = totalChunks > 0 ? Math.round((processedChunks / totalChunks) * 100) : 0;
    
    const numCharacters = parseMutation.data?.characters.length || (processData as any)?.characters?.length || 0;
    const numDialogues = (processData as any)?.dialogues?.length || 0;

    if (isProfilingInProgress) {
      const stage = asset?.process_data?.profiling_stage || 'downloading';
      
      let stageLabel = "Preparing AI analysis...";
      let isDeterminate = false;
      
      if (stage === 'downloading') {
        stageLabel = "🔄 Downloading reference media...";
      } else if (stage === 'chunking') {
        stageLabel = "🔄 Extracting video segments...";
      } else if (stage === 'analyzing') {
        stageLabel = "🔄 Analyzing reference media...";
        isDeterminate = totalChunks > 0 && processedChunks > 0;
      } else if (stage === 'merging') {
        stageLabel = "🔄 Merging observations and saving...";
      }

      return (
        <Card 
          size="small" 
          className="mt-3 shadow-xs border-gray-200 dark:border-zinc-800"
          title={<span className="text-xs font-bold uppercase tracking-wider block">AI Video Profiling Status</span>}
        >
          <div className="space-y-3 text-sm font-medium mb-3">
            <div className="flex items-center gap-2">
              <span className="text-emerald-500 font-extrabold text-base">✓</span>
              <span>Script uploaded</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-emerald-500 font-extrabold text-base">✓</span>
              <span>CCSL parsed</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-emerald-500 font-extrabold text-base">✓</span>
              <span>Characters extracted ({numCharacters})</span>
            </div>
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 animate-pulse">
              <LoadingOutlined />
              <span>AI video analysis in progress...</span>
            </div>
          </div>
          
          <div className="bg-black/5 dark:bg-white/5 p-3 rounded-md border border-gray-200/50 dark:border-zinc-800/50 space-y-2 mt-4">
            {!isDeterminate ? (
              <div className="flex flex-col gap-1.5 py-0.5">
                <div className="flex items-center gap-2 font-bold text-blue-600 dark:text-blue-400">
                  <LoadingOutlined className="animate-spin" />
                  <span>{stageLabel}</span>
                </div>
                <Progress percent={100} status="active" showInfo={false} strokeColor="#F4C430" className="!m-0" />
              </div>
            ) : (
              <>
                <div className="flex justify-between font-bold text-blue-600 dark:text-blue-400">
                  <span>{stageLabel}</span>
                  <span>{processedChunks} / {totalChunks} chunks</span>
                </div>
                <Progress percent={percent} strokeColor="#F4C430" size="small" className="!m-0" />
              </>
            )}
            <Text type="secondary" className="text-[10px] block leading-normal mt-1">
              Character profiles will update automatically.
            </Text>
          </div>
        </Card>
      );
    }

    if (isProfilingCompleted) {
      return (
        <Card 
          size="small" 
          className="mt-3 shadow-xs border-emerald-500/20 bg-emerald-500/5"
          title={<span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">✓ Asset Fully Processed</span>}
        >
          <div className="space-y-1.5 font-semibold mb-3">
            <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
              <span className="text-emerald-500 font-bold">✓</span> Script parsing complete
            </div>
            <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
              <span className="text-emerald-500 font-bold">✓</span> Character analysis complete
            </div>
            <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
              <span className="text-emerald-500 font-bold">✓</span> Reference media analyzed
            </div>
          </div>
          
          <div className="bg-black/5 dark:bg-white/5 p-2 rounded border border-emerald-500/10 flex items-center justify-between gap-2">
            <div className="flex gap-4">
              <div>
                <span className="text-gray-400 block mb-0.5 text-[9px] uppercase font-bold tracking-wider">Characters</span>
                <span className="font-extrabold text-xs">{numCharacters}</span>
              </div>
              {numDialogues > 0 && (
                <div>
                  <span className="text-gray-400 block mb-0.5 text-[9px] uppercase font-bold tracking-wider">Dialogues</span>
                  <span className="font-extrabold text-xs">{numDialogues}</span>
                </div>
              )}
            </div>
            <Button
              type="primary"
              size="small"
              className="bg-emerald-600 border-emerald-600 hover:bg-emerald-700 hover:border-emerald-700 text-[10px] font-bold px-2 py-0.5 h-auto rounded"
              icon={<ArrowRightOutlined className="text-[9px]" />}
              onClick={() => router.push(`/project/${projectId}/characters`)}
            >
              View Characters
            </Button>
          </div>
        </Card>
      );
    }

    if (hasParsedContent) {
      return (
        <Card 
          size="small" 
          className="mt-3 shadow-xs border-gray-200 dark:border-zinc-800"
          title={<span className="text-xs font-bold uppercase tracking-wider block">✓ Script Fully Processed</span>}
        >
          <div className="space-y-1.5 font-semibold mb-3">
            <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
              <span className="text-green-500 font-bold">✓</span> Script parsed
            </div>
            <div className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
              <span className="text-green-500 font-bold">✓</span> Character analysis
            </div>
          </div>
          
          <div className="bg-black/5 dark:bg-white/5 p-2 rounded border border-gray-200/50 dark:border-zinc-800/50 flex items-center justify-between gap-2">
            <div className="flex gap-4">
              <div>
                <span className="text-gray-400 block mb-0.5 text-[9px] uppercase font-bold tracking-wider">Characters</span>
                <span className="font-extrabold text-xs">{numCharacters}</span>
              </div>
              {numDialogues > 0 && (
                <div>
                  <span className="text-gray-400 block mb-0.5 text-[9px] uppercase font-bold tracking-wider">Dialogues</span>
                  <span className="font-extrabold text-xs">{numDialogues}</span>
                </div>
              )}
            </div>
            <Button
              type="primary"
              size="small"
              className="text-[10px] font-bold px-2 py-0.5 h-auto rounded"
              icon={<ArrowRightOutlined className="text-[9px]" />}
              onClick={() => router.push(`/project/${projectId}/characters`)}
            >
              View Characters
            </Button>
          </div>
        </Card>
      );
    }

    return null;
  };

  const getBaseName = (name: string): string => {
    return name
      .replace(/[#\d\-\s_]+$/g, '') // remove numbers, hashes, spaces, dashes at the end
      .trim()
      .toUpperCase();
  };

  const renderDuplicateAliasGroupsSummary = () => {
    const charList = (processData as any)?.characters || [];
    if (charList.length === 0) return null;

    const charNames = charList.map((c: any) => getCharacterName(c));
    
    // Group by base name
    const groups: Record<string, string[]> = {};
    charNames.forEach((name: string) => {
      const base = getBaseName(name);
      if (base.length > 2) { // Skip extremely short base names to avoid false matches
        if (!groups[base]) groups[base] = [];
        groups[base].push(name);
      }
    });

    // Filter groups with multiple members
    const duplicateGroups = Object.entries(groups)
      .filter(([_, members]) => members.length > 1)
      .map(([base, members]) => ({ base, members }));

    if (duplicateGroups.length === 0) return null;

    return (
      <div className="space-y-2.5 mt-2">
        <Text strong className="block text-gray-700 text-[10px] uppercase tracking-wider mb-0.5 font-bold">Potential Alias Groups</Text>
        {duplicateGroups.map((group, idx) => (
          <Alert
            key={idx}
            type="warning"
            showIcon
            message={<span className="font-bold text-amber-900 text-xs">{group.base}</span>}
            description={
              <div className="space-y-1.5 mt-1 text-amber-950 font-medium">
                <span className="text-[9px] uppercase font-bold tracking-wider text-amber-800 block">
                  {group.members.length} related characters
                </span>
                <Space size={[4, 4]} wrap className="mb-2">
                  {group.members.map((member, mIdx) => (
                    <Tag key={mIdx} className="text-[10px] !m-0 font-bold border-amber-200 text-amber-900 bg-amber-100/30">
                      {member}
                    </Tag>
                  ))}
                </Space>
                <div className="pt-2 border-t border-amber-200/50">
                  <Button
                    type="primary"
                    size="small"
                    className="bg-amber-700 border-amber-700 hover:bg-amber-800 hover:border-amber-800 text-[10px] font-bold px-2 py-0.5 h-auto rounded"
                    icon={<ArrowRightOutlined className="text-[9px]" />}
                    onClick={() => router.push(`/project/${projectId}/characters`)}
                  >
                    Review & Merge Characters
                  </Button>
                </div>
              </div>
            }
            className="bg-amber-50/80 border border-amber-200 p-2.5 rounded-lg"
          />
        ))}
      </div>
    );
  };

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
                    {hasParsedContent ? (
                      <>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-gray-500 font-medium">Script:</span>
                          <Tag color="green" className="!m-0 px-2 py-0.5">Parsed</Tag>
                        </div>
                        {(asset.source_media_file || asset.source_media_link) && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-gray-500 font-medium">AI Analysis:</span>
                            {asset.process_data?.profiling_status === 'in-progress' ? (
                              <Tag color="processing" className="!m-0 px-2 py-0.5 animate-pulse">In Progress</Tag>
                            ) : asset.process_data?.profiling_status === 'done' ? (
                              <Tag color="success" className="!m-0 px-2 py-0.5">Completed</Tag>
                            ) : (
                              <Tag color="default" className="!m-0 px-2 py-0.5">Pending</Tag>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gray-500 font-medium">Delivery:</span>
                        <Tag color={DELIVERY_STATUS_COLORS[asset.delivery_scripts_status]} className="!m-0 px-2 py-0.5">
                          {DELIVERY_STATUS_LABELS[asset.delivery_scripts_status]}
                        </Tag>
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
                          { label: 'Gemini 3.5 Flash/Flash Lite', value: 'gemini' },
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
                        loading={parseMutation.isLoading || polling}
                        disabled={parseMutation.isLoading || polling || (activeTab === 'paste' && !pastedText.trim() && asset.source_scripts_status !== 'U')}
                        onClick={() => {
                          console.log("[Script] Parse Button clicked! Triggering parseMutation.mutate()...");
                          parseMutation.reset(); // Instantly clear previous local mutation error state
                          parseMutation.mutate();
                        }}
                      >
                        {parseMutation.isLoading || polling
                          ? (canReparse ? 'Reparsing...' : 'Parsing...')
                          : scriptType === 'dub' 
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

                      {!polling && !parseMutation.isLoading && isTranscribing && asset.error_log?.message && (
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
                          {/* Case A: AI Video Profiling is still running in the background */}
                          {asset.process_data?.profiling_status === 'in-progress' && (
                            <Alert
                              type="info"
                              showIcon
                              message="Script parsed successfully"
                              description="AI analysis is still processing in the background. Character profiles will continue updating automatically."
                              className="text-xs"
                            />
                          )}

                          {/* Case B: AI Video Profiling has completed successfully */}
                          {asset.process_data?.profiling_status === 'done' && (
                            <Alert
                              type="success"
                              showIcon
                              message="Asset fully processed and ready"
                              description="Script parsing, character analysis, and reference media profiling are complete."
                              className="text-xs"
                            />
                          )}

                          {/* Case C: Fallback when no profiling status is present (e.g. parsed without video uploaded) */}
                          {!asset.process_data?.profiling_status && (
                            <Alert
                              type="success"
                              showIcon
                              message="Asset fully processed and ready."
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

                          {/* Render the detailed Multi-stage Progress / Complete Card */}
                          {renderAIProfilingProgressCard()}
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
                          key: 'upload',
                          label: 'Upload Files (Script/Media)',
                          children: (
                            <UploadSource
                              type="script"
                              accept={[...SCRIPT_EXTENSIONS, ...MEDIA_EXTENSIONS].join(',')}
                              assetId={assetId as string}
                              asset={asset}
                              onSuccess={invalidateAsset}
                              disabled={uploadMutation.isLoading}
                            />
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
                        <Statistic label="Dialogues" value={characters.length > 0 ? persistedDialogueCount : processData.dialogues.length} />
                      )}
                      {processData.scenes && (
                        <Statistic label="Scenes" value={processData.scenes.length} />
                      )}
                      {processData.statistics?.word_count !== undefined && (
                        <Statistic label="Words" value={characters.length > 0 ? persistedWordCount : processData.statistics.word_count} />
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
                              message={<span className="font-bold text-amber-900 text-xs">Placeholder Names Detected</span>}
                              description={
                                <div className="space-y-1.5 mt-1 text-amber-950 font-medium leading-relaxed">
                                  <p className="text-[11px] text-amber-800">The parser identified placeholder-like characters in the script:</p>
                                  <div className="flex flex-col gap-1 max-h-[120px] overflow-y-auto">
                                    {processData.debug_info.validation_report.placeholder_names.map((name, idx) => (
                                      <div key={idx} className="bg-amber-100/40 px-2 py-1 rounded border border-amber-200/50 text-[11px] font-bold text-amber-900 w-fit">
                                        {name}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              }
                              className="bg-amber-50/80 border border-amber-200 p-2.5 rounded-lg"
                            />
                          )}
                          {renderDuplicateAliasGroupsSummary()}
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
