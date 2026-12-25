import type { GraphDisplay, GraphFilters, GraphGroup } from './types';

export interface GraphSettings { filters: GraphFilters; groups: GraphGroup[]; display: GraphDisplay }
export const defaultSettings: GraphSettings = {
  filters: { query: '', showTags: true, showAttachments: true, existingOnly: false, showOrphans: true },
  groups: [],
  display: { nodeSize: 1, linkWidth: 1, labelZoom: 1, centerForce: 1, repelForce: 1, linkForce: 1, linkDistance: 1, elasticity: 1, curvature: 1, damping: 1, brightness: 1 },
};
const KEY = 'openotes.graph.settings.v1';
const freshDefaults = (): GraphSettings => ({
  filters: { ...defaultSettings.filters }, groups: [], display: { ...defaultSettings.display },
});
export function loadSettings(): GraphSettings {
  if (typeof localStorage === 'undefined') return freshDefaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return freshDefaults();
    const defaults = freshDefaults();
    return {
      filters: { ...defaults.filters, ...raw.filters },
      groups: Array.isArray(raw.groups) ? raw.groups.filter((group: GraphGroup) => typeof group?.query === 'string' && /^#[0-9a-f]{6}$/i.test(group.color)) : [],
      display: { ...defaults.display, ...raw.display },
    };
  } catch { return freshDefaults(); }
}
export function saveSettings(settings: GraphSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage unavailable */ }
}
export function resetSettings(): GraphSettings {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  return freshDefaults();
}
