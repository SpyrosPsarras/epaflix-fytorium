import type { Health } from './photos';
import type { TaskList } from './tasks';

export const plantChoices = {
  pot_type: ['plastic', 'terracotta', 'ceramic', 'glass', 'metal', 'wood', 'fabric', 'in_ground', 'other'],
  soil_type: ['all_purpose', 'cactus', 'orchid', 'aroid', 'other'],
  plant_size: ['small', 'medium', 'large', 'very_large'],
  growth_stage: ['seedling', 'young', 'mature'],
  fertilizer_type: ['liquid', 'sticks', 'slow_release'],
} as const;
export const plantLabels = {
  pot_type: 'Pot type', soil_type: 'Soil type', plant_size: 'Plant size', growth_stage: 'Growth stage',
  fertilizer_type: 'Fertilizer type', pot_size_cm: 'Pot size in cm', window_distance_cm: 'Window distance in cm',
  drainage: 'Drainage', grow_light: 'Grow light', near_ac: 'Near AC', near_heater: 'Near heater',
} as const;
export const plantBooleans = ['drainage', 'grow_light', 'near_ac', 'near_heater'] as const;
export const plantNumbers = ['pot_size_cm', 'window_distance_cm'] as const;
export type PlantInput = { [K in keyof typeof plantChoices]: typeof plantChoices[K][number] | null } & {
  health?: Health | null;
  site_id: string; nickname: string | null; cultivar: string | null; birthday: string | null;
  pot_size_cm: number | null; window_distance_cm: number | null;
  drainage: boolean | null; grow_light: boolean; near_ac: boolean; near_heater: boolean;
};
export type Plant = Omit<PlantInput, 'site_id'> & {
  site_id: string | null; status: 'active' | 'graveyard'; graveyard_on: string | null;
  id: string; gbif_key: number; scientific_name: string; canonical_name: string; rank: string;
  display_name: string; common_name: string | null; site_name: string | null; health: Health | null; cover_photo_id: string | null;
};
export type PlantSpeciesChange = {
  id: string; previous_gbif_key: number; previous_name: string; previous_display_name: string; next_gbif_key: number; next_name: string;
  next_display_name: string; changed_at: string; changed_on: string; by_name: string;
};
export type Candidate = {
  gbif_key: number; scientific_name: string; canonical_name: string; rank: string;
  match_type: string | null; confidence: number | null; requires_confirmation: boolean;
  common_name?: string | null; common_names?: string[]; identification_name?: string; identification_canonical_name?: string;
  matched_name?: string; matched_language?: import('./names').NameLanguage;
} & ({ source: 'identification'; score: number } | { source?: undefined; score?: undefined });
export type SpeciesSearch = { search_id: string; candidates: Candidate[] };

// By site id, so two sites with one name stay apart. Plants keep the server's order.
export function plantsBySite(plants: Plant[]) {
  const groups = new Map<string | null, { siteId: string | null; siteName: string | null; plants: Plant[] }>();
  for (const plant of plants) {
    const group = groups.get(plant.site_id);
    if (group) group.plants.push(plant);
    else groups.set(plant.site_id, { siteId: plant.site_id, siteName: plant.site_name, plants: [plant] });
  }
  return [...groups.values()].sort((a, b) => Number(a.siteId === null) - Number(b.siteId === null) || (a.siteName ?? '').localeCompare(b.siteName ?? '', 'en'));
}
export function lateDaysByPlant(tasks: TaskList) {
  const late: Record<string, number> = {};
  for (const task of tasks.sections.flatMap(section => section.tasks)) {
    if (task.status === 'due' && task.lateDays > 0 && !task.completed_event) late[task.plant_id] = Math.max(late[task.plant_id] ?? 0, task.lateDays);
  }
  return late;
}
export function lateLabel(days: number) {
  return days < 60 ? `${days}d late` : `${Math.floor(days / 30)}mo late`;
}
