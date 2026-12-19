import { useState } from 'react';
import type { Schema } from './api';
import { FormDialog, formText, Panel } from './field-common';
import { Empty, formatDate, localIncidentTime } from './ui';

interface Draft {
  id: string;
  name: string;
  start: string;
  end: string;
  expectedAttendees: number;
  venue: string;
  alternatives: string[];
  staff: string;
  participants: string[];
  published: boolean;
}

const storageKey = 'eventmind.console.activity-drafts.mock.v1';
const venues = [
  { id: 'venue-main', name: '主会场', capacity: 1000 },
  { id: 'venue-a', name: '备用场地 A', capacity: 900 },
  { id: 'venue-b', name: '备用场地 B', capacity: 1000 },
  { id: 'venue-c', name: '备用场地 C', capacity: 1200 },
];
const participantIds = ['demo-participant', 'demo-participant-02'];
const localTime = (date: string) => new Date(Date.parse(date) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);

function loadDrafts(): Draft[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function conflicts(draft: Draft, saved: Draft[], occupied: Schema['ActivityWithPlan']) {
  const venue = venues.find(({ id }) => id === draft.venue);
  if (!venue || draft.expectedAttendees > venue.capacity) {
    throw new Error(venue ? `${venue.name}容量为 ${venue.capacity} 人，低于预计人数。` : '请选择主场。');
  }
  const from = Date.parse(draft.start);
  const to = Date.parse(draft.end);
  const other = [...saved, {
    id: occupied.activity.activityId, name: occupied.activity.name, venue: occupied.publishedPlan.venue.venueId,
    start: occupied.activity.startAt, end: occupied.activity.endAt,
  }].find((entry) => entry.id !== draft.id && entry.venue === draft.venue &&
    Date.parse(entry.start) < to && from < Date.parse(entry.end));
  if (other) {
    const overlapStart = new Date(Math.max(from, Date.parse(other.start))).toISOString();
    const overlapEnd = new Date(Math.min(to, Date.parse(other.end))).toISOString();
    throw new Error(`${venue.name}与「${other.name}」的占用时段重叠（${formatDate(overlapStart)} 至 ${formatDate(overlapEnd)}）。`);
  }
}

export function ActivityDrafts({ occupied }: { occupied: Schema['ActivityWithPlan'] }) {
  const [drafts, setDrafts] = useState(loadDrafts);
  const [edit, setEdit] = useState<Draft | 'new'>();
  const [publish, setPublish] = useState<Draft>();
  const [notice, setNotice] = useState('');
  const current = edit === 'new' ? undefined : edit;

  function store(saved: Draft[], draft: Draft) {
    const next = saved.some(({ id }) => id === draft.id)
      ? saved.map((item) => item.id === draft.id ? draft : item) : [...saved, draft];
    localStorage.setItem(storageKey, JSON.stringify(next));
    setDrafts(next);
  }

  async function save(form: FormData) {
    const saved = loadDrafts();
    const id = current?.id ?? crypto.randomUUID();
    if (saved.some((item) => item.id === id && item.published)) throw new Error('此活动已完成模拟发布。');
    const draft: Draft = {
      id, name: formText(form, 'name'), start: localIncidentTime(formText(form, 'start')),
      end: localIncidentTime(formText(form, 'end')), expectedAttendees: Number(formText(form, 'attendees')),
      venue: formText(form, 'venue'), alternatives: form.getAll('alternatives').map(String),
      staff: formText(form, 'staff'), participants: form.getAll('participants').map(String), published: false,
    };
    if (!draft.name || !draft.staff || !draft.participants.length) throw new Error('请填写活动名称、引导员和演示名单。');
    if (draft.start >= draft.end) throw new Error('活动结束时间必须晚于开始时间。');
    if (!Number.isInteger(draft.expectedAttendees) || draft.expectedAttendees < 1) throw new Error('预计人数须为正整数。');
    if (draft.alternatives.includes(draft.venue)) throw new Error('主场不能同时列为备选场地。');
    conflicts(draft, saved, occupied);
    store(saved, draft);
    setNotice('草稿已保存到本机。');
  }

  async function publishDraft() {
    const saved = loadDrafts();
    const draft = saved.find(({ id }) => id === publish?.id);
    if (!draft) throw new Error('找不到这份草稿。请刷新列表。');
    conflicts(draft, saved, occupied);
    store(saved, { ...draft, published: true });
    setNotice(`「${draft.name}」已在本机模拟发布 V1。`);
  }

  return <Panel title="活动策划演练" intro="本地模拟 · 仅填写演示数据 · 草稿和发布结果保存在此浏览器"
    action={<button className="primary" type="button" onClick={() => setEdit('new')}>新建模拟活动</button>}>
    {notice && <p className="result" role="status">{notice}</p>}
    {!drafts.length && <Empty>暂无本地活动草稿。</Empty>}
    {drafts.map((draft) => <article className="candidate" key={draft.id}>
      <div className="candidate-heading"><h3>{draft.name}</h3><span className={`pill ${draft.published ? 'pill-active' : 'pill-muted'}`}>
        {draft.published ? '模拟已发布 V1' : '草稿'}
      </span></div>
      <p>{formatDate(draft.start)} 至 {formatDate(draft.end)} · {venues.find(({ id }) => id === draft.venue)?.name} · {draft.expectedAttendees} 人</p>
      <p className="meta">引导员 {draft.staff} · 演示名单 {draft.participants.join('、')}</p>
      {!draft.published && <div className="actions field-actions">
        <button type="button" onClick={() => setEdit(draft)}>编辑</button>
        <button type="button" className="primary" onClick={() => setPublish(draft)}>模拟发布 V1</button>
      </div>}
    </article>)}
    {edit && <FormDialog title={current ? '编辑模拟活动' : '创建模拟活动'} close={() => setEdit(undefined)} submitLabel="检查冲突并保存" save={save}>
      <label>活动名称<input name="name" required maxLength={100} defaultValue={current?.name} /></label>
      <label>开始时间（北京时间）<input type="datetime-local" name="start" required defaultValue={current ? localTime(current.start) : undefined} /></label>
      <label>结束时间（北京时间）<input type="datetime-local" name="end" required defaultValue={current ? localTime(current.end) : undefined} /></label>
      <label>预计人数<input type="number" name="attendees" min="1" step="1" required defaultValue={current?.expectedAttendees} /></label>
      <label>主场<select name="venue" required defaultValue={current?.venue ?? ''}><option value="">请选择</option>
        {venues.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <fieldset className="field-options"><legend>备选场地</legend>
        {venues.map(({ id, name }) => <label key={id} className="field-checkbox">
          <input type="checkbox" name="alternatives" value={id} defaultChecked={current?.alternatives.includes(id)} />{name}
        </label>)}
      </fieldset>
      <label>引导员<select name="staff" required defaultValue={current?.staff ?? ''}><option value="">请选择</option>
        <option value="demo-staff">演示工作人员</option><option value="staff-03">演示替补人员</option>
      </select></label>
      <fieldset className="field-options"><legend>参与者演示名单</legend>
        {participantIds.map((id) => <label key={id} className="field-checkbox">
          <input type="checkbox" name="participants" value={id} defaultChecked={current?.participants.includes(id)} />{id}
        </label>)}
      </fieldset>
    </FormDialog>}
    {publish && <FormDialog title="确认模拟发布 V1" close={() => setPublish(undefined)} submitLabel="检查并模拟发布" save={publishDraft}>
      <p>再次检查「{publish.name}」的场地占用，然后保存本机发布记录。</p>
    </FormDialog>}
  </Panel>;
}
