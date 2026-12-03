import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'

const PERSONAL_DESKTOP_MAC_KEYCHAIN_NAME = 'Orca Personal'

export function isPersonalDesktopBuild(app: Pick<App, 'getAppPath'>, env = process.env): boolean {
  if (env.ORCA_PERSONAL_DESKTOP === '1') {
    return true
  }
  try {
    const raw = readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'orcaPersonalDesktop' in parsed &&
      parsed.orcaPersonalDesktop === true
    )
  } catch {
    return false
  }
}

/** Isolates ad-hoc personal builds from official macOS Keychain ACLs while keeping canonical userData. */
export function configurePersonalDesktopKeychain(
  app: Pick<App, 'getAppPath' | 'setName' | 'setPath' | 'commandLine'>,
  canonicalUserDataPath: string,
  platform: NodeJS.Platform = process.platform
): void {
  if (!isPersonalDesktopBuild(app)) {
    return
  }
  app.setPath('userData', canonicalUserDataPath)
  if (platform !== 'darwin') {
    return
  }
  if (!app.commandLine.hasSwitch('password-store')) {
    app.commandLine.appendSwitch('password-store', 'basic')
  }
  if (!app.commandLine.hasSwitch('use-mock-keychain')) {
    app.commandLine.appendSwitch('use-mock-keychain')
  }
  app.setName(PERSONAL_DESKTOP_MAC_KEYCHAIN_NAME)
}
