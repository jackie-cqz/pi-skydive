import {execFileSync} from 'node:child_process'
import {requireThat as check} from '../../../core/policy.mjs'

// The absence of a lock flag is normal on an unlocked console. Require
// affirmative console presence too. Don't retain any session information.
export function assertConsole(status=execFileSync('/usr/sbin/ioreg',['-n','Root','-d1'],{encoding:'utf8',timeout:1500})) {
  check(/"kCGSSessionOnConsoleKey"\s*=\s*Yes/.test(status)&&
    !/"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(status),'console_unavailable')
}
