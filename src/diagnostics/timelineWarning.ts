import type { TimelineWarning } from './timeline'

export function timelineWarningKey(warning: TimelineWarning): string {
  return `${warning.code}:${[...warning.sourceIds].sort().join('|')}:${warning.message}`
}
