export function isWindows() {
  return process.platform === 'win32';
}

export function isMacOS() {
  return process.platform === 'darwin';
}

export function isAppleTerminal() {
  return process.env.TERM_PROGRAM === 'Apple_Terminal';
}

export function isDumbTerminal() {
  return process.env.TERM === 'dumb';
}
