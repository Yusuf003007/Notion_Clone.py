// Sidebar and menu icons: thin-line SVG icons.
// 20x20 grid, 1.6 line thickness, color currentColor.
const Y = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICON = {
  searchText: Y('<circle cx="8.6" cy="8.6" r="5.3"/><path d="m12.6 12.6 4.2 4.2"/>'),
  inbox: Y('<path d="M3.2 11.4 5.3 5a1.6 1.6 0 0 1 1.5-1.1h6.4A1.6 1.6 0 0 1 14.7 5l2.1 6.4v3.7a1.6 1.6 0 0 1-1.6 1.6H4.8a1.6 1.6 0 0 1-1.6-1.6z"/><path d="M3.4 11.4h3.8l1 1.9h3.6l1-1.9h3.8"/>'),
  settings: Y('<circle cx="10" cy="10" r="2.4"/><path d="M10 2.8v1.9M10 15.3v1.9M2.8 10h1.9M15.3 10h1.9M4.9 4.9l1.3 1.3M13.8 13.8l1.3 1.3M4.9 15.1l1.3-1.3M13.8 6.2l1.3-1.3"/>'),
  new: Y('<path d="M11.8 3.6H5.4a1.8 1.8 0 0 0-1.8 1.8v9.2a1.8 1.8 0 0 0 1.8 1.8h9.2a1.8 1.8 0 0 0 1.8-1.8V8.2"/><path d="m8.4 11.6.5-2.4 6.3-6.3a1.3 1.3 0 0 1 1.9 1.9l-6.3 6.3z"/>'),
  ai: Y('<path d="M10 2.8v2.4M6.2 6.6h7.6a2.2 2.2 0 0 1 2.2 2.2v5.4a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 14.2V8.8a2.2 2.2 0 0 1 2.2-2.2z"/><circle cx="7.6" cy="11.2" r="1.1"/><circle cx="12.4" cy="11.2" r="1.1"/>'),
  graph: Y('<circle cx="5" cy="6" r="2"/><circle cx="14.8" cy="4.8" r="1.8"/><circle cx="9.8" cy="15" r="2.2"/><circle cx="16" cy="12.6" r="1.5"/><path d="m6.6 7.4 2.3 5.5M7 5.8l6-.8M11.9 14.4l2.7-1.2M15.1 6.6l.6 4.5"/>'),
  import: Y('<path d="M10 3.2v8.6M6.4 8.6l3.6 3.6 3.6-3.6"/><path d="M3.6 12.8v2a1.8 1.8 0 0 0 1.8 1.8h9.2a1.8 1.8 0 0 0 1.8-1.8v-2"/>'),
  odak: Y('<circle cx="10" cy="10" r="6.6"/><circle cx="10" cy="10" r="3"/>'),
  trash: Y('<path d="M3.8 5.8h12.4M8 5.8V4.2h4v1.6M5.4 5.8l.7 9.7a1.6 1.6 0 0 0 1.6 1.5h4.6a1.6 1.6 0 0 0 1.6-1.5l.7-9.7"/>'),
  denetim: Y('<path d="M6.2 3.2h5.6l3 3v9.6a1 1 0 0 1-1 1H6.2a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1z"/><path d="M8 9.2h4.8M8 12.2h4.8M8 6.6h1.8"/>'),
  comment: Y('<path d="M4.4 4.2h11.2a1.2 1.2 0 0 1 1.2 1.2v7.2a1.2 1.2 0 0 1-1.2 1.2H9.2l-3.4 2.6v-2.6H4.4a1.2 1.2 0 0 1-1.2-1.2V5.4a1.2 1.2 0 0 1 1.2-1.2z"/>'),
  history: Y('<path d="M3.6 10a6.4 6.4 0 1 0 1.9-4.5"/><path d="M3.4 3.6v2.6H6M10 6.6V10l2.4 1.6"/>'),
  starIcon2: Y('<path d="m10 3.2 2 4.2 4.6.6-3.4 3.2.9 4.6L10 13.6l-4.1 2.2.9-4.6-3.4-3.2 4.6-.6z"/>'),
  starFilled: Y('<path fill="currentColor" d="m10 3.2 2 4.2 4.6.6-3.4 3.2.9 4.6L10 13.6l-4.1 2.2.9-4.6-3.4-3.2 4.6-.6z"/>'),
  more: Y('<circle cx="4.6" cy="10" r=".9" fill="currentColor"/><circle cx="10" cy="10" r=".9" fill="currentColor"/><circle cx="15.4" cy="10" r=".9" fill="currentColor"/>'),
  back: Y('<path d="m12 4.6-5.4 5.4 5.4 5.4"/>'),
  forwardFn: Y('<path d="m8 4.6 5.4 5.4L8 15.4"/>'),
  menu: Y('<path d="M3.8 5.6h12.4M3.8 10h12.4M3.8 14.4h12.4"/>'),
  openEdge: Y('<rect x="3.2" y="4" width="13.6" height="12" rx="2"/><path d="M8 4v12"/>'),
  mikrofon: Y('<rect x="7.4" y="3" width="5.2" height="9" rx="2.6"/><path d="M4.8 9.6a5.2 5.2 0 0 0 10.4 0M10 14.8V17"/>'),
  calendar: Y('<rect x="3.4" y="4.4" width="13.2" height="12" rx="2"/><path d="M3.4 8.2h13.2M7 3v2.6M13 3v2.6"/>'),
  team: Y('<circle cx="7.6" cy="7.4" r="2.6"/><path d="M3 16a4.6 4.6 0 0 1 9.2 0"/><circle cx="14" cy="8.2" r="2"/><path d="M13.2 12.2a3.8 3.8 0 0 1 4 3.8"/>'),
  lockState: Y('<rect x="4.6" y="8.8" width="10.8" height="8" rx="1.8"/><path d="M7 8.8V6.6a3 3 0 0 1 6 0v2.2"/>'),
  connection: Y('<path d="M8.6 11.4a3 3 0 0 0 4.2 0l2.4-2.4a3 3 0 0 0-4.2-4.2l-.8.8"/><path d="M11.4 8.6a3 3 0 0 0-4.2 0L4.8 11a3 3 0 0 0 4.2 4.2l.8-.8"/>'),
  help: Y('<circle cx="10" cy="10" r="6.8"/><path d="M8 8.2a2.1 2.1 0 1 1 3 1.9c-.6.3-1 .8-1 1.4v.4"/><circle cx="10" cy="14.2" r=".5" fill="currentColor"/>'),
  apps: Y('<rect x="3.6" y="3.6" width="5" height="5" rx="1.2"/><rect x="11.4" y="3.6" width="5" height="5" rx="1.2"/><rect x="3.6" y="11.4" width="5" height="5" rx="1.2"/><rect x="11.4" y="11.4" width="5" height="5" rx="1.2"/>'),
  customizeFn: Y('<path d="M3.6 6h7M14.4 6h2M3.6 14h2M9.4 14h7"/><circle cx="12.4" cy="6" r="1.8"/><circle cx="7.6" cy="14" r="1.8"/>'),
  invite: Y('<circle cx="8.4" cy="7.2" r="2.8"/><path d="M3.4 16.4a5 5 0 0 1 10 0M15 7.4v4.4M12.8 9.6h4.4"/>'),
  page: Y('<path d="M6 3.2h5.4l3.6 3.6v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1z"/><path d="M11.2 3.4v3.6h3.6"/>'),
  table: Y('<rect x="3.4" y="4" width="13.2" height="12" rx="1.8"/><path d="M3.4 8h13.2M3.4 12h13.2M8.2 8v8"/>'),
  arti: Y('<path d="M10 4.4v11.2M4.4 10h11.2"/>'),
  close: Y('<path d="m5.6 5.6 8.8 8.8M14.4 5.6l-8.8 8.8"/>'),
  drawing: Y('<path d="m4 16 1-3.6 8.4-8.4a1.8 1.8 0 0 1 2.6 2.6L7.6 15z"/><path d="m12 5.4 2.6 2.6"/>'),
  todo: Y('<rect x="3.6" y="3.6" width="12.8" height="12.8" rx="2.4"/><path d="m6.8 10.2 2.2 2.2 4.4-4.6"/>'),
  down: Y('<path d="m6 8 4 4 4-4"/>'),
  parentPageId: Y('<path d="M3.6 8.8 10 3.6l6.4 5.2v6.6a1.4 1.4 0 0 1-1.4 1.4H5a1.4 1.4 0 0 1-1.4-1.4z"/><path d="M8.2 16.8v-4.6h3.6v4.6"/>'),
};

export function iconEl(label, class_name = 'sidebar-icon') {
  const s = document.createElement('span');
  s.className = class_name;
  s.innerHTML = ICON[label] || '';
  return s;
}
