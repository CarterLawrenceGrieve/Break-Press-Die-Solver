// =====================================================================
// Jobs: Save, Load and Export. A job is a name and everything typed in the
// form, as typed. Loaded after page.js; uses its form functions.
//   Save     keeps the job in this browser, under its name
//   Load     opens or deletes a saved job, or opens an exported file
//   Export   downloads the job on the page as a .json file
// =====================================================================

const JOBS_KEY = STORAGE_KEY + '-jobs';   // a list of { name, savedAt, inputs }
const JOB_FILE_TYPE = 'closing-bend-job'; // marks a file as one of ours
const JOB_FILE_VERSION = 1;
const LARGEST_JOB_FILE = 1e6;             // bytes; a real job is around one thousand

let keptInFile = null;   // the job as last exported or opened from a file, as text

const jobName = () => element('jobName').value.trim();
const asText = (name, inputs) => JSON.stringify([name, inputs]);
const jobOnPage = () => asText(jobName(), readInputs());


// ---------------------------------------------------------------------
// The saved list
// ---------------------------------------------------------------------

function savedJobs() {
  try {
    const stored = JSON.parse(localStorage.getItem(JOBS_KEY));
    return Array.isArray(stored) ? stored.filter(job => job && typeof job.name === 'string' && job.inputs) : [];
  } catch (error) {
    return [];
  }
}

// Returns false when the browser refuses, for example because storage is full.
function storeJobs(jobs) {
  try {
    localStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
    return true;
  } catch (error) {
    return false;
  }
}

// "Smith" and "smith" are the same job.
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const findJob = name => savedJobs().find(job => sameName(job.name, name));

function isSaved() {
  const job = findJob(jobName());
  return Boolean(job) && asText(job.name, job.inputs) === jobOnPage();
}

// Nothing to lose: no bends, or the example as it came.
const isBlank = () => !jobName() && (!element('folds').value.trim()
  || Object.keys(EXAMPLE_INPUTS).every(key => readInputs()[key] === EXAMPLE_INPUTS[key]));

function updateSaveStatus() {
  const status = isSaved() ? 'Saved' : isBlank() ? '' : 'Not saved';
  element('saveStatus').textContent = status;
  element('saveStatus').classList.toggle('unsaved', status === 'Not saved');
}

function showJobProblem(text) {
  element('jobProblem').textContent = text;
  element('jobProblem').hidden = !text;
}


// ---------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------

// Resolves to true for the named button, false for Cancel or Esc.
function ask(question, yes) {
  const dialog = element('askDialog');
  element('askText').textContent = question;
  element('askYes').textContent = yes;
  dialog.returnValue = '';
  dialog.showModal();
  element('askNo').focus();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
}

// Asks before other inputs take the place of ones that are kept nowhere else.
async function mayReplaceInputs() {
  if (isBlank() || isSaved() || jobOnPage() === keptInFile) return true;
  return ask(`${jobName() ? `"${jobName()}"` : 'The job on the page'} has changes that are not saved. Continue without saving them?`, 'Continue without saving');
}


// ---------------------------------------------------------------------
// Save and Export
// ---------------------------------------------------------------------

async function saveJob() {
  showJobProblem('');
  const name = jobName();
  if (!name) {
    showJobProblem('Enter a job name to save it.');
    element('jobName').focus();
    return;
  }
  // The open job saves over itself. Any other job with this name, or a newer
  // save of this one from another tab, is only replaced after asking.
  const existing = findJob(name);
  if (existing && existing.savedAt !== openJobSavedAt && !isSaved()
    && !await ask(`There is already a saved job named "${existing.name}". Replace it?`, 'Replace')) return;

  const job = { name, savedAt: new Date().toISOString(), inputs: readInputs() };
  if (!storeJobs([job, ...savedJobs().filter(other => !sameName(other.name, name))])) {
    showJobProblem('This browser could not save the job. Use Export to keep it as a file.');
    return;
  }
  element('jobName').value = name;
  openJobSavedAt = job.savedAt;
  saveInputs();
  updateSaveStatus();
}

function exportJob() {
  showJobProblem('');
  const contents = { type: JOB_FILE_TYPE, version: JOB_FILE_VERSION, name: jobName(), inputs: readInputs() };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(contents, null, 2) + '\n'], { type: 'application/json' }));
  // Without the characters that file names can't have.
  link.download = (jobName().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[. ]+|[. ]+$/g, '') || 'closing-bend-job') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  keptInFile = jobOnPage();
}


// ---------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------

function showJob(name, inputs, savedAt) {
  showInputs(inputs);
  element('jobName').value = name;
  openJobSavedAt = savedAt;
  element('loadDialog').close();
  showJobProblem('');
  calculateLayout();
}

function showLoadProblem(text) {
  element('loadProblem').textContent = text;
  element('loadProblem').hidden = !text;
}

function showJobList() {
  const jobs = savedJobs().sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  const dateText = savedAt => new Date(savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  element('jobList').innerHTML = jobs.map(({ name, savedAt }) => `<li><div><b>${escapeHtml(name)}</b><span>Saved ${escapeHtml(dateText(savedAt))}</span></div>`
    + `<button type="button" data-action="open" aria-label="Open ${escapeHtml(name)}">Open</button>`
    + `<button type="button" data-action="delete" aria-label="Delete ${escapeHtml(name)}">Delete</button></li>`).join('')
    || '<li>No saved jobs yet.</li>';
  element('jobList').querySelectorAll('button').forEach(button => {
    const job = jobs[[...element('jobList').children].indexOf(button.closest('li'))];
    button.onclick = () => (button.dataset.action === 'open' ? openSavedJob(job) : deleteJob(job));
  });
}

async function openSavedJob(job) {
  if (await mayReplaceInputs()) showJob(job.name, job.inputs, job.savedAt);
}

async function deleteJob(job) {
  if (!await ask(`Delete "${job.name}"? This cannot be undone.`, 'Delete')) return;
  const deleted = storeJobs(savedJobs().filter(other => !sameName(other.name, job.name)));
  showLoadProblem(deleted ? '' : 'This browser could not delete the job.');
  showJobList();
  updateSaveStatus();
}

// Reads an exported file into { name, inputs }. Throws an Error that says what
// is wrong with it, so a bad file never reaches the form.
function readJobFile(text) {
  let contents;
  try {
    contents = JSON.parse(text);
  } catch (error) {
    throw new Error('it is damaged, or is not a job file.');
  }
  if (contents?.type !== JOB_FILE_TYPE) throw new Error('it is not a job file from this page.');
  if (contents.version > JOB_FILE_VERSION) throw new Error('it was made by a newer version of this page.');
  const inputs = {};
  for (const [key, example] of Object.entries(EXAMPLE_INPUTS)) {
    const value = contents.inputs?.[key];
    if (typeof value !== typeof example) throw new Error('some of the job is missing or damaged.');
    inputs[key] = value;
  }
  for (const key of ['anySize', 'singleNest']) inputs[key] = contents.inputs[key] === true;
  const name = typeof contents.name === 'string' ? contents.name.trim().slice(0, element('jobName').maxLength) : '';
  return { name, inputs };
}

async function openJobFile(file) {
  showLoadProblem('');
  let job;
  try {
    if (file.size > LARGEST_JOB_FILE) throw new Error('it is too large to be a job file.');
    const text = await file.text().catch(() => { throw new Error('the browser could not read it.'); });
    job = readJobFile(text);
  } catch (error) {
    showLoadProblem(`Could not open "${file.name}": ${error.message}`);
    return;
  }
  if (!await mayReplaceInputs()) return;
  showJob(job.name, job.inputs, null);
  keptInFile = jobOnPage();
}


// ---------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------

element('saveJob').onclick = saveJob;
element('exportJob').onclick = exportJob;
element('openLoadDialog').onclick = () => {
  showLoadProblem('');
  showJobList();
  element('loadDialog').showModal();
};
element('closeLoad').onclick = () => element('loadDialog').close();
element('openFile').onclick = () => element('jobFile').click();
element('jobFile').onchange = () => {
  const [file] = element('jobFile').files;
  if (file) openJobFile(file);
  element('jobFile').value = '';   // so the same file can be picked again
};

element('jobName').addEventListener('input', () => { showJobProblem(''); saveInputs(); });
element('jobName').addEventListener('keydown', event => { if (event.key === 'Enter') saveJob(); });
// The status follows the form, and saves made in another tab.
document.addEventListener('input', updateSaveStatus);
document.addEventListener('inputsread', updateSaveStatus);
window.addEventListener('storage', updateSaveStatus);
updateSaveStatus();
