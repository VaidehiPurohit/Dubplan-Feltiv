import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { AutoComplete, Input, Tag } from 'antd';
import { PlaySquareOutlined, ProjectOutlined, SearchOutlined } from '@ant-design/icons';
import { useRouter } from 'next/router';
import { itemHref, useSearchIndex } from './useSearchIndex';
import type { SearchIndexItem } from './useSearchIndex';

const MAX_RESULTS = 8;

// Encodes `type` + `id` into the AutoComplete option's `value` (rather than
// keeping a separate id-only value and looking the item back up in `items`)
// so selection doesn't depend on ids staying unique *across* series and
// projects. Hashid strings (see `types/dubbing.ts`'s header comment) are
// alphanumeric, so `:` is safe as a delimiter.
function encodeValue(item: SearchIndexItem): string {
  return `${item.type}:${item.id}`;
}

function decodeValue(value: string): { type: SearchIndexItem['type']; id: string } {
  const separatorIndex = value.indexOf(':');
  return {
    type: value.slice(0, separatorIndex) as SearchIndexItem['type'],
    id: value.slice(separatorIndex + 1),
  };
}

// Global search box for the AppShell sidebar. Fetches Series + Projects
// once via `useSearchIndex` (react-query cached) and filters client-side on
// every keystroke — no per-keystroke refetching, and no backend search
// endpoint exists to call anyway (see task context).
const GlobalSearch = () => {
  const router = useRouter();
  const { items } = useSearchIndex();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const options = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    return items
      .filter((item) => item.name.toLowerCase().includes(trimmed))
      .slice(0, MAX_RESULTS)
      .map((item) => ({
        value: encodeValue(item),
        label: (
          <span className="flex items-center gap-2 justify-between">
            <span className="flex items-center gap-2 truncate">
              {item.type === 'series' ? <PlaySquareOutlined /> : <ProjectOutlined />}
              <span className="truncate">{item.name}</span>
            </span>
            <Tag className="!m-0" color={item.type === 'series' ? 'purple' : 'blue'}>
              {item.type === 'series' ? 'Series' : 'Project'}
            </Tag>
          </span>
        ),
      }));
  }, [items, query]);

  const handleChange = (value: string) => {
    setQuery(value);
    setOpen(true);
  };

  const handleSelect = (value: string) => {
    const { type, id } = decodeValue(value);
    setQuery('');
    setOpen(false);
    router.push(itemHref(type, id));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setQuery('');
      setOpen(false);
    }
  };

  return (
    <AutoComplete
      value={query}
      options={options}
      open={open && options.length > 0}
      onDropdownVisibleChange={setOpen}
      onChange={handleChange}
      onSelect={handleSelect}
      style={{ width: '100%' }}
      dropdownMatchSelectWidth={true}
    >
      <Input
        placeholder="Search titles or projects..."
        allowClear
        prefix={<SearchOutlined style={{ color: 'rgba(255,255,255,0.4)' }} />}
        onKeyDown={handleKeyDown}
        className="sidebar-search-input"
      />
    </AutoComplete>
  );
};

export default GlobalSearch;
