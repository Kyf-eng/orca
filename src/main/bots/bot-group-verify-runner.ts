import { runProcess } from '@orca/process-host'

const VERIFY_COMMAND_TIMEOUT_MS = 120_000
const VERIFY_COMMAND_MAX_OUTPUT_BYTES = 128 * 1024
const VERIFY_SUMMARY_MAX_CHARS = 600

export function tokenizeVerifyCommand(command: string): { program: string; args: string[] } {
  const trimmed = command.trim()
  if (!trimmed) {
    throw new Error('Verify command cannot be empty.')
  }
  const tokens: string[] = []
  let current = ''
  let inToken = false
  let quote: "'" | '"' | null = null

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!
    if (quote) {
      if (ch === quote) {
        quote = null
        continue
      }
      if (ch === '\\' && quote === '"' && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]!
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next
          i++
          continue
        }
      }
      current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      inToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current)
        current = ''
        inToken = false
      }
      continue
    }
    current += ch
    inToken = true
  }

  if (quote) {
    throw new Error(`Unterminated ${quote} quote in verify command: ${trimmed}`)
  }
  if (inToken) {
    tokens.push(current)
  }
  const [program, ...args] = tokens
  if (!program) {
    throw new Error('Verify command cannot be empty.')
  }
  return { program, args }
}

function summarizeVerifyOutput(stdout: string, stderr: string, timedOut: boolean): string {
  const combined = [stderr.trim(), stdout.trim()].filter(Boolean).join('\n').trim()
  if (timedOut) {
    const prefix = 'Verify command timed out.'
    return combined
      ? `${prefix} ${combined.slice(-VERIFY_SUMMARY_MAX_CHARS)}`.slice(0, VERIFY_SUMMARY_MAX_CHARS)
      : prefix
  }
  if (!combined) {
    return ''
  }
  if (combined.length <= VERIFY_SUMMARY_MAX_CHARS) {
    return combined
  }
  return `…${combined.slice(-(VERIFY_SUMMARY_MAX_CHARS - 1)).trimStart()}`
}

export async function runBotGroupVerifyCommand(
  cwd: string,
  verifyCommand: string,
  timeoutMs = VERIFY_COMMAND_TIMEOUT_MS
): Promise<{
  ok: boolean
  exitCode: number | null
  outputSummary: string
}> {
  let parsed: { program: string; args: string[] }
  try {
    parsed = tokenizeVerifyCommand(verifyCommand)
  } catch (error) {
    return {
      ok: false,
      exitCode: -1,
      outputSummary: error instanceof Error ? error.message : String(error)
    }
  }

  try {
    const result = await runProcess({
      program: parsed.program,
      args: parsed.args,
      cwd,
      env: { ...process.env, CI: '1' },
      timeoutMs,
      maxOutputBytes: VERIFY_COMMAND_MAX_OUTPUT_BYTES
    })
    return {
      ok: result.code === 0 && !result.timedOut,
      exitCode: result.timedOut ? null : result.code,
      outputSummary: summarizeVerifyOutput(result.stdout, result.stderr, result.timedOut)
    }
  } catch (error) {
    return {
      ok: false,
      exitCode: -1,
      outputSummary: error instanceof Error ? error.message : String(error)
    }
  }
}
