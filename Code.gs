/**
 * Classroom PDF Collector
 * Copies every PDF attached in your Google Classroom courses (assignments,
 * materials, announcements) into a Drive folder, one subfolder per course.
 * Safe to re-run: files already copied are skipped.
 *
 * Setup: Editor → Services (+) → add "Google Classroom API" (identifier: Classroom).
 */

// ---------- Settings ----------
const ROOT_FOLDER_NAME = 'Classroom PDFs';
const COURSE_STATES = ['ACTIVE'];        // add 'ARCHIVED' to include old courses
const MAX_RUNTIME_MS = 5 * 60 * 1000;    // Apps Script stops runs after 6 min, so stop early

// ---------- Main ----------
function collectClassroomPdfs() {
  const start = Date.now();
  const props = PropertiesService.getScriptProperties();
  const root = getOrCreateRoot_(props);
  let copied = 0, skipped = 0, failed = 0;

  const courses = listAll_(t => Classroom.Courses.list({ studentId: 'me', courseStates: COURSE_STATES, pageSize: 100, pageToken: t }), 'courses');

  for (const course of courses) {
    const folder = getOrCreateCourseFolder_(props, root, course);

    const items = [].concat(
      safeList_(t => Classroom.Courses.CourseWork.list(course.id, { pageSize: 100, pageToken: t }), 'courseWork'),
      safeList_(t => Classroom.Courses.CourseWorkMaterials.list(course.id, { pageSize: 100, pageToken: t }), 'courseWorkMaterial'),
      safeList_(t => Classroom.Courses.Announcements.list(course.id, { pageSize: 100, pageToken: t }), 'announcements')
    );

    for (const item of items) {
      for (const m of (item.materials || [])) {
        if (Date.now() - start > MAX_RUNTIME_MS) {
          Logger.log(`Time limit reached. Copied ${copied}, skipped ${skipped}, failed ${failed}. Run again to continue.`);
          return;
        }
        const ref = m.driveFile && m.driveFile.driveFile;
        if (!ref) continue;                              // links, YouTube, forms, etc.
        if (props.getProperty('f_' + ref.id)) { skipped++; continue; }

        try {
          const file = DriveApp.getFileById(ref.id);
          if (file.getMimeType() !== MimeType.PDF) continue;
          const copy = file.makeCopy(file.getName(), folder);
          props.setProperty('f_' + ref.id, copy.getId());
          copied++;
        } catch (e) {
          failed++;
          Logger.log(`[${course.name}] Could not copy "${ref.title}": ${e.message}`);
        }
      }
    }
  }
  Logger.log(`Done. Copied ${copied}, skipped ${skipped} already-copied, failed ${failed}.`);
  Logger.log(`Folder: ${root.getUrl()}`);
}

// ---------- Weekly trigger ----------
function createWeeklyTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('collectClassroomPdfs').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(9).create();
  Logger.log('Weekly trigger set: Sundays around 9 AM (script time zone).');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'collectClassroomPdfs')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// Forget what was copied (next run copies everything again into the same folders).
function resetCopyHistory() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).filter(k => k.startsWith('f_')).forEach(k => props.deleteProperty(k));
  Logger.log('Copy history cleared.');
}

// ---------- Helpers ----------
function listAll_(fetchPage, key) {
  let out = [], token;
  do {
    const res = fetchPage(token);
    out = out.concat(res[key] || []);
    token = res.nextPageToken;
  } while (token);
  return out;
}

// Some courses deny access to one list type; don't let that stop the whole run.
function safeList_(fetchPage, key) {
  try { return listAll_(fetchPage, key); }
  catch (e) { Logger.log(`Could not list ${key}: ${e.message}`); return []; }
}

function getOrCreateRoot_(props) {
  const id = props.getProperty('rootFolderId');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  const folder = DriveApp.createFolder(ROOT_FOLDER_NAME);
  props.setProperty('rootFolderId', folder.getId());
  return folder;
}

function getOrCreateCourseFolder_(props, root, course) {
  const key = 'c_' + course.id;
  const id = props.getProperty(key);
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  const name = course.section ? `${course.name} (${course.section})` : course.name;
  const folder = root.createFolder(name);
  props.setProperty(key, folder.getId());
  return folder;
}
