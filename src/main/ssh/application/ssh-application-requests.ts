/** Renderer requests the SSH application serves; the desktop adapter registers each one. */
export const SSH_APPLICATION_REQUESTS = [
  'ssh:listTargets',
  'ssh:listRemovedTargetLabels',
  'ssh:addTarget',
  'ssh:updateTarget',
  'ssh:removeTarget',
  'ssh:acquireRemoveTargetLease',
  'ssh:releaseRemoveTargetLease',
  'ssh:importConfig',
  'ssh:listConfigHosts',
  'ssh:resolveConfigHost',
  'ssh:connect',
  'ssh:disconnect',
  'ssh:getState',
  'ssh:needsPassphrasePrompt',
  'ssh:testConnection',
  'ssh:addPortForward',
  'ssh:ensurePortForward',
  'ssh:updatePortForward',
  'ssh:removePortForward',
  'ssh:listPortForwards',
  'ssh:listUnrestoredPortForwards',
  'ssh:removeSavedPortForward',
  'ssh:listDetectedPorts'
] as const

export type SshApplicationRequest = (typeof SSH_APPLICATION_REQUESTS)[number]

// oxlint-disable-next-line typescript/no-explicit-any -- SAFETY: Renderer arguments arrive untyped; each operation declares and validates the shape it accepts.
export type SshOperation = (args: any, caller: SshRequestCaller) => unknown

/** The renderer that sent a request; `onGone` fires once it is destroyed, crashes or reloads. */
export type SshRequestCaller = {
  /** Returns a function that stops watching. */
  onGone: (listener: () => void) => () => void
}

export type RegisterSshRequest = (channel: SshApplicationRequest, operation: SshOperation) => void
