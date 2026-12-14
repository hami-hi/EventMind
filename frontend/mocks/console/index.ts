import type { RequestHandler } from 'msw'

// FE-1 在此注册指挥台处理器。共享入口会在兜底处理器前挂载本数组。
export const consoleHandlers: RequestHandler[] = []
