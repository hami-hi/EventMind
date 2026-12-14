import type { Schema } from './index'

// 生成类型只约束编译期。渲染前检查实际读取的字段，不把缺失计划替换为候选方案。
export function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function timestamp(value: unknown) {
  return text(value) && Number.isFinite(Date.parse(value))
}

export function validUser(user: Schema['SessionUser']) {
  return text(user?.userId) && text(user.displayName) &&
    ['VENUE_MANAGER', 'COMMANDER', 'STAFF', 'PARTICIPANT'].includes(user.role) &&
    Array.isArray(user.activityIds) && user.activityIds.every(text)
}

export function validActivity(row: Schema['ActivityWithPlan']) {
  const activity = row?.activity
  const plan = row?.publishedPlan
  return text(activity?.activityId) && text(activity.name) &&
    timestamp(activity.startAt) && timestamp(activity.endAt) &&
    text(plan?.planVersionId) && Number.isInteger(plan.version) && plan.version > 0 &&
    text(plan.venue?.venueId) && text(plan.venue.name) &&
    timestamp(plan.publishedAt) && text(plan.announcement)
}

export function validNotification(item: Schema['Notification']) {
  return text(item?.notificationId) && text(item.activityId) && text(item.planVersionId) &&
    text(item.message) && timestamp(item.createdAt)
}

export function validReceipt(item: Schema['CheckIn'], activityId: string, status: number) {
  return text(item?.checkInId) && item.activityId === activityId && timestamp(item.checkedInAt) &&
    item.status === 'CHECKED_IN' && (status === 201 || status === 200) &&
    item.alreadyCheckedIn === (status === 200)
}
