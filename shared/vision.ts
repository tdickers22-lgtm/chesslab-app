export type VisionDrill = 'coordinates' | 'colors' | 'knightPath' | 'blindfold' | 'ghost';
export const SQUARE_DRILLS: readonly VisionDrill[] = ['coordinates', 'colors', 'knightPath', 'blindfold', 'ghost'];
const COUNT: Record<VisionDrill, number> = { coordinates: 10, colors: 10, knightPath: 10, blindfold: 10, ghost: 12 };
const LOW = 800, HIGH = 2600;
const made = Object.fromEntries(SQUARE_DRILLS.map((d) => [d, Array.from({ length: COUNT[d] }, (_, i) => Math.round(LOW + ((HIGH - LOW) * i) / (COUNT[d] - 1)))])) as Record<VisionDrill, number[]>;

export const visionLevels = (d: VisionDrill): readonly number[] => made[d];

export const coordinatesTarget = (level: number, side: 'white' | 'black'): number => Math.max(4, 6 + 3 * level - (side === 'black' ? 4 : 0));
