export const moduleAges = ['4-6', '6-8', '8-12', '12-16'] as const
export type ModuleAge = typeof moduleAges[number]
export const legacyModuleAges = ['4-7', '8-11', '12-17', '13-17', 'both'] as const
export const moduleAgeLabels: Record<ModuleAge, string> = { '4-6': '4–6', '6-8': '6–8', '8-12': '8–12', '12-16': '12–16' }
export function moduleAgeOptions(track?: string | null) {
  return Object.entries(moduleAgeLabels).filter(([age]) => !track || (track === 'LK' ? ['4-6', '6-8'] : ['8-12', '12-16']).includes(age))
}
export function normalizeModuleAge(name: string, age?: string | null): ModuleAge | undefined {
  if (moduleAges.some((value) => value === age)) return age as ModuleAge
  if (age === '8-11') return '8-12'
  if (age === '12-17' || age === '13-17') return '12-16'
  if (age === '4-7') {
    return /^(?:LK\s+6-\d|(?:Robot(?:s)?|Games\s*&\s*Apps|STEAM\s*&\s*Coding|Coding\s+with\s+Math|Computer\s+Programming|Active\s+AI)$)/i.test(name.trim()) ? '6-8' : '4-6'
  }
  return undefined
}
