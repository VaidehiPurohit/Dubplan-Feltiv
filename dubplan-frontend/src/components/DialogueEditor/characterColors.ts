import type { Character } from '../../types/dubbing';

// Fixed palette of ~10 visually-distinct hex colors, assigned deterministically
// per character so the same character always renders with the same color
// across renders/sessions, without needing to persist a color anywhere.
export const CHARACTER_COLOR_PALETTE = [
  '#f5222d', // red
  '#fa8c16', // orange
  '#fadb14', // yellow
  '#52c41a', // green
  '#13c2c2', // cyan
  '#1677ff', // blue
  '#2f54eb', // geekblue
  '#722ed1', // purple
  '#eb2f96', // magenta
  '#8c8c8c', // gray
];

// Prefer the character's position in the (already fetched) character list —
// stable for as long as that list's ordering doesn't change. Falls back to a
// cheap string hash of the id so a character missing from `characterList`
// (e.g. stale cache during a refetch) still gets a consistent color instead
// of always falling back to palette[0].
export function getCharacterColor(characterId: string, characterList: Character[]): string {
  const index = characterList.findIndex((character) => character.id === characterId);
  if (index >= 0) {
    return CHARACTER_COLOR_PALETTE[index % CHARACTER_COLOR_PALETTE.length];
  }

  let hash = 0;
  for (let i = 0; i < characterId.length; i += 1) {
    hash = (hash * 31 + characterId.charCodeAt(i)) % CHARACTER_COLOR_PALETTE.length;
  }
  return CHARACTER_COLOR_PALETTE[Math.abs(hash) % CHARACTER_COLOR_PALETTE.length];
}
