/** Program colors for /dashboard only. Car / Class 5 is blue. Truck / Class 1 is red. */
export const DASH_CAR = '#3B82F6'
export const DASH_CAR_SOFT = '#EFF6FF'
export const DASH_TRUCK = '#EF4444'
export const DASH_TRUCK_SOFT = '#FEF2F2'
export const DASH_UNKNOWN = '#737373'
export const DASH_UNKNOWN_SOFT = '#F5F5F5'

export function programColor(program: string): string {
  if (program === 'class1') return DASH_TRUCK
  if (program === 'class5') return DASH_CAR
  return DASH_UNKNOWN
}

export function programSoft(program: string): string {
  if (program === 'class1') return DASH_TRUCK_SOFT
  if (program === 'class5') return DASH_CAR_SOFT
  return DASH_UNKNOWN_SOFT
}
