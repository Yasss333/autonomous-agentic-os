const leads = [
  { id: 1, name: 'Priya Sharma', company: 'Meridian Labs', stage: 'Qualified', idleDays: 12 },
  { id: 2, name: 'Jordan Lee', company: 'Copperline', stage: 'Contacted', idleDays: 8 },
  { id: 3, name: 'Ana Morales', company: 'Daylight Studio', stage: 'New', idleDays: 7 },
  { id: 4, name: 'Marcus Chen', company: 'Wavelength', stage: 'Qualified', idleDays: 4 },
  { id: 5, name: 'Aisha Patel', company: 'Fieldwork', stage: 'Contacted', idleDays: 2 },
  { id: 6, name: 'Elena Brooks', company: 'Kite Systems', stage: 'New', idleDays: 1 },
];

const steps = [
  ['Specify & generate', 'Prepare the rules and tool form.'],
  ['Test & repair', 'Validate the tool against CRM rules.'],
  ['Reviewer activation', 'Approve the tested version before use.'],
];

const $ = (id) => document.getElementById(id);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tasks = new Map();
let version = 1;

function matchingLeads(threshold) {
  return leads.filter((lead) => lead.idleDays > threshold && !tasks.has(lead.id));
}

if (matchingLeads(7).map((lead) => lead.id).join(',') !== '1,2') {
  throw new Error('The sample must include leads over seven days and exclude the exact boundary.');
}

function renderTimeline(current = -1, status = 'Waiting', caption = 'Start a run to see its progress here.', testing = steps[1][1]) {
  $('run-status').textContent = status;
  $('run-status').className = `badge ${current >= 2 ? 'success' : current >= 0 ? 'running' : ''}`;
  $('run-caption').textContent = caption;
  $('timeline').innerHTML = steps.map(([title, description], index) => {
    const state = index < current ? 'complete' : index === current ? 'current' : 'pending';
    const icon = state === 'complete' ? '<svg class="ph-icon" aria-hidden="true"><use href="phosphor.svg#check"></use></svg>' : index + 1;
    return `<li class="${state}" ${state === 'current' ? 'aria-current="step"' : ''}>
      <span class="step-icon" aria-hidden="true">${icon}</span>
      <div><strong>${title}</strong><small>${index === 1 ? testing : description}</small></div>
    </li>`;
  }).join('');
}

$('request-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!$('request').value.trim()) {
    $('request-error').textContent = 'Enter a tool request to start the simulation.';
    $('request').focus();
    return;
  }
  $('request-error').textContent = '';
  $('request').readOnly = true;
  $('generate').disabled = true;
  // shortcut: one scripted run, replace with API events when connecting the workspace.
  renderTimeline(0, 'Generating', 'Generation run #001');
  await delay(750);
  renderTimeline(1, 'Testing', 'Attempt 1 of 3', 'Checking the inactivity boundary and task output.');
  await delay(850);
  renderTimeline(1, 'Repairing', 'Attempt 2 of 3', 'Fixing the exact-day boundary before retesting.');
  await delay(950);
  renderTimeline(2, 'QA passed', 'Lead follow-up v2 is ready for review.', 'Passed 6 simulated checks after one repair.');
  $('activate').hidden = false;
});

function setVersion(next) {
  version = next;
  $('version').textContent = version === 2 ? 'v2 · Passed QA' : 'v1 · Seeded version';
  $('activate').hidden = version === 2;
  $('rollback').hidden = version === 1;
}

$('activate').addEventListener('click', () => {
  setVersion(2);
  renderTimeline(3, 'Activated', 'Lead follow-up v2 is active in the registry.', 'Passed 6 simulated checks after one repair.');
  $('open-tool').focus();
});

$('rollback').addEventListener('click', () => {
  setVersion(1);
  renderTimeline(2, 'Rolled back', 'v1 is active. Created tasks are retained.', 'v2 remains available for activation.');
  $('open-tool').focus();
});

function renderLeads() {
  const query = $('search').value.trim().toLowerCase();
  const stage = $('stage').value;
  const visible = leads.filter((lead) => (!stage || lead.stage === stage)
    && `${lead.name} ${lead.company}`.toLowerCase().includes(query));
  $('lead-count').textContent = visible.length === leads.length ? `${leads.length} leads` : `${visible.length} of ${leads.length}`;
  $('lead-rows').innerHTML = visible.map((lead) => `
    <tr><td><div class="person"><span class="avatar" aria-hidden="true">${lead.name.split(' ').map((word) => word[0]).join('')}</span>
      <span><strong>${lead.name}</strong><small>${lead.company}</small></span></div></td>
      <td><span class="badge ${lead.stage.toLowerCase()}">${lead.stage}</span></td>
      <td>${lead.idleDays} ${lead.idleDays === 1 ? 'day' : 'days'} ago</td></tr>
  `).join('') || '<tr><td colspan="3">No leads match these filters.</td></tr>';
}

function renderTasks() {
  $('tasks-empty').hidden = tasks.size > 0;
  const openCount = [...tasks.values()].filter((task) => !task.done).length;
  $('task-count').textContent = openCount ? `${openCount} open` : 'No open tasks';
  $('task-list').innerHTML = [...tasks.values()].map(({ lead, done, createdWith }) => `
    <li><label><input type="checkbox" value="${lead.id}" ${done ? 'checked' : ''}>
      <span>Follow up with ${lead.name}<small>${lead.company} · Tool v${createdWith}</small></span></label></li>
  `).join('');
}

function renderMatches() {
  const threshold = $('threshold');
  const matches = $('matches');
  if (!threshold.validity.valid) {
    matches.innerHTML = '<p>Enter a whole number from 1 to 365.</p>';
  } else {
    matches.innerHTML = matchingLeads(threshold.valueAsNumber).map((lead) => `
      <label><input type="checkbox" name="lead" value="${lead.id}" checked>
        <span>${lead.name}<small>${lead.company} · ${lead.idleDays} days idle</small></span></label>
    `).join('') || '<p>No matching leads without a follow-up task.</p>';
  }
  $('create-tasks').disabled = !matches.querySelector('input:checked');
}

$('open-tool').addEventListener('click', () => {
  $('tool-description').textContent = `Active version v${version} · Leads must be idle longer than the threshold.`;
  renderMatches();
  $('tool-dialog').showModal();
});

$('tool-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const selected = new Set(new FormData(event.currentTarget).getAll('lead').map(Number));
  const eligible = matchingLeads($('threshold').valueAsNumber).filter((lead) => selected.has(lead.id));
  for (const lead of eligible) tasks.set(lead.id, { lead, done: false, createdWith: version });
  if (!eligible.length) return;
  renderTasks();
  $('tool-dialog').close();
  $('announcement').textContent = `Created ${eligible.length} follow-up ${eligible.length === 1 ? 'task' : 'tasks'}.`;
  $('tasks').scrollIntoView({ block: 'nearest' });
});

$('task-list').addEventListener('change', (event) => {
  tasks.get(Number(event.target.value)).done = event.target.checked;
  renderTasks();
  $('task-list').querySelector(`input[value="${event.target.value}"]`).focus();
});
$('threshold').addEventListener('input', renderMatches);
$('matches').addEventListener('change', () => {
  $('create-tasks').disabled = !$('matches').querySelector('input:checked');
});
$('search').addEventListener('input', renderLeads);
$('stage').addEventListener('change', renderLeads);

function highlightNavigation() {
  document.querySelectorAll('nav a').forEach((link) => {
    if (link.hash === (location.hash || '#workspace')) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

window.addEventListener('hashchange', highlightNavigation);
highlightNavigation();
renderTimeline();
renderLeads();
