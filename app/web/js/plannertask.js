// Planner tasks: a "Planner tasks" database with a Due date and a Status. Its rows show up in the
// weekly planner because the calendar reads every database that has a date property.
import { B, appState, request, tx, op, newId, shortId, emit, now } from './api.js';
import { createBlockOps } from './editor.js';
import { notify } from './ui.js';

const STATUSES = [['To Do', 'gray'], ['In Progress', 'blue'], ['Done', 'green']];

// Finds the Planner tasks database saved in the space settings, or creates it once.
async function taskDatabase() {
  const settings = appState.space.settings || {};
  if (settings.planner_tasks_db && settings.planner_tasks_schema) {
    try {
      const b = await request('/block/' + settings.planner_tasks_db);
      const block = b.block || b;
      if (block.alive !== false && !block.moved_to_trash && block.collection_id) {
        return { host: settings.planner_tasks_db, collection: block.collection_id, schema: settings.planner_tasks_schema };
      }
    } catch { /* deleted: recreate below */ }
  }
  const dueProp = shortId();
  const statusProp = shortId();
  const options = STATUSES.map(([value, color]) => ({ id: shortId(), value, color }));
  const schemaDef = {
    title: { name: 'Task', type: 'title' },
    [dueProp]: { name: 'Due', type: 'date' },
    [statusProp]: { name: 'Status', type: 'select', options },
  };
  const r = createBlockOps(appState.spaceId, { type: 'collection_view_page', parentTable: 'space', rt: [['Planner tasks']], format: { page_icon: '✅' } });
  const collection = newId();
  const table = newId();
  const ops = [...r.ops,
    op.set('collection', collection, [], { name: 'Planner tasks', icon: '✅', schema: schemaDef, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', table, [], { type: 'table', name: 'All tasks', query2: { sort: [{ property: dueProp, direction: 'ascending' }] }, format: {}, parent_id: r.id, parent_table: 'block' }),
    op.set('block', r.id, ['collection_id'], collection),
    op.set('block', r.id, ['view_ids'], [table]),
    op.set('space', appState.spaceId, ['settings', 'planner_tasks_db'], r.id),
    op.set('space', appState.spaceId, ['settings', 'planner_tasks_schema'], { due: dueProp, status: statusProp, todo: options[0].id }),
  ];
  B[r.id].collection_id = collection;
  B[r.id].view_ids = [table];
  await tx(ops);
  appState.space.settings = { ...settings, planner_tasks_db: r.id, planner_tasks_schema: { due: dueProp, status: statusProp, todo: options[0].id } };
  emit('tree', null);
  return { host: r.id, collection, schema: appState.space.settings.planner_tasks_schema };
}

// Creates a task due on the given day ("YYYY-MM-DD") and opens it so the title can be typed.
export async function createPlannerTask(dateKey) {
  const db = await taskDatabase();
  const rid = newId();
  const title = 'New task';
  const ops = [
    op.set('block', rid, [], { type: 'page', properties: { title: [[title]] }, format: { page_icon: '✅' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.collection }),
    op.set('block', rid, ['prop', db.schema.due], dateKey),
    op.set('block', rid, ['prop', db.schema.status], db.schema.todo),
  ];
  B[rid] = {
    id: rid, type: 'page', properties: { title: [[title]] }, format: { page_icon: '✅' }, content: [],
    parent_id: db.host, parent_table: 'block', collection_id: db.collection, alive: true, created_time: now(), last_edited_time: now(),
  };
  await tx(ops);
  notify('Task added');
  emit('go', rid);
  return rid;
}
