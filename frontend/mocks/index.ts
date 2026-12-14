import { http } from 'msw'
import { portalHandlers, missing } from './portal'
import { consoleHandlers } from './console'

// 未实现的 API 也不能把模拟令牌或表单转发给真实后端。
export const handlers = [...portalHandlers, ...consoleHandlers, http.all('*/api/v1/*', missing)]
