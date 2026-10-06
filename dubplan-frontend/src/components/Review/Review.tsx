import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Skeleton,
  Space,
  Tag,
  Typography,
  Upload,
  message,
  Row,
  Col,
  Select,
  Popconfirm,
  Modal,
  Form,
  Switch,
} from 'antd';
import { InboxOutlined, EditOutlined, DeleteOutlined } from '@ant-design/icons';
import { useMutation, useQueries, useQuery, useQueryClient } from 'react-query';
import { apiInstance } from '@utils';
import { useProjectId } from '@hooks/useProjectId';
import { useJobContext } from '@hooks/useJobContext';
import { ProjectShell } from '@components/ProjectShell';
import { useAuth } from '@contexts/AuthContext';
import type { Character, Dialogue, JobAsset } from '../../types/dubbing';

const { Title, Text } = Typography;
const { Dragger } = Upload;

// Deterministic per-character color palette. Colors are cycled by the
// character's index in the (alphabetically-returned) character list, not
// tied to any backend field.
const CHARACTER_COLORS = [
  '#1677ff',
  '#52c41a',
  '#fa8c16',
  '#eb2f96',
  '#722ed1',
  '#13c2c2',
  '#f5222d',
  '#2f54eb',
  '#a0d911',
  '#fa541c',
];
const getCharacterColor = (index: number) => CHARACTER_COLORS[index % CHARACTER_COLORS.length];

const isVideoUrl = (url: string) => /\.(mp4|mov|webm|mkv|avi|m4v)(\?.*)?$/i.test(url);
const isAudioUrl = (url: string) => /\.(mp3|wav|aac|flac|m4a|ogg)(\?.*)?$/i.test(url);

const formatTime = (seconds: number) => {
  if (isNaN(seconds) || seconds === Infinity || seconds === 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
};

// A single dialogue line, enriched with the character it belongs to and a
// rough playback time window. See the comment above `mergedLines` in the
// component for how ordering and timing are derived.
interface TimedDialogueLine extends Dialogue {
  characterName: string;
  characterIndex: number;
  startTime: number;
  endTime: number;
}

// Media/caption/timeline workspace. Split out of the main component purely
// to keep the (fairly involved) playback-sync state contained — it's still
// only ever rendered once per Review page.
const MediaReviewWorkspace = ({ assetId }: { assetId: string }) => {
  const queryClient = useQueryClient();
  const projectId = useProjectId();
  const { jobEpisodeMap } = useJobContext(projectId);
  const targetLanguage = jobEpisodeMap?.language_name || 'Target';
  const { canDeleteDialogue: canManage, canManageProjects, canEditDialogue } = useAuth();

  const waveformBars = useMemo(() => {
    const bars = [];
    const count = 80;
    for (let i = 0; i < count; i++) {
      const amplitude = 20 + Math.sin(i * 0.15) * 35 + Math.cos(i * 0.35) * 25 + Math.sin(i * 0.7) * 10;
      bars.push(Math.max(Math.min(amplitude, 90), 8));
    }
    return bars;
  }, []);

  const {
    data: asset,
    isLoading: isAssetLoading,
    isError: isAssetError,
    error: assetError,
  } = useQuery<JobAsset>(
    ['job-asset-detail', assetId],
    () => apiInstance.get(`core/job_asset/${assetId}/`),
    { enabled: !!assetId }
  );

  const isDubScript = asset?.script_type === 'dub';

  const { data: characters, isLoading: isCharactersLoading, isError: isCharactersError } =
    useQuery<Character[]>(
      ['characters', assetId],
      () => apiInstance.get('dubbing/character/', { params: { job_asset: assetId } }),
      { enabled: !!assetId }
    );
  const characterList = useMemo(() => characters ?? [], [characters]);

  // Fetch all dialogues globally for the entire script asset in a single, optimized chronological API call
  const { data: allDialoguesData, isLoading: isDialoguesLoading, isError: isDialoguesError } = useQuery(
    ['dialogues-all', assetId],
    (): Promise<Dialogue[]> =>
      apiInstance.get('dubbing/dialogue/', { params: { character__job_asset: assetId } }),
    {
      enabled: !!assetId,
    }
  );
  const allDialogues = useMemo(() => allDialoguesData ?? [], [allDialoguesData]);

  const [mediaChangedWarning, setMediaChangedWarning] = useState(false);

  const uploadMutation = useMutation<JobAsset, unknown, File>(
    (file) => {
      const formData = new FormData();
      formData.append('file_type', 'media');
      formData.append('file', file);
      return apiInstance.post(`core/job_asset/${assetId}/upload/`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    {
      onSuccess: () => {
        message.success('Media uploaded');
        queryClient.invalidateQueries(['dialogues']);
        queryClient.invalidateQueries(['job-asset-detail', assetId]);
        queryClient.invalidateQueries(['project-dashboard']);
        setMediaChangedWarning(true);
      },
      onError: () => {
        message.error('Upload failed — the backend may be unreachable.');
      },
    }
  );

  const removeMediaMutation = useMutation(
    () => apiInstance.patch(`core/job_asset/${assetId}/`, {
      source_media_link: null,
      source_media_file: null,
      source_media_asset_id: null,
    }),
    {
      onSuccess: () => {
        message.success('Media removed successfully');
        queryClient.invalidateQueries(['job-asset-detail', assetId]);
        queryClient.invalidateQueries(['project-dashboard']);
        setMediaChangedWarning(false);
      },
      onError: () => {
        message.error("Couldn't remove media — please try again");
      },
    }
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>('all');
  const [currentSearchText, setCurrentSearchText] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    id: string;
    character: string;
    content: string;
    emotional_tag: string;
    is_song: boolean;
  } | null>(null);

  const [expandedTranslationId, setExpandedTranslationId] = useState<string | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [translationsCache, setTranslationsCache] = useState<Record<string, string>>({});

  const [editingTranslationLineId, setEditingTranslationLineId] = useState<string | null>(null);
  const [editedOriginalText, setEditOriginalText] = useState<string>('');
  const [editedTranslationText, setEditTranslationText] = useState<string>('');

  const saveTranslationMutation = useMutation(
    ({ id, originalText, translatedText }: { id: string; originalText: string; translatedText: string }) => 
      apiInstance.patch(`dubbing/dialogue/${id}/`, { 
        original_text: originalText,
        content: originalText,
        translated_text: translatedText 
      }),
    {
      onSuccess: () => {
        message.success('Dialogue saved successfully');
        queryClient.invalidateQueries(['dialogues']);
        setEditingTranslationLineId(null);
      },
      onError: (err: any) => {
        const detail = err?.response?.data?.detail || 'Failed to save translation';
        message.error(detail);
      }
    }
  );

  const handleSaveTranslation = (id: string) => {
    saveTranslationMutation.mutate({ 
      id, 
      originalText: editedOriginalText,
      translatedText: editedTranslationText 
    });
  };

  const updateDialogueMutation = useMutation(
    ({
      id,
      payload,
    }: {
      id: string;
      payload: Partial<Pick<Dialogue, 'character' | 'content' | 'is_song' | 'emotional_tag'>>;
    }) => apiInstance.patch(`dubbing/dialogue/${id}/`, payload),
    {
      onSuccess: () => {
        message.success('Dialogue line updated');
        queryClient.invalidateQueries(['dialogues']);
        setEditingId(null);
        setEditDraft(null);
      },
      onError: () => {
        message.error("Couldn't save changes — please try again");
      },
    }
  );

  const deleteDialogueMutation = useMutation(
    (id: string) => apiInstance.patch(`dubbing/dialogue/${id}/`, { is_deleted: true }),
    {
      onSuccess: () => {
        message.success('Dialogue line deleted');
        queryClient.invalidateQueries(['dialogues']);
      },
      onError: () => {
        message.error("Couldn't delete this line — please try again");
      },
    }
  );

  const translateMutation = useMutation<
    { translated_content: string },
    Error,
    string
  >(
    (lineId) => apiInstance.post(`dubbing/dialogue/${lineId}/translate/`),
    {
      onSuccess: async (data, lineId) => {
        try {
          await apiInstance.patch(`dubbing/dialogue/${lineId}/`, {
            translated_text: data.translated_content
          });
          setTranslationsCache((prev) => ({ ...prev, [lineId]: data.translated_content }));
          queryClient.invalidateQueries(['dialogues']);
          message.success('Translation generated and saved');
        } catch (patchErr) {
          message.error('Translation generated but failed to save to database');
        }
      },
      onError: (err: any) => {
        const errorMsg = err?.response?.data?.detail || err?.message || 'Translation failed. Please try again.';
        message.error(errorMsg);
      },
      onSettled: () => {
        setTranslatingId(null);
      },
    }
  );

  const handleTranslateClick = (lineId: string, text?: string) => {
    if (expandedTranslationId === lineId) {
      setExpandedTranslationId(null);
      return;
    }

    if (translationsCache[lineId]) {
      setExpandedTranslationId(lineId);
      return;
    }

    setTranslatingId(lineId);
    translateMutation.mutate(lineId);
  };

  const startEdit = (line: Dialogue) => {
    setEditingId(line.id);
    setEditDraft({
      id: line.id,
      character: line.character,
      content: line.content,
      emotional_tag: line.emotional_tag ?? '',
      is_song: line.is_song,
    });
  };

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const setMediaRef = (el: HTMLVideoElement | HTMLAudioElement | null) => {
    mediaRef.current = el;
  };
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [showCaptions, setShowCaptions] = useState(true);

  const handleLoadedMetadata = () => {
    if (mediaRef.current) setDuration(mediaRef.current.duration || 0);
  };
  const handleTimeUpdate = () => {
    if (mediaRef.current) setCurrentTime(mediaRef.current.currentTime || 0);
  };
  const seekTo = (time: number) => {
    if (mediaRef.current) mediaRef.current.currentTime = time;
  };

  // Maps the chronologically-ordered allDialogues stream directly, adding character display metadata.
  const mergedLines = useMemo<TimedDialogueLine[]>(() => {
    const rows = allDialogues as Dialogue[];
    
    // Create lookups to easily add character names and indices
    const charMap = new Map(characterList.map((c, idx) => [c.id, { name: c.name, index: idx }]));

    const mappedRows = rows.map((line) => {
      const charInfo = charMap.get(line.character);
      return {
        ...line,
        characterName: charInfo?.name || 'Unknown',
        characterIndex: charInfo?.index ?? -1,
      };
    });

    const total = mappedRows.length;
    return mappedRows.map((row, index) => {
      // Use real timing from the semantic alignment engine if available, 
      // otherwise fall back to linear chronological interpolation across media duration.
      const startVal = row.start_time;
      const endVal = row.end_time;
      const hasTiming = startVal !== undefined && startVal !== null;

      let startTime = 0;
      let endTime = 0;

      if (hasTiming) {
        startTime = startVal;
        if (endVal !== undefined && endVal !== null) {
          endTime = endVal;
        } else {
          // If no end time, look at the start time of the next sequential line
          const nextRow = mappedRows[index + 1];
          const nextStartVal = nextRow?.start_time;
          if (nextStartVal !== undefined && nextStartVal !== null) {
            endTime = nextStartVal;
          } else {
            endTime = startVal + 2.0;
          }
        }
      } else {
        startTime = total > 0 && duration > 0 ? (index / total) * duration : 0;
        endTime = total > 0 && duration > 0 ? ((index + 1) / total) * duration : 0;
      }

      return {
        ...row,
        startTime,
        endTime,
      };
    });
  }, [characterList, duration, allDialogues]);

  const filteredLines = useMemo(() => {
    let list = mergedLines;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((line) => line.content.toLowerCase().includes(q));
    }
    if (selectedCharacterId !== 'all') {
      list = list.filter((line) => line.character === selectedCharacterId);
    }
    return list;
  }, [mergedLines, searchQuery, selectedCharacterId]);

  const activeLine = useMemo(() => {
    if (mergedLines.length === 0) return undefined;
    return mergedLines.find((line) =>
      currentTime >= line.startTime && currentTime < line.endTime
    );
  }, [mergedLines, currentTime]);

  useEffect(() => {
    if (!asset?.source_media_link) {
      setDuration(0);
      setCurrentTime(0);
      setMediaChangedWarning(false);
    }
  }, [asset?.source_media_link]);

  // Log active dialogue details exactly once per transition
  const lastLoggedLineId = useRef<string | null>(null);
  useEffect(() => {
    if (activeLine && activeLine.id !== lastLoggedLineId.current) {
      lastLoggedLineId.current = activeLine.id;
      console.log(`[Review Sync] active dialogue id: ${activeLine.id} | script_order: ${activeLine.script_order} | start: ${activeLine.startTime}s | end: ${activeLine.endTime}s | currentTime: ${currentTime.toFixed(2)}s | content: "${activeLine.content}"`);
    } else if (!activeLine && lastLoggedLineId.current !== null) {
      lastLoggedLineId.current = null;
    }
  }, [activeLine, currentTime]);

  useEffect(() => {
    if (activeLine) {
      itemRefs.current[activeLine.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLine]);

  const isVideo = useMemo(() => {
    if (!asset?.source_media_link) return false;
    const fileName = asset?.source_media_file || '';
    const link = asset?.source_media_link;
    return isVideoUrl(fileName) || isVideoUrl(link);
  }, [asset?.source_media_file, asset?.source_media_link]);

  const isAudio = useMemo(() => {
    if (!asset?.source_media_link) return false;
    const fileName = asset?.source_media_file || '';
    const link = asset?.source_media_link;
    return isAudioUrl(fileName) || isAudioUrl(link);
  }, [asset?.source_media_file, asset?.source_media_link]);

  const isAudioOnly = useMemo(() => isAudio && !isVideo, [isAudio, isVideo]);

  if (isAssetLoading) return <Skeleton active paragraph={{ rows: 4 }} />;

  if (isAssetError || !asset) {
    return (
      <Card className="border-0 shadow-none bg-gradient-to-br from-blue-50 to-indigo-50">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="No review media available yet"
          style={{ paddingTop: 40, paddingBottom: 40 }}
        >
          <p className="text-xs text-gray-500">
            Review media will be available once a reference video or audio file has been uploaded.
          </p>
        </Empty>
      </Card>
    );
  }

  return (
    <Row gutter={24} className="items-start">
      {/* LEFT COLUMN: Media upload and playback */}
      <Col xs={24} xl={12} className="mb-6 xl:mb-0">
        {!asset.source_media_link ? (
          <div className="flex flex-col justify-center">
            <Text type="secondary" className="block mb-4">
              No review media has been attached to this asset yet. {canManageProjects ? 'Upload the reference video or audio file to enable synced caption and timeline review.' : 'An administrator or manager will upload the reference video or audio file shortly.'}
            </Text>
            {canManageProjects ? (
              <Dragger
                accept=".mp4,.mov,.webm,.mp3,.wav,.txt,.pdf,.srt,.vtt,.docx,.doc,.rtf,.xlsx,.csv"
                multiple={false}
                showUploadList={false}
                disabled={uploadMutation.isLoading}
                beforeUpload={(file) => {
                  uploadMutation.mutate(file);
                  return false;
                }}
              >
                <p className="ant-upload-drag-icon">
                  <InboxOutlined />
                </p>
                <p className="ant-upload-text">
                  {uploadMutation.isLoading ? 'Uploading…' : 'Click or drag a media file to this area'}
                </p>
                <p className="ant-upload-hint">Supports .mp4, .mov, .webm, .mp3, .wav</p>
              </Dragger>
            ) : (
              <Empty description="Awaiting review media" />
            )}
            {uploadMutation.isError && (
              <Alert className="mt-2" type="error" showIcon message="Could not upload the file" />
            )}
          </div>
        ) : (
          <div className="flex flex-col">
            {/* Action Toolbar */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-3 bg-gray-50/50 p-2 rounded border border-gray-100">
              <Text strong style={{ fontSize: '11px' }} className="text-gray-700 truncate max-w-xs">
                Ref: <span className="text-gray-500 font-normal">{asset.source_media_file || 'Attached Reference'}</span>
              </Text>

              <Space size="middle" className="text-xs">
                {/* Replace Media */}
                {canManageProjects && (
                  <Upload
                    accept=".mp4,.mov,.webm,.mp3,.wav,.txt,.pdf,.srt,.vtt,.docx,.doc,.rtf,.xlsx,.csv"
                    multiple={false}
                    showUploadList={false}
                    disabled={uploadMutation.isLoading}
                    beforeUpload={(file) => {
                      uploadMutation.mutate(file);
                      return false;
                    }}
                  >
                    <Button size="small" type="link" className="p-0 text-xs text-blue-500 font-semibold" loading={uploadMutation.isLoading}>
                      Replace Media
                    </Button>
                  </Upload>
                )}

                {/* Download */}
                <Button
                  size="small"
                  type="link"
                  className="p-0 text-xs text-gray-500 hover:text-blue-500 font-semibold"
                  onClick={() => asset.source_media_link && window.open(asset.source_media_link, '_blank')}
                >
                  Download
                </Button>

                {/* Remove Media */}
                {canManageProjects && (
                  <Popconfirm
                    title="Remove this reference media? This will reset the workspace."
                    okText="Remove"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => removeMediaMutation.mutate()}
                  >
                    <Button
                      size="small"
                      type="link"
                      danger
                      className="p-0 text-xs font-semibold"
                      loading={removeMediaMutation.isLoading}
                    >
                      Remove
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            </div>

            {/* Timestamps warning alert */}
            {mediaChangedWarning && (
              <Alert
                message="This media differs from the original. Existing dialogue timings may need to be regenerated."
                type="warning"
                showIcon
                closable
                onClose={() => setMediaChangedWarning(false)}
                className="mb-3 text-xs"
              />
            )}

            {/* Cinema Video Container or Audio Player Slot */}
            {!isAudioOnly ? (
              <div style={{
                position: 'relative',
                background: '#090909',
                borderRadius: 6,
                overflow: 'hidden',
                border: '1px solid #1f1f1f',
                boxShadow: 'inset 0 0 30px rgba(0,0,0,0.95)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '360px',
                width: '100%',
              }}>
                <video
                  key={asset.source_media_link || 'no-source'}
                  ref={setMediaRef}
                  controls
                  width="100%"
                  preload="metadata"
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                >
                  {asset.source_media_link && (
                    <source src={asset.source_media_link} />
                  )}
                </video>

                {showCaptions && activeLine && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 56,
                      left: 0,
                      right: 0,
                      textAlign: 'center',
                      pointerEvents: 'none',
                      zIndex: 10,
                    }}
                  >
                    <span
                      style={{
                        background: 'rgba(0,0,0,0.85)',
                        color: '#fff',
                        padding: '6px 16px',
                        borderRadius: 4,
                        display: 'inline-block',
                        maxWidth: '85%',
                        fontSize: '13px',
                        fontWeight: 500,
                        border: '1px solid rgba(255,255,255,0.1)',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
                      }}
                    >
                      <span style={{ color: getCharacterColor(activeLine.characterIndex), fontWeight: 700 }}>
                        {activeLine.characterName}:{' '}
                      </span>
                      {isDubScript ? (activeLine.translated_text || activeLine.content) : activeLine.content}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div style={{
                background: '#1d1d1d',
                borderRadius: 6,
                border: '1px solid #303030',
                padding: '12px 16px',
                width: '100%',
                marginBottom: '8px',
              }}>
                <audio
                  key={asset.source_media_link || 'no-source'}
                  ref={setMediaRef}
                  controls
                  preload="metadata"
                  style={{ width: '100%', display: 'block' }}
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                >
                  {asset.source_media_link && (
                    <source src={asset.source_media_link} />
                  )}
                </audio>
              </div>
            )}

            {/* Captions Control Bar */}
            <div className="mt-2.5 mb-1.5 flex items-center justify-between">
              <Text type="secondary" style={{ fontSize: '11px', color: '#8c8c8c' }}>
                Timeline track segments represent script line positions — click a segment to seek.
              </Text>
              <Button size="small" type="text" onClick={() => setShowCaptions((v) => !v)} style={{ fontSize: '11px', color: '#1890ff' }}>
                {showCaptions ? 'Hide captions' : 'Show captions'}
              </Button>
            </div>

            {/* Professional DAW-style Timeline workspace */}
            <div style={{
              background: '#141414',
              borderRadius: 6,
              border: '1px solid #303030',
              position: 'relative',
              height: isAudioOnly ? '260px' : '120px',
              overflow: 'hidden',
              boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            }}>
              {/* Time Ruler Ticks */}
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: '24px',
                borderBottom: '1px solid #303030',
                background: '#1d1d1d',
                display: 'flex',
                justifyContent: 'space-between',
                padding: '0 12px',
                alignItems: 'center',
                pointerEvents: 'none',
                zIndex: 5,
              }}>
                <span style={{ color: '#8c8c8c', fontSize: '9px', fontFamily: 'monospace' }}>00:00.00</span>
                <span style={{ color: '#595959', fontSize: '9px', fontFamily: 'monospace' }}>
                  {formatTime(duration * 0.25)}
                </span>
                <span style={{ color: '#595959', fontSize: '9px', fontFamily: 'monospace' }}>
                  {formatTime(duration * 0.5)}
                </span>
                <span style={{ color: '#595959', fontSize: '9px', fontFamily: 'monospace' }}>
                  {formatTime(duration * 0.75)}
                </span>
                <span style={{ color: '#8c8c8c', fontSize: '9px', fontFamily: 'monospace' }}>
                  {formatTime(duration)}
                </span>
              </div>

              {/* Procedural background wave representation */}
              <div style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: '28px',
                bottom: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 12px',
                pointerEvents: 'none',
                opacity: isAudioOnly ? 0.35 : 0.12,
              }}>
                {waveformBars.map((h, i) => (
                  <div
                    key={i}
                    style={{
                      width: '3px',
                      height: `${h}%`,
                      background: 'linear-gradient(to top, #1890ff, #722ed1)',
                      borderRadius: '1.5px',
                    }}
                  />
                ))}
              </div>

              {/* Track Grid Lines */}
              <div style={{
                position: 'absolute',
                top: '24px',
                bottom: 0,
                left: '25%',
                width: '1px',
                background: 'rgba(255,255,255,0.04)',
                pointerEvents: 'none',
              }} />
              <div style={{
                position: 'absolute',
                top: '24px',
                bottom: 0,
                left: '50%',
                width: '1px',
                background: 'rgba(255,255,255,0.04)',
                pointerEvents: 'none',
              }} />
              <div style={{
                position: 'absolute',
                top: '24px',
                bottom: 0,
                left: '75%',
                width: '1px',
                background: 'rgba(255,255,255,0.04)',
                pointerEvents: 'none',
              }} />

              {/* Dialogue segment blocks */}
              {duration > 0 &&
                mergedLines.map((line) => {
                  const isActive = activeLine?.id === line.id;
                  const leftPct = (line.startTime / duration) * 100;
                  const widthPct = ((line.endTime - line.startTime) / duration) * 100;

                  return (
                    <div
                      key={line.id}
                      onClick={() => seekTo(line.startTime)}
                      style={{
                        position: 'absolute',
                        left: `${leftPct}%`,
                        width: `${Math.max(widthPct, 1.2)}%`,
                        top: isAudioOnly ? '110px' : '52px',
                        height: '38px',
                        background: getCharacterColor(line.characterIndex),
                        opacity: isActive ? 1 : 0.65,
                        borderRadius: 4,
                        cursor: 'pointer',
                        border: isActive ? '2px solid #fff' : '1px solid rgba(255,255,255,0.15)',
                        boxShadow: isActive ? '0 0 10px rgba(24,144,255,0.8)' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        padding: '0 8px',
                        overflow: 'hidden',
                        transition: 'all 0.15s ease',
                        zIndex: isActive ? 10 : 1,
                      }}
                      title={`${line.characterName}: ${line.content}`}
                    >
                      <span style={{
                        color: '#fff',
                        fontSize: '10px',
                        fontWeight: 700,
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textShadow: '0 1px 2px rgba(0,0,0,0.8)',
                      }}>
                        {line.characterName}
                      </span>
                    </div>
                  );
                })}

              {/* Red Sweeping Playhead */}
              {duration > 0 && (
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: `${(currentTime / duration) * 100}%`,
                    width: '2px',
                    background: '#ff4d4f',
                    pointerEvents: 'none',
                    zIndex: 20,
                  }}
                >
                  <div style={{
                    position: 'absolute',
                    top: 18,
                    left: -5,
                    width: 12,
                    height: 12,
                    background: '#ff4d4f',
                    borderRadius: '50%',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.5)',
                  }} />
                </div>
              )}
            </div>
          </div>
        )}
      </Col>

      {/* RIGHT COLUMN: Dialogue management workspace */}
      <Col xs={24} xl={12}>
        {isCharactersLoading || isDialoguesLoading ? (
          <Skeleton active paragraph={{ rows: 6 }} />
        ) : isCharactersError || isDialoguesError ? (
          <Alert
            type="warning"
            showIcon
            message="Couldn't load the script"
            description="Characters or dialogue lines may be unreachable right now."
          />
        ) : mergedLines.length === 0 ? (
          <Empty description="No dialogue lines yet — parse a script from the Script tab first" />
        ) : (
          <div className="flex flex-col">
            {/* Search and filter controls */}
            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <Input
                placeholder="Search dialogue text..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ flex: 1 }}
                allowClear
              />
              <Select
                showSearch
                value={selectedCharacterId}
                onChange={(value) => {
                  setSelectedCharacterId(value);
                  setCurrentSearchText('');
                }}
                onSearch={(value) => setCurrentSearchText(value)}
                onDropdownVisibleChange={(open) => {
                  if (!open) {
                    setCurrentSearchText('');
                  }
                }}
                filterOption={(input, option) => {
                  if (!option) return false;
                  return option.label.toLowerCase().includes(input.toLowerCase());
                }}
                filterSort={(optionA, optionB) => {
                  const labelA = (optionA?.label ?? '').toLowerCase();
                  const labelB = (optionB?.label ?? '').toLowerCase();
                  const search = currentSearchText.toLowerCase();

                  if (optionA?.value === 'all') return -1;
                  if (optionB?.value === 'all') return 1;

                  if (search) {
                    const startsA = labelA.startsWith(search);
                    const startsB = labelB.startsWith(search);
                    if (startsA && !startsB) return -1;
                    if (!startsA && startsB) return 1;
                  }

                  return labelA.localeCompare(labelB);
                }}
                style={{ minWidth: 160 }}
                options={[
                  { value: 'all', label: 'All Characters' },
                  ...characterList.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            </div>

            {/* List of Dialogue Cards - Balanced height to equal left column exactly */}
            <div
              style={{
                height: isAudioOnly ? '310px' : '450px',
                overflowY: 'auto',
                paddingRight: 4,
              }}
              className="space-y-3"
            >
              {filteredLines.length === 0 ? (
                <Empty description="No matching dialogue lines found" />
              ) : (
                filteredLines.map((line) => {
                  console.log({
                    scriptType: asset?.script_type,
                    isDubScript,
                    content: line.content,
                    translated: line.translated_text,
                    renderedValue: isDubScript ? line.translated_text : line.content,
                  });
                  const isExpanded = expandedTranslationId === line.id;
                  const isTranslating = translatingId === line.id;
                  const wordsCount = line.content.trim().split(/\s+/).filter(Boolean).length;

                  return (
                    <Card
                      key={line.id}
                      size="small"
                      className="hover:shadow-md transition-shadow duration-150 border-l-4"
                      style={{
                        borderLeftColor: getCharacterColor(line.characterIndex),
                        background: activeLine?.id === line.id ? '#e6f4ff' : undefined,
                      }}
                    >
                      <div className="flex justify-between items-start gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-gray-400 text-xs font-bold">
                            #{line.line_number}
                          </span>
                          <Tag color={getCharacterColor(line.characterIndex)} className="font-semibold m-0">
                            {line.characterName}
                          </Tag>
                          {line.emotional_tag && (
                            <Tag color="blue" className="text-[10px] m-0">
                              {line.emotional_tag}
                            </Tag>
                          )}
                          {line.is_song && (
                            <Tag color="purple" className="text-[10px] m-0">
                              Song
                            </Tag>
                          )}
                        </div>

                        <Text type="secondary" style={{ fontSize: '11px' }}>
                          {wordsCount} word{wordsCount === 1 ? '' : 's'}
                        </Text>
                      </div>

                      {/* Click text to seek player - only for non-dub scripts */}
                      {!isDubScript && (
                        <div
                          className="mb-2 hover:bg-black/5 p-1 rounded transition-colors duration-100"
                          onClick={() => seekTo(line.startTime)}
                          ref={(el) => {
                            itemRefs.current[line.id] = el;
                          }}
                        >
                          <Text className="text-gray-800 text-sm leading-relaxed">{line.content}</Text>
                        </div>
                      )}

                      {/* If script type is Dub Script, show Dub Dialogue directly */}
                      {isDubScript ? (
                        <div 
                          className="mt-2 p-3 bg-gray-50 hover:bg-gray-100/70 rounded border border-gray-100 text-xs space-y-2 cursor-pointer transition-colors duration-100"
                          onClick={() => seekTo(line.startTime)}
                          ref={(el) => {
                            itemRefs.current[line.id] = el;
                          }}
                        >
                          <div className="flex justify-between items-center">
                            <Text type="secondary" strong style={{ fontSize: '10px' }} className="uppercase block tracking-wider text-gray-400">
                              Dub Dialogue
                            </Text>
                            <div className="flex items-center gap-1">
                              {canEditDialogue && (
                                <Button
                                  size="small"
                                  type="text"
                                  icon={<EditOutlined className="text-gray-400 hover:text-blue-500" />}
                                  onClick={() => startEdit(line)}
                                />
                              )}
                              {canManage && (
                                <Popconfirm
                                  title={`Delete line ${line.line_number}?`}
                                  okText="Delete"
                                  okButtonProps={{ danger: true }}
                                  onConfirm={() => deleteDialogueMutation.mutate(line.id)}
                                >
                                  <Button
                                    size="small"
                                    type="text"
                                    danger
                                    icon={<DeleteOutlined className="text-gray-400 hover:text-red-500" />}
                                    loading={
                                      deleteDialogueMutation.isLoading &&
                                      deleteDialogueMutation.variables === line.id
                                    }
                                  />
                                </Popconfirm>
                              )}
                            </div>
                          </div>
                          <div>
                            {editingTranslationLineId === line.id ? (
                              <div className="space-y-2 mt-1.5">
                                <Input.TextArea
                                  rows={3}
                                  value={editedTranslationText}
                                  onChange={(e) => setEditTranslationText(e.target.value)}
                                  placeholder="Type dub script line..."
                                />
                                <Space size={8}>
                                  <Button 
                                    size="small" 
                                    type="primary" 
                                    onClick={() => handleSaveTranslation(line.id)}
                                    loading={saveTranslationMutation.isLoading}
                                  >
                                    Save
                                  </Button>
                                  <Button 
                                    size="small" 
                                    onClick={() => setEditingTranslationLineId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </Space>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <Text className="text-gray-800 font-medium block leading-relaxed">
                                  {line.translated_text || <Text italic type="secondary">No dub text yet.</Text>}
                                </Text>
                                {canEditDialogue && (
                                  <Button
                                    size="small"
                                    type="link"
                                    icon={<EditOutlined />}
                                    className="p-0 text-xs text-blue-500 font-medium"
                                    onClick={() => {
                                      setEditingTranslationLineId(line.id);
                                      setEditOriginalText(line.original_text || line.content || '');
                                      setEditTranslationText(line.translated_text || '');
                                    }}
                                  >
                                    Edit Dub Dialogue
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        // Standard Source Script Flow (Original Dialogue & Dub Dialogue both visible)
                        <>
                          <div className="flex justify-between items-center border-t border-t-gray-100/60 pt-2 text-xs">
                            <div>
                              {canEditDialogue && (
                                <Button
                                  type="link"
                                  size="small"
                                  className="p-0 text-xs text-blue-500 font-medium"
                                  loading={isTranslating}
                                  onClick={() => handleTranslateClick(line.id, line.content)}
                                >
                                  {(line.translated_text || translationsCache[line.id]) ? 'Re-translate' : 'Auto Translate'}
                                </Button>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              {canEditDialogue && (
                                <Button
                                  size="small"
                                  type="text"
                                  icon={<EditOutlined className="text-gray-400 hover:text-blue-500" />}
                                  onClick={() => startEdit(line)}
                                />
                              )}

                              {canManage && (
                                <Popconfirm
                                  title={`Delete line ${line.line_number}?`}
                                  okText="Delete"
                                  okButtonProps={{ danger: true }}
                                  onConfirm={() => deleteDialogueMutation.mutate(line.id)}
                                >
                                  <Button
                                    size="small"
                                    type="text"
                                    danger
                                    icon={<DeleteOutlined className="text-gray-400 hover:text-red-500" />}
                                    loading={
                                      deleteDialogueMutation.isLoading &&
                                      deleteDialogueMutation.variables === line.id
                                    }
                                  />
                                </Popconfirm>
                              )}
                            </div>
                          </div>

                          {/* Render the Dub Dialogue section only if a translation exists or we are currently editing */}
                          {(line.translated_text || translationsCache[line.id] || editingTranslationLineId === line.id) && (
                            <div className="mt-3 p-3 bg-gray-50 rounded border border-gray-100 text-xs space-y-2">
                              <div>
                                <Text type="secondary" strong style={{ fontSize: '10px' }} className="uppercase block tracking-wider mb-1 text-gray-400">
                                  Dub Dialogue
                                </Text>
                                {editingTranslationLineId === line.id ? (
                                  <div className="space-y-2 mt-1.5">
                                    <Input.TextArea
                                      rows={2}
                                      value={editedTranslationText}
                                      onChange={(e) => setEditTranslationText(e.target.value)}
                                      placeholder="Type dub script line..."
                                    />
                                    <Space size={8}>
                                      <Button 
                                        size="small" 
                                        type="primary" 
                                        onClick={() => handleSaveTranslation(line.id)}
                                        loading={saveTranslationMutation.isLoading}
                                      >
                                        Save
                                      </Button>
                                      <Button 
                                        size="small" 
                                        onClick={() => setEditingTranslationLineId(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </Space>
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    <Text className="text-gray-800 font-medium block leading-relaxed">
                                      {line.translated_text || translationsCache[line.id]}
                                    </Text>
                                    {canEditDialogue && (
                                      <Button
                                        size="small"
                                        type="link"
                                        icon={<EditOutlined />}
                                        className="p-0 text-xs text-blue-500 font-medium"
                                        onClick={() => {
                                          setEditingTranslationLineId(line.id);
                                          setEditOriginalText(line.original_text || line.content || '');
                                          setEditTranslationText(line.translated_text || translationsCache[line.id] || '');
                                        }}
                                      >
                                        Edit Dub Dialogue
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </Card>
                  );
                })
              )}
            </div>
          </div>
        )}
      </Col>

      {/* EDIT DIALOGUE MODAL */}
      <Modal
        title="Edit Dialogue Line"
        open={editingId !== null}
        onCancel={() => {
          setEditingId(null);
          setEditDraft(null);
        }}
        onOk={() => {
          if (!editDraft) return;
          const content = editDraft.content.trim();
          if (!content) {
            message.warning('Dialogue content cannot be empty');
            return;
          }
          updateDialogueMutation.mutate({
            id: editDraft.id,
            payload: {
              character: editDraft.character,
              content,
              emotional_tag: editDraft.emotional_tag.trim() || null,
              is_song: editDraft.is_song,
            },
          });
        }}
        confirmLoading={updateDialogueMutation.isLoading}
        width={780}
        bodyStyle={{ maxHeight: 'calc(80vh - 110px)', overflowY: 'auto', overflowX: 'hidden' }}
        okText="Save"
        cancelText="Cancel"
      >
        {editDraft && (
          <Form layout="vertical" className="mt-4">
            <Form.Item label="Character" required>
              <Select
                value={editDraft.character}
                onChange={(value) => setEditDraft({ ...editDraft, character: value })}
                options={characterList.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Form.Item>
            <Form.Item label="Dialogue Text" required>
              <Input.TextArea
                rows={4}
                value={editDraft.content}
                onChange={(e) => setEditDraft({ ...editDraft, content: e.target.value })}
              />
            </Form.Item>
            <Form.Item label="Emotion">
              <Input
                placeholder="e.g. hopeful"
                value={editDraft.emotional_tag}
                onChange={(e) => setEditDraft({ ...editDraft, emotional_tag: e.target.value })}
              />
            </Form.Item>
            <Form.Item label="Song / Line Type">
              <div className="flex items-center gap-2">
                <Switch
                  checked={editDraft.is_song}
                  onChange={(checked) => setEditDraft({ ...editDraft, is_song: checked })}
                />
                <Text>{editDraft.is_song ? 'Song' : 'Standard Line'}</Text>
              </div>
            </Form.Item>
          </Form>
        )}
      </Modal>
    </Row>
  );
};

// Review tab: focused on reviewing media and dialogues
const Review = () => {
  const projectId = useProjectId();

  const { isLoading: isContextLoading, isError: isContextError, assetId } =
    useJobContext(projectId);

  return (
    <ProjectShell projectId={projectId} activeTab="review">
      <Title level={4} className="!mt-0">
        Review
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
          {assetId ? (
            <Card className="mb-4" title="Media Review">
              <MediaReviewWorkspace assetId={assetId} />
            </Card>
          ) : (
            <Card className="border-0 shadow-none bg-gradient-to-br from-blue-50 to-indigo-50">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No review media available yet"
                style={{ paddingTop: 40, paddingBottom: 40 }}
              >
                <p className="text-xs text-gray-500">
                  Review media will be available once a reference video or audio file has been uploaded.
                </p>
              </Empty>
            </Card>
          )}
        </>
      )}
    </ProjectShell>
  );
};

export default Review;
