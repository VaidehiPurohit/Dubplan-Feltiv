// Shared API resource types for the dubplan-backend Django API. All IDs are
// Hashid strings. Field names match the DRF serializers exactly (snake_case,
// mirroring the Django model field names) — see dubplan-backend/dubbing and
// dubplan-backend/core for the source of truth.

export interface JobAsset {
  id: string;
  project: string;
  job: string;
  source_scripts_status: 'U' | 'NU' | 'NA' | 'DT';
  source_scripts_file: string | null;
  source_scripts_link: string | null;
  source_media_file: string | null;
  source_media_link: string | null;
  delivery_scripts_status: 'P' | 'IN' | 'C' | 'D' | 'NA' | 'E' | 'DT';
  process_data: Record<string, any> | null;
  progress: number;
  progress_computed?: number;
  current_stage: string | null;
  error_log: Record<string, any> | null;
  script_type?: 'source' | 'dub';
  profiling_status?: 'Pending' | 'Running' | 'Completed' | 'Failed';
}

// POST core/job_asset/{id}/upload/ (multipart: file_type, file) -> JobAsset
export type UploadFileType = 'script' | 'media';

// GET core/job_asset/{id}/parse-status/
export interface TranscriptionClip {
  status: 'pending' | 'processing' | 'done' | 'error';
  start_sec: number;
  end_sec: number;
  error?: string;
}

export interface ParseStatusResponse {
  phase: 'pending' | 'transcribing' | 'parsing' | 'done' | 'error';
  progress: number;
  delivery_scripts_status: JobAsset['delivery_scripts_status'];
  total: number | null;
  clips: TranscriptionClip[] | null;
}

export interface JobEpisodeMap {
  id: string;
  job: string;
  episode: string;
  dub_language: string;
  casting_initialized: boolean;
  job_name?: string;
  episode_number?: number;
  season_number?: number | null;
  episode_title?: string;
  series_name?: string;
  series_id?: string;
  series_type?: 'series' | 'movie';
  language_name?: string;
  language_code?: string;
}

export interface ProjectDashboard {
  job_episode_map: JobEpisodeMap;
  assets: JobAsset[];
  casting_initialized: boolean;
}

export interface JobHeader {
  id: string;
  name: string;
  code: string;
  job_status: 0 | 1 | 2 | 3;
  project: string;
  product: string | null;
}

export interface AssetProgress {
  perc: number;
  stages: { code: string; name: string; is_completed: boolean }[];
}

export interface Character {
  id: string;
  job_asset: string;
  name: string;
  gender: string | null;
  age_range: string | null;
  tone: string | null;
  personality: string | null;
  dialogue_count: number;
  word_count: number;
  role_type: string | null;
  is_narrator: boolean;
  has_songs: boolean;
  master_character: string | null;
  master_match_method: string | null;
  master_match_confidence: number | null;
  appearance?: string | null;
  clothing?: string | null;
  video_confidence?: number | null;
  visible_in_video?: boolean | null;
}

export interface DialogueTranslationVersion {
  id: string;
  dialogue: string;
  translated_text: string | null;
  edited_by_name: string | null;
  version_number: number;
  created: string;
}

export interface Dialogue {
  id: string;
  character: string;
  line_number: number;
  script_order?: number | null;
  content: string;
  original_text: string | null;
  translated_text: string | null;
  word_count: number;
  is_song: boolean;
  emotional_tag: string | null;
  recorded: boolean;
  recorded_session: string | null;
  versions?: DialogueTranslationVersion[];
  start_time?: number | null;
  end_time?: number | null;
}

export interface ActorWarning {
  status: Actor['status'];
  is_warning: boolean;
}

export interface Actor {
  id: string;
  name: string;
  status: 'active' | 'unavailable' | 'contract_ended' | 'retired' | 'deceased';
  gender: string | null;
  age_range: string | null;
  languages: string[];
  voice_tone: string | null;
  accent: string | null;
  currency: string | null;
  cost_per_hour: number | null;
  performance_rating: number | null;
  avg_retake_rate: number | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
}

export interface ActorPreviousWork {
  id: string;
  actor: string;
  project_title: string;
  character_name: string | null;
  role_type: string | null;
  language: string | null;
  studio: string | null;
  director: string | null;
  year: number | null;
  episode_count: number | null;
  work_status: string | null;
  notes: string | null;
  cost_per_hour: number | null;
}

export interface WriterPreviousWork {
  id: string;
  writer: string;
  content_type: 'series' | 'movie';
  project_title: string;
  role_type: 'Script Writer' | 'Dialogue Writer' | 'Adaptation Writer';
  language: string;
  year: number;
  episode_count: number;
  cost_per_episode: number;
  notes?: string;
  created?: string;
  modified?: string;
}

export interface Writer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  languages: string[];
  translation_pairs: string | null;
  years_of_experience: number | null;
  notes: string | null;
  is_active: boolean;
  skills: string[];
  portfolio_url: string | null;
  resume: string | null;
  rate_per_episode: number | null;
}

export interface JobCasting {
  id: string;
  job: string;
  character: string;
  actor: string;
  is_reused: boolean;
  status: 'proposed' | 'assigned' | 'confirmed' | 'recorded' | 'completed';
  notes: string | null;
  negotiated_rate: number | null;
  project_rate?: number | null;
}

export interface CastingSuggestion {
  character_id: string;
  character_name: string;
  suggested_actor_id: string | null;
  suggested_actor_name?: string;
  confidence: number | null;
  reason: string;
  cost_per_line?: number;
  history_count: number;
  suggested_actor_warning?: ActorWarning;
}

export interface ReuseStatusRow {
  character_id: string;
  character_name: string;
  has_continuity_actor: boolean;
  continuity_actor_id: string | null;
  continuity_actor_name: string | null;
  already_cast: boolean;
  casting_id?: string | null;
  cast_actor_id: string | null;
  cast_actor_name: string | null;
  is_reused: boolean;
  project_rate?: number | null;
  history_count: number;
  actor_warning: ActorWarning | null;
}

// GET dubbing/job-casting/actor-history/?character=<id>
export interface ActorHistoryEntry {
  actor_id: string;
  actor_name: string;
  start_episode: string | null;
  end_episode: string | null;
  is_current: boolean;
  cost_per_line: number | null;
}

// POST dubbing/job-casting/auto-inherit/ {job}
export interface AutoInheritResult {
  already_initialized: boolean;
  auto_cast_count: number;
  total_characters: number;
}

export interface Studio {
  id: string;
  name: string;
  location: string | null;
  room_count: number;
  hourly_rate: number | null;
  operating_start: string | null;
  operating_end: string | null;
  time_zone: string | null;
  currency: string | null;
  notes: string | null;
  status: number | null;
}

export interface StudioRoom {
  id: string;
  studio: string;
  room_name: string;
  room_type: string | null;
  capacity: number | null;
  hourly_cost: number | null;
  default_engineer: string | null;
  status: number | null;
  notes: string | null;
}

export interface RoomAvailability {
  id: string;
  room: string;
  day_of_week: string;
  start_time: string;
  end_time: string;
}

export interface StudioBooking {
  id: string;
  room: string;
  job: string | null;
  episode: string | null;
  booking_date: string;
  start_time: string;
  end_time: string;
  duration_hours: number | null;
  total_cost: number | null;
  booking_status: string;
  notes: string | null;
}

export interface AvailabilitySlot {
  date: string;
  start_time: string;
  end_time: string;
  has_bookings: boolean;
  booked_ranges: { start_time: string; end_time: string }[];
}

export interface RecordingSession {
  id: string;
  job: string;
  actor: string | null;
  studio: string;
  character: string | null;
  scheduled_date: string | null;
  start_time: string | null;
  end_time: string | null;
  estimated_duration: number | null;
  status: 'scheduled' | 'in-progress' | 'completed' | 'cancelled';
  notes: string | null;
}

export interface SessionFeedback {
  id: string;
  session: string;
  actual_duration: number | null;
  retake_count: number;
  complexity_level: string | null;
  performance_score: number | null;
  sync_difficulty: string | null;
  notes: string | null;
}

export interface EstimationLog {
  id: string;
  job: string;
  character: string | null;
  estimated_minutes: number | null;
  actual_minutes: number | null;
  deviation: number | null;
  language: string | null;
  genre: string | null;
  version: number;
}

export interface CostSummaryRow {
  character_id: string;
  character_name: string;
  actor_name: string;
  dialogue_count: number;
  rate_per_line?: number;
  rate_per_hour?: number;
  estimated_cost: number;
}

export interface JobCostSummary {
  job_id: string;
  total_actual_cost: number | string;
  actor_cost: number;
  studio_cost: number;
  total_characters_cast: number;
  per_character: CostSummaryRow[];
  time_tracking: { total_estimated_minutes: number; total_actual_minutes: number };
}

export interface SeriesMasterCharacter {
  id: string;
  series: string;
  canonical_name: string;
  role_type: string | null;
  status: 0 | 1;
}

export interface LanguageMasterCharacter {
  id: string;
  series_dub_language: string;
  canonical_name: string;
  normalized_name: string;
  role_type: string | null;
  gender: string | null;
  age_range: string | null;
  preferred_actor: string | null;
  first_seen_episode: string | null;
  last_seen_episode: string | null;
  total_dialogue_count: number;
  total_word_count: number;
  status: 0 | 1;
}

// GET dubbing/language-master-character/duplicates/?series_dub_language=<id>
export interface DuplicateCandidate {
  character: LanguageMasterCharacter;
  candidate: LanguageMasterCharacter;
  score: number;
}

export interface SeriesMasterCharacterLink {
  id: string;
  series_master_character: string;
  language_master_character: string;
  language: string | null;
}

export interface Language {
  id: string;
  language: string;
  lang_code: string;
  lang_type: string | null;
}
