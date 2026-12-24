// Study plan calendar: a "Study plan" database with a Date property. Each plan item becomes one row,
// and the calendar reads every database that has a date property, so the items appear on the week.
// Existing calendar events are not changed; only new rows are added.
import { B, appState, request, tx, op, newId, shortId, emit, now } from './api.js';
import { createBlockOps } from './editor.js';
import { notify } from './ui.js';
import { addDays, dayKey, weekStart } from './habits_stats.js';

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Finds the Study plan database saved in the space settings, or creates it once.
async function planDatabase() {
  const settings = appState.space.settings || {};
  if (settings.study_plan_db && settings.study_plan_schema) {
    try {
      const b = await request('/block/' + settings.study_plan_db);
      const block = b.block || b;
      if (block.alive !== false && !block.moved_to_trash && block.collection_id) {
        return { host: settings.study_plan_db, collection: block.collection_id, schema: settings.study_plan_schema };
      }
    } catch { /* deleted: recreate below */ }
  }
  const dateProp = shortId();
  const schemaDef = {
    title: { name: 'Study item', type: 'title' },
    [dateProp]: { name: 'Date', type: 'date' },
  };
  const r = createBlockOps(appState.spaceId, { type: 'collection_view_page', parentTable: 'space', rt: [['Study plan']], format: { page_icon: '📚' } });
  const collection = newId();
  const table = newId();
  const ops = [...r.ops,
    op.set('collection', collection, [], { name: 'Study plan', icon: '📚', schema: schemaDef, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', table, [], { type: 'table', name: 'All study items', query2: { sort: [{ property: dateProp, direction: 'ascending' }] }, format: {}, parent_id: r.id, parent_table: 'block' }),
    op.set('block', r.id, ['collection_id'], collection),
    op.set('block', r.id, ['view_ids'], [table]),
    op.set('space', appState.spaceId, ['settings', 'study_plan_db'], r.id),
    op.set('space', appState.spaceId, ['settings', 'study_plan_schema'], { date: dateProp }),
  ];
  B[r.id].collection_id = collection;
  B[r.id].view_ids = [table];
  await tx(ops);
  const schema = { date: dateProp };
  appState.space.settings = { ...settings, study_plan_db: r.id, study_plan_schema: schema };
  emit('tree', null);
  return { host: r.id, collection, schema };
}

// Adds each plan item as a row on its day in the current week. Returns how many rows were added.
export async function addPlanToCalendar(days) {
  const db = await planDatabase();
  const monday = weekStart(dayKey());
  const items = [];
  days.forEach((day, index) => {
    const date = addDays(monday, WEEK.indexOf(day.day) >= 0 ? WEEK.indexOf(day.day) : index);
    day.items.forEach(item => items.push({ date, item }));
  });
  if (!items.length) return 0;
  const ops = [];
  for (const { date, item } of items) {
    const rid = newId();
    const title = `${item.subject}${item.topic ? ' · ' + item.topic : ''} (${item.minutes} min)`;
    ops.push(op.set('block', rid, [], { type: 'page', properties: { title: [[title]] }, format: { page_icon: '📚' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.collection }));
    ops.push(op.set('block', rid, ['prop', db.schema.date], date));
    B[rid] = {
      id: rid, type: 'page', properties: { title: [[title]] }, format: { page_icon: '📚' }, content: [],
      parent_id: db.host, parent_table: 'block', collection_id: db.collection, alive: true, created_time: now(), last_edited_time: now(),
    };
  }
  await tx(ops);
  emit('tree', null);
  notify(`${items.length} study items added to the calendar`);
  return items.length;
}
