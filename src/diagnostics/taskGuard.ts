export interface DiagnosticTaskControllerRef {
  current: AbortController | undefined
}

/** A result may update UI only while its controller is still the active task. */
export function isCurrentDiagnosticTask(
  controller: AbortController,
  current: AbortController | undefined,
): boolean {
  return current === controller && !controller.signal.aborted
}

/** Abort a task and clear its identity without touching a newer task. */
export function invalidateDiagnosticTask(
  ref: DiagnosticTaskControllerRef,
  controller: AbortController,
): boolean {
  const isCurrent = ref.current === controller
  if (isCurrent) ref.current = undefined
  controller.abort()
  return isCurrent
}

/** End the active task before publishing its result, so a stale cancel click cannot cancel completed work. */
export function completeDiagnosticTask(
  ref: DiagnosticTaskControllerRef,
  controller: AbortController,
): boolean {
  if (!isCurrentDiagnosticTask(controller, ref.current)) return false
  ref.current = undefined
  return true
}
