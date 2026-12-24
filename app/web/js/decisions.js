// Decisions database. Each decision is a row that links back to the meeting note it came from
// through a relation property. The database is created the first time a decision is added and
// its ids are kept in the space settings, so later calls reuse it.
import { B, appState, request, tx, op, newId, shortId, now } from './api.js';
import { createBlockOps } from './editor.js';
import { notify } from './ui.js';

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function decisionsDatabase(meetingCollectionId) {
  const settingsData = appState.space.settings || {};
  if (settingsData.decisions_db && settingsData.decisions_schema) {
    try {
      const b = await request('/block/' + settingsData.decisions_db);
      const block = b.block || b;
      if (block.alive !== false && !block.moved_to_trash && block.collection_id) {
        return { host: settingsData.decisions_db, collectionId: block.collection_id, keys: settingsData.decisions_schema };
      }
    } catch { /* deleted: recreate */ }
  }

  const dateProp = shortId(), ownerProp = shortId(), meetingProp = shortId();
  const schemaDef = { title: { name: 'Decision', type: 'title' } };
  schemaDef[dateProp] = { name: 'Date', type: 'date' };
  schemaDef[ownerProp] = { name: 'Decided by', type: 'text' };
  schemaDef[meetingProp] = { name: 'Meeting', type: 'relation', collection_id: meetingCollectionId };

  const r = createBlockOps(appState.spaceId, { type: 'collection_view_page', parentTable: 'space', rt: [['Decisions']], format: { page_icon: '✅' } });
  const newCollectionKey = newId(), table = newId();
  const keys = { date: dateProp, owner: ownerProp, meeting: meetingProp };
  const ops = [...r.ops,
    op.set('collection', newCollectionKey, [], { name: 'Decisions', icon: '✅', schema: schemaDef, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', table, [], { type: 'table', name: 'All decisions', query2: { sort: [{ property: dateProp, direction: 'descending' }] }, format: {}, parent_id: r.id, parent_table: 'block' }),
    op.set('block', r.id, ['collection_id'], newCollectionKey),
    op.set('block', r.id, ['view_ids'], [table]),
    op.set('space', appState.spaceId, ['settings', 'decisions_db'], r.id),
    op.set('space', appState.spaceId, ['settings', 'decisions_schema'], keys),
  ];
  B[r.id].collection_id = newCollectionKey;
  B[r.id].view_ids = [table];
  await tx(ops);
  return { host: r.id, collectionId: newCollectionKey, keys };
}

// Creates a decision row linked to the given meeting note. Returns the new row id.
export async function addDecision(meetingPageId, meetingCollectionId) {
  const db = await decisionsDatabase(meetingCollectionId);
  const rowId = newId();
  const ops = [op.set('block', rowId, [], {
    type: 'page', properties: { title: [['New decision']] }, format: {}, content: [],
    parent_id: db.host, parent_table: 'block', collection_id: db.collectionId,
  })];
  ops.push(op.set('block', rowId, ['prop', db.keys.date], todayKey()));
  ops.push(op.set('block', rowId, ['rel', db.keys.meeting], [meetingPageId]));
  B[rowId] = {
    id: rowId, type: 'page', properties: { title: [['New decision']] }, format: {}, content: [],
    parent_id: db.host, parent_table: 'block', collection_id: db.collectionId, alive: true,
    created_time: now(), last_edited_time: now(),
  };
  await tx(ops);
  notify('Decision added to the Decisions database');
  return rowId;
}
