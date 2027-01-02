export const healthValues = ['poor', 'fair', 'good', 'very_good'] as const;
export type Health = typeof healthValues[number];
export function healthLabel(health: Health | null) {
  return health?.replaceAll('_', ' ') ?? 'Not set';
}
export type PhotoUpdate = {
  id: string; plant_id: string; plant_name: string;
  original_key: string; thumb_key: string; note: string; health: Health | null;
  taken_on: string; created_at: string; created_by: string; is_cover: boolean;
};
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function photoDay(date: string) {
  return day.format(new Date(date + 'T00:00:00Z'));
}
// Two photos of one plant from one day carry their place among that day's photos, as in the Android app.
export function photoName(photo: PhotoUpdate, photos: PhotoUpdate[]) {
  const same = photos.filter(other => other.plant_id === photo.plant_id && other.taken_on === photo.taken_on);
  return same.length > 1 ? `${photo.plant_name}'s photo ${same.indexOf(photo) + 1} of ${same.length} from ${photoDay(photo.taken_on)}`
    : `the ${photoDay(photo.taken_on)} photo of ${photo.plant_name}`;
}
