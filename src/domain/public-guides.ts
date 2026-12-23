export const HOW_IT_WORKS_PATH = "/how-it-works";
export const LEGACY_ATHLETE_GUIDE_PATH = `${HOW_IT_WORKS_PATH}/athletes`;

export const GUIDE_PATHS = {
  gyms: `${HOW_IT_WORKS_PATH}/gyms`,
  coaches: `${HOW_IT_WORKS_PATH}/coaches`,
} as const;

export type HostGuideAudience = keyof typeof GUIDE_PATHS;
