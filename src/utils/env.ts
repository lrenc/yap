/**
 * 获取当前 Node.js 进程运行的平台
 */
export function getPlatform() {
  return process.platform;
}

/**
 * 判断指定平台是否为 Windows
 */
export function isWindows(platform = getPlatform()) {
  return platform === 'win32';
}

/**
 * 判断指定平台是否为 macOS
 */
export function isMacOS(platform = getPlatform()) {
  return platform === 'darwin';
}

/**
 * 判断当前终端是否为 Apple Terminal
 */
export function isAppleTerminal(
  env: NodeJS.ProcessEnv = process.env,
) {
  return env.TERM_PROGRAM === 'Apple_Terminal';
}

/**
 * 判断当前终端是否为不支持完整终端能力的 dumb terminal
 */
export function isDumbTerminal(
  env: NodeJS.ProcessEnv = process.env,
) {
  return env.TERM === 'dumb';
}

/**
 * 获取终端提供的颜色配置提示，用于推断明暗主题
 */
export function getColorFgBg(
  env: NodeJS.ProcessEnv = process.env,
) {
  return env.COLORFGBG;
}

/**
 * 判断当前是否应启用彩色输出
 */
export function isColorEnabled(
  env: NodeJS.ProcessEnv = process.env,
) {
  return !env.NO_COLOR && env.FORCE_COLOR !== '0';
}

/**
 * 判断当前是否运行在 SSH 会话中
 */
export function isSshSession(
  env: NodeJS.ProcessEnv = process.env,
) {
  return env.SSH_TTY !== undefined;
}

/**
 * 判断当前是否运行在 Termux 环境中
 */
export function isTermux(
  env: NodeJS.ProcessEnv = process.env,
) {
  return Boolean(env.TERMUX_VERSION);
}

/**
 * 判断当前是否提供 Wayland 显示环境
 */
export function hasWaylandDisplay(
  env: NodeJS.ProcessEnv = process.env,
) {
  return Boolean(env.WAYLAND_DISPLAY);
}

/**
 * 判断当前是否提供 X11 显示环境
 */
export function hasX11Display(
  env: NodeJS.ProcessEnv = process.env,
) {
  return Boolean(env.DISPLAY);
}
