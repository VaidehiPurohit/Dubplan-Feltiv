// Matches the real dubbing.Series model's DRF serializer output
// (dubplan-backend/dubbing/models.py + serializers.py) — id is a Hashid
// string, source_language is a nested FK id (not a language name string),
// status is django-extensions ActivatorModel's int choice (1=active,
// 0=inactive), not a free-text string.
export interface Series {
  id: string;
  name: string;
  description?: string | null;
  poster?: string | null;
  type: 'series' | 'movie' | 'collection';
  source_language: string | null;
  source_language_name?: string | null;
  source_language_code?: string | null;
  genre?: string | null;
  base_currency?: string | null;
  project?: string | null;
  status: 0 | 1;
  created: string;
  modified: string;
  episode_count?: number;
  project_count?: number;
  dub_languages?: Array<{
    id: string;
    language: string;
    language_name: string;
    lang_code: string;
  }> | null;
}

export interface Season {
  id: string;
  series: string;
  season_number: number;
  title: string | null;
  status: 0 | 1;
}

export interface Episode {
  id: string;
  series: string;
  season: string | null;
  episode_number: number;
  title: string | null;
  status: 0 | 1;
  created?: string;
  modified?: string;
}

export interface SeriesDubLanguage {
  id: string;
  series: string;
  language: string; // This is a Hashid pointing to Language model
  status: 0 | 1;
}
