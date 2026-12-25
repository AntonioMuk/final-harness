/** Select Node 22-capable execa on newer runtimes, or the Node 16 compatibility runner on Electron 22. */

import { execaCompat } from '@deepseek-ai/dsh-runtime-compat'
import type { execa as ExecaFunction } from 'execa'

const NODE_MAJOR = Number(process.versions.node.split('.')[0])

/** Process runner with the execa call signature used by repository Git commands. */
export const execa: typeof ExecaFunction = NODE_MAJOR >= 18
  ? (await import('execa')).execa
  // The compatibility runner implements the execa options and results used by repository Git commands.
  : (execaCompat as never)
