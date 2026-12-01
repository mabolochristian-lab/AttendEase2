const state = { user: null, page: "dashboard", editId: null, filter: "" };

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function field(label, name, type = "text", value = "", required = true, options = null) {
  const valueAttribute = escapeHtml(value);
  if (options) {
    return `<label class="field">${escapeHtml(label)}
      <select name="${name}" ${required ? "required" : ""}>
        ${options.map(option => `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(value) ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
      </select>
    </label>`;
  }
  return `<label class="field">${escapeHtml(label)}
    <input name="${name}" type="${type}" value="${valueAttribute}" ${required ? "required" : ""}>
  </label>`;
}

function table(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.length ? rows.join("") : '<tr><td class="empty" colspan="' + headers.length + '">No records found.</td></tr>'}</tbody></table></div>`;
}

async function boot() {
  try {
    const { user } = await api("/api/me");
    if (user) showApp(user);
    else {
      const { available } = await api("/api/setup/status");
      document.getElementById("showAdminSetup").classList.toggle("hidden", !available);
    }
  } catch (error) {
    document.getElementById("loginError").textContent = `Unable to connect: ${error.message}`;
  }
}

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    const { user } = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
    });
    showApp(user);
  } catch (error) {
    document.getElementById("loginError").textContent = error.message;
  }
});

document.getElementById("showRegister").addEventListener("click", () => {
  document.getElementById("loginForm").classList.add("hidden");
  document.getElementById("registerForm").classList.remove("hidden");
  document.getElementById("registerError").textContent = "";
});

document.getElementById("backToLogin").addEventListener("click", () => {
  document.getElementById("registerForm").classList.add("hidden");
  document.getElementById("loginForm").classList.remove("hidden");
  document.getElementById("registerError").textContent = "";
});

document.getElementById("showAdminSetup").addEventListener("click", () => {
  document.getElementById("loginForm").classList.add("hidden");
  document.getElementById("adminSetupForm").classList.remove("hidden");
  document.getElementById("adminSetupError").textContent = "";
});

document.getElementById("backFromAdminSetup").addEventListener("click", () => {
  document.getElementById("adminSetupForm").classList.add("hidden");
  document.getElementById("loginForm").classList.remove("hidden");
  document.getElementById("adminSetupError").textContent = "";
});

document.getElementById("registerForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form));
  try {
    submitButton.disabled = true;
    const { user } = await api("/api/register", {
      method: "POST",
      body: JSON.stringify(values)
    });
    showApp(user);
  } catch (error) {
    document.getElementById("registerError").textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById("adminSetupForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form));
  try {
    submitButton.disabled = true;
    const { user } = await api("/api/setup/admin", {
      method: "POST",
      body: JSON.stringify(values)
    });
    showApp(user);
  } catch (error) {
    document.getElementById("adminSetupError").textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
    location.reload();
  } catch (error) {
    toast(error.message);
  }
});

function showApp(user) {
  state.user = user;
  document.getElementById("loginView").classList.add("hidden");
  document.getElementById("appView").classList.remove("hidden");
  document.getElementById("userBadge").textContent = `${user.username} · ${user.role}`;
  renderNavigation();
  navigate("dashboard");
}

function renderNavigation() {
  const items = [
    ["dashboard", "Dashboard"],
    ["students", "Students"],
    ["teachers", "Teachers"],
    ["sections", "Sections"],
    ["courses", "Courses"],
    ["assignments", "Section-Courses"],
    ["attendance", "Attendance"],
    ["reports", "Reports"]
  ];
  if (state.user.role === "ADMIN") items.push(["users", "Users"]);
  document.getElementById("nav").innerHTML = items.map(([key, label]) =>
    `<button class="nav-item ${state.page === key ? "active" : ""}" data-page="${key}">${label}</button>`
  ).join("");
  document.querySelectorAll(".nav-item[data-page]").forEach(button => {
    button.addEventListener("click", () => navigate(button.dataset.page));
  });
}

async function navigate(page) {
  state.page = page;
  state.editId = null;
  renderNavigation();
  const titles = {
    dashboard: ["Overview", "Dashboard"],
    students: ["Student records", "Students"],
    teachers: ["Faculty records", "Teachers"],
    sections: ["Class organization", "Sections"],
    courses: ["Curriculum records", "Courses"],
    assignments: ["Section-course mapping", "Section-Courses"],
    attendance: ["Daily recording", "Attendance"],
    reports: ["Attendance analysis", "Reports"],
    users: ["Account administration", "Users"]
  };
  document.getElementById("pageEyebrow").textContent = titles[page][0];
  document.getElementById("pageTitle").textContent = titles[page][1];
  try {
    if (page === "dashboard") await renderDashboard();
    if (page === "students") await renderStudents();
    if (page === "teachers") await renderTeachers();
    if (page === "sections") await renderSections();
    if (page === "courses") await renderCourses();
    if (page === "assignments") await renderAssignments();
    if (page === "attendance") await renderAttendance();
    if (page === "reports") await renderReports();
    if (page === "users") await renderUsers();
  } catch (error) {
    document.getElementById("content").innerHTML =
      `<p class="error">Unable to load this module: ${escapeHtml(error.message)}</p>`;
  }
}

async function loadWithFeedback(load, targetId) {
  try {
    await load();
    return true;
  } catch (error) {
    const target = document.getElementById(targetId);
    if (target) target.innerHTML = `<p class="error">Unable to load records: ${escapeHtml(error.message)}</p>`;
    return false;
  }
}

async function persistAndRefresh(write, refresh, targetId, successMessage, button) {
  if (button) button.disabled = true;
  try {
    await write();
  } catch (error) {
    toast(error.message);
    if (button) button.disabled = false;
    return false;
  }
  const refreshed = await loadWithFeedback(refresh, targetId);
  toast(refreshed
    ? successMessage
    : `${successMessage} The database change succeeded, but this list could not be refreshed.`);
  if (button) button.disabled = false;
  return true;
}

async function renderDashboard() {
  const content = document.getElementById("content");
  content.innerHTML = '<div class="cards" id="cards"></div><div class="panel"><div class="panel-header"><h2>Today at a glance</h2></div><div id="dashboardDetail" class="content"></div></div>';
  try {
    const data = await api("/api/dashboard");
    const cards = [
      ["students", "Total Students"], ["teachers", "Total Teachers"],
      ["sections", "Total Sections"], ["courses", "Total Courses"],
      ["todayRecords", "Today's Attendance"], ["present", "Present"],
      ["absent", "Absent"], ["late", "Late"]
    ];
    document.getElementById("cards").innerHTML = cards.map(([key, label]) =>
      `<div class="card ${key}"><span class="card-label">${label}</span><strong class="card-value">${data[key]}</strong></div>`
    ).join("");
    document.getElementById("dashboardDetail").innerHTML =
      `<p class="muted">${data.present + data.absent + data.late} recorded status updates for today. Use the Attendance module to view or update records.</p>`;
  } catch (error) {
    content.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

async function renderStudents() {
  const content = document.getElementById("content");
  const sections = await api("/api/sections");
  content.innerHTML = `
    <div class="panel">
      <div class="panel-header"><h2>Student Records</h2>
        ${state.user.role === "ADMIN" ? '<button id="studentAdd" class="primary">Add Student</button>' : ""}
      </div>
      ${state.user.role === "ADMIN" ? `<form id="studentForm" class="form-grid hidden">
        ${field("Student Number", "studentNo")} ${field("First Name", "firstName")}
        ${field("Middle Name", "middleName", "text", "", false)} ${field("Last Name", "lastName")}
        ${field("Gender", "gender", "text", "", false, [
          { value: "", label: "Select gender" }, { value: "Female", label: "Female" },
          { value: "Male", label: "Male" }, { value: "Other", label: "Other" }
        ])}
        ${field("Course", "course", "text", "", false)} ${field("Year Level", "yearLevel", "text", "", false)}
        ${field("Email", "email", "email", "", false)} ${field("Contact Number", "contactNumber", "tel", "", false)}
        ${field("Birth Date", "birthDate", "date", "", false)} ${field("Address", "address", "text", "", false)}
        ${field("Section", "sectionId", "text", "", true, sections.map(s => ({ value: s.id, label: s.section_name })))}
        ${field("Status", "status", "text", "Active", true, [{ value: "Active", label: "Active" }, { value: "Inactive", label: "Inactive" }])}
        <div class="form-actions"><button type="button" id="studentClear" class="secondary">Clear</button><button class="primary">Save Student</button></div>
      </form>` : ""}
      <div class="panel-header"><div class="toolbar">
        <label class="field">Search<input id="studentSearch" placeholder="ID, name, contact, address or student number"></label>
        <label class="field">Section<select id="studentSectionFilter"><option value="">All Sections</option>${sections.map(s => `<option value="${s.id}">${escapeHtml(s.section_name)}</option>`).join("")}</select></label>
        <label class="field">Status<select id="studentStatusFilter">
          <option value="Active" selected>Active Students</option>
          <option value="Inactive">Inactive Students</option>
          <option value="">All Students</option>
        </select></label>
      </div></div>
      <div id="studentTable"></div>
    </div>`;
  if (state.user.role === "ADMIN") {
    document.getElementById("studentAdd").addEventListener("click", () => openStudentForm());
    document.getElementById("studentClear").addEventListener("click", () => openStudentForm());
  }
  document.getElementById("studentSearch").addEventListener("input", () => loadWithFeedback(loadStudents, "studentTable"));
  document.getElementById("studentSectionFilter").addEventListener("change", () => loadWithFeedback(loadStudents, "studentTable"));
  document.getElementById("studentStatusFilter").addEventListener("change", () => loadWithFeedback(loadStudents, "studentTable"));
  await loadWithFeedback(loadStudents, "studentTable");
}

function openStudentForm(student = null) {
  const form = document.getElementById("studentForm");
  form.classList.remove("hidden");
  state.editId = student?.id || null;
  const values = student || {};
  const fieldNames = {
    studentNo: "student_no", firstName: "first_name", middleName: "middle_name",
    lastName: "last_name", gender: "gender", course: "course", yearLevel: "year_level",
    email: "email", contactNumber: "contact_number", birthDate: "birth_date",
    address: "address", sectionId: "section_id", status: "status"
  };
  for (const [name, key] of Object.entries(fieldNames)) {
    if (form.elements[name]) form.elements[name].value = values[key] ?? (name === "status" ? "Active" : "");
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.sectionId = Number(body.sectionId);
    const editingId = state.editId;
    const saved = await persistAndRefresh(
      () => api(editingId ? `/api/students/${editingId}` : "/api/students", {
        method: editingId ? "PUT" : "POST", body: JSON.stringify(body)
      }),
      loadStudents,
      "studentTable",
      editingId ? "Student updated." : "Student added.",
      event.submitter
    );
    if (saved) {
      form.classList.add("hidden");
      state.editId = null;
    }
  };
}

async function loadStudents() {
  const search = document.getElementById("studentSearch")?.value || "";
  const sectionId = document.getElementById("studentSectionFilter")?.value || "";
  const status = document.getElementById("studentStatusFilter")?.value || "";
  const params = new URLSearchParams({ search, ...(sectionId ? { sectionId } : {}), ...(status ? { status } : {}) });
  const rows = await api(`/api/students?${params}`);
  document.getElementById("studentTable").innerHTML = table(
    ["Student ID", "Student No.", "First Name", "Last Name", "Gender", "Birth Date", "Contact Number", "Address", "Section", "Status", "Actions"],
    rows.map(row => `<tr><td>${escapeHtml(row.id)}</td><td>${escapeHtml(row.student_no)}</td><td>${escapeHtml(row.first_name)}</td><td>${escapeHtml(row.last_name)}</td><td>${escapeHtml(row.gender)}</td><td>${escapeHtml(row.birth_date)}</td><td>${escapeHtml(row.contact_number)}</td><td>${escapeHtml(row.address)}</td><td>${escapeHtml(row.section_name)}</td><td><span class="status ${row.status}">${row.status}</span></td><td>${state.user.role === "ADMIN" ? `<button class="icon-button" data-edit="${row.id}">Edit</button><button class="icon-button danger" data-delete="${row.id}">Delete</button>` : "-"}</td></tr>`)
  );
  document.querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => {
    const row = rows.find(item => item.id === Number(button.dataset.edit));
    openStudentForm(row);
  }));
  document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Delete this student?")) return;
    await persistAndRefresh(
      () => api(`/api/students/${button.dataset.delete}`, { method: "DELETE", body: "{}" }),
      loadStudents,
      "studentTable",
      "Student deleted.",
      button
    );
  }));
}

async function renderTeachers() { await renderGenericCrud("teachers", "Teacher Records", [
  ["employee_no", "Employee Number", "text"], ["first_name", "First Name", "text"],
  ["last_name", "Last Name", "text"], ["email", "Email", "email"],
  ["contact_no", "Contact No", "tel", null, false], ["department", "Department", "text", null, false]
], row => [row.id, row.first_name, row.last_name, row.email, row.contact_no, row.employee_no, row.department],
["Teacher ID", "First Name", "Last Name", "Email", "Contact No", "Employee Number", "Department"]); }

async function renderSections() {
  const teachers = await api("/api/teachers");
  await renderGenericCrud("sections", "Section Records", [
    ["section_name", "Section Name", "text"], ["grade_level", "Grade Level", "text"],
    ["teacher_id", "Assigned Teacher", "select", teachers.map(t => ({ value: t.id, label: t.first_name + " " + t.last_name }))]
  ], row => [row.section_name, row.grade_level, row.teacher_name || "Unassigned"]);
}

async function renderCourses() {
  await renderGenericCrud("courses", "Course Records", [
    ["course_code", "Course Code", "text"], ["course_name", "Course Name", "text"]
  ], row => [row.course_code, row.course_name]);
}

async function renderGenericCrud(endpoint, title, fields, rowValues, tableHeaders = fields.map(f => f[1])) {
  const content = document.getElementById("content");
  content.innerHTML = `<div class="panel"><div class="panel-header"><h2>${title}</h2>${state.user.role === "ADMIN" ? '<button id="crudAdd" class="primary">Add Record</button>' : ""}</div>
    ${state.user.role === "ADMIN" ? `<form id="crudForm" class="form-grid hidden">${fields.map(f => f[3] ? field(f[1], f[0], "text", "", f[4] !== false, f[3]) : field(f[1], f[0], f[2], "", f[4] !== false)).join("")}<div class="form-actions"><button type="button" id="crudClear" class="secondary">Clear</button><button class="primary">Save</button></div></form>` : ""}
    <div class="panel-header"><label class="field">Search<input id="crudSearch" placeholder="Search records"></label></div><div id="crudTable"></div></div>`;
  if (state.user.role === "ADMIN") {
    document.getElementById("crudAdd").addEventListener("click", () => openCrudForm(null));
    document.getElementById("crudClear").addEventListener("click", () => openCrudForm(null));
  }
  document.getElementById("crudSearch").addEventListener("input", () => loadWithFeedback(loadCrud, "crudTable"));
  async function openCrudForm(row) {
    if (state.user.role !== "ADMIN") return;
    const form = document.getElementById("crudForm");
    form.classList.remove("hidden");
    state.editId = row?.id || null;
    fields.forEach(f => { if (form.elements[f[0]]) form.elements[f[0]].value = row ? row[f[0]] ?? "" : ""; });
    form.onsubmit = async event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(form));
      if (fields.some(f => f[3])) body[fields.find(f => f[3])[0]] = body[fields.find(f => f[3])[0]] ? Number(body[fields.find(f => f[3])[0]]) : null;
      const editingId = state.editId;
      const saved = await persistAndRefresh(
        () => api(editingId ? `/api/${endpoint}/${editingId}` : `/api/${endpoint}`, {
          method: editingId ? "PUT" : "POST", body: JSON.stringify(body)
        }),
        loadCrud,
        "crudTable",
        editingId ? "Record updated." : "Record added.",
        event.submitter
      );
      if (saved) {
        form.classList.add("hidden");
        state.editId = null;
      }
    };
  }
  async function loadCrud() {
    const search = document.getElementById("crudSearch").value;
    const rows = await api(`/api/${endpoint}?search=${encodeURIComponent(search)}`);
    const headers = tableHeaders.concat(["Actions"]);
    document.getElementById("crudTable").innerHTML = table(headers, rows.map(row =>
      `<tr>${rowValues(row).map(value => `<td>${escapeHtml(value ?? "")}</td>`).join("")}<td>${state.user.role === "ADMIN" ? `<button class="icon-button" data-edit="${row.id}">Edit</button><button class="icon-button danger" data-delete="${row.id}">Delete</button>` : "-"}</td></tr>`
    ));
    document.querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => openCrudForm(rows.find(r => r.id === Number(button.dataset.edit)))));
    document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", async () => {
      if (!confirm("Delete this record?")) return;
      await persistAndRefresh(
        () => api(`/api/${endpoint}/${button.dataset.delete}`, { method: "DELETE", body: "{}" }),
        loadCrud,
        "crudTable",
        "Record deleted.",
        button
      );
    }));
  }
  window[`open${endpoint}Form`] = openCrudForm;
  await loadWithFeedback(loadCrud, "crudTable");
}

async function renderAssignments() {
  const [sections, courses] = await Promise.all([api("/api/sections"), api("/api/courses")]);
  const content = document.getElementById("content");
  content.innerHTML = `<div class="panel"><div class="panel-header"><h2>Section-Course Assignments</h2>${state.user.role === "ADMIN" ? '<button id="assignmentAdd" class="primary">Add Assignment</button>' : ""}</div>
    ${state.user.role === "ADMIN" ? `<form id="assignmentForm" class="form-grid hidden">
      ${field("Section", "sectionId", "text", "", true, sections.map(s => ({ value: s.id, label: s.section_name })))}
      ${field("Course", "courseId", "text", "", true, courses.map(c => ({ value: c.id, label: c.course_code + " - " + c.course_name })))}
      <div class="form-actions"><button type="button" id="assignmentClear" class="secondary">Clear</button><button class="primary">Save Assignment</button></div>
    </form>` : ""}
    <div class="panel-header"><label class="field">Search<input id="assignmentSearch" placeholder="Section or course"></label></div><div id="assignmentTable"></div></div>`;
  if (state.user.role === "ADMIN") {
    document.getElementById("assignmentAdd").addEventListener("click", () => document.getElementById("assignmentForm").classList.remove("hidden"));
    document.getElementById("assignmentClear").addEventListener("click", () => document.getElementById("assignmentForm").reset());
    document.getElementById("assignmentForm").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const body = Object.fromEntries(new FormData(form));
      body.sectionId = Number(body.sectionId);
      body.courseId = Number(body.courseId);
      const saved = await persistAndRefresh(
        () => api("/api/section-courses", { method: "POST", body: JSON.stringify(body) }),
        loadAssignments,
        "assignmentTable",
        "Course assigned to section.",
        event.submitter
      );
      if (saved) form.classList.add("hidden");
    });
  }
  document.getElementById("assignmentSearch").addEventListener("input", () => loadWithFeedback(loadAssignments, "assignmentTable"));
  await loadWithFeedback(loadAssignments, "assignmentTable");
}

async function loadAssignments() {
  const search = document.getElementById("assignmentSearch").value;
  const rows = await api(`/api/section-courses?search=${encodeURIComponent(search)}`);
  document.getElementById("assignmentTable").innerHTML = table(["Section", "Course Code", "Course Name", "Actions"], rows.map(row =>
    `<tr><td>${escapeHtml(row.section_name)}</td><td>${escapeHtml(row.course_code)}</td><td>${escapeHtml(row.course_name)}</td><td>${state.user.role === "ADMIN" ? `<button class="icon-button danger" data-delete="${row.id}">Remove</button>` : "-"}</td></tr>`
  ));
  document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Remove this course assignment?")) return;
    await persistAndRefresh(
      () => api(`/api/section-courses/${button.dataset.delete}`, { method: "DELETE", body: "{}" }),
      loadAssignments,
      "assignmentTable",
      "Course assignment removed.",
      button
    );
  }));
}

async function renderAttendance() {
  const sections = await api("/api/sections");
  const today = new Date().toISOString().slice(0, 10);
  const content = document.getElementById("content");
  content.innerHTML = `<div class="panel"><div class="panel-header"><h2>Record Daily Attendance</h2></div>
    <div class="panel-header"><div class="toolbar">
      ${field("Section", "attendanceSection", "text", sections[0]?.id || "", true, sections.map(s => ({ value: s.id, label: s.section_name })))}
      ${field("Course", "attendanceCourse", "text", "", false, [{ value: "", label: "General / Not applicable" }])}
      ${field("Date", "attendanceDate", "date", today)}
      <button id="loadAttendance" class="secondary">Load Students</button>
    </div></div><div id="attendanceNotice" class="panel-header"></div><div id="attendanceTable"></div></div>`;
  document.getElementById("loadAttendance").addEventListener("click", () =>
    loadWithFeedback(loadAttendanceRoster, "attendanceTable"));
  document.querySelector('[name="attendanceSection"]').addEventListener("change", async () => {
    const loaded = await loadWithFeedback(loadAttendanceCourses, "attendanceTable");
    if (loaded) await loadWithFeedback(loadAttendanceRoster, "attendanceTable");
  });
  document.querySelector('[name="attendanceDate"]').addEventListener("change", () =>
    loadWithFeedback(loadAttendanceRoster, "attendanceTable"));
  const coursesLoaded = await loadWithFeedback(loadAttendanceCourses, "attendanceTable");
  if (coursesLoaded) await loadWithFeedback(loadAttendanceRoster, "attendanceTable");
}

async function loadAttendanceCourses() {
  const sectionId = document.querySelector('[name="attendanceSection"]').value;
  const select = document.querySelector('[name="attendanceCourse"]');
  select.innerHTML = '<option value="">General / Not applicable</option>';
  if (!sectionId) return;
  const courses = await api(`/api/sections/${sectionId}/courses`);
  select.innerHTML += courses.map(course =>
    `<option value="${course.id}">${escapeHtml(course.course_code)} - ${escapeHtml(course.course_name)}</option>`
  ).join("");
}

async function loadAttendanceRoster() {
  const sectionId = document.querySelector('[name="attendanceSection"]').value;
  const date = document.querySelector('[name="attendanceDate"]').value;
  if (!sectionId || !date) {
    document.getElementById("attendanceNotice").innerHTML = "";
    document.getElementById("attendanceTable").innerHTML = '<p class="empty">Select a section and date to load attendance.</p>';
    return;
  }
  if (!ensureAttendanceAccess(sectionId)) {
    document.getElementById("attendanceTable").innerHTML = '<p class="empty">You are not assigned to this section.</p>';
    return;
  }
  const [students, existing] = await Promise.all([
    api(`/api/students?sectionId=${sectionId}&status=Active`),
    api(`/api/attendance?sectionId=${sectionId}&date=${encodeURIComponent(date)}`)
  ]);
  const statusMap = new Map(existing.map(row => [row.student_id, row]));
  document.getElementById("attendanceNotice").innerHTML = existing.length
    ? '<span class="status Late">Attendance already exists for this date. Saving changes updates matching student records without creating duplicates.</span>'
    : '<span class="status Present">No attendance recorded for this date</span>';
  if (!students.length) {
    document.getElementById("attendanceTable").innerHTML = '<p class="empty">No students are enrolled in this section.</p>';
    return;
  }
  document.getElementById("attendanceTable").innerHTML = `<div class="table-wrap"><table><thead><tr><th>Student Number</th><th>Student Name</th><th>Attendance Status</th><th>Remarks</th></tr></thead><tbody>${students.map(student =>
    `<tr><td>${escapeHtml(student.student_no)}</td><td>${escapeHtml([student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "))}</td><td><select class="attendance-status" data-student="${student.id}">
      ${["Present", "Absent", "Late", "Excused"].map(status => `<option ${statusMap.get(student.id)?.status === status ? "selected" : ""}>${status}</option>`).join("")}
    </select></td><td><input class="attendance-remarks" value="${escapeHtml(statusMap.get(student.id)?.remarks || "")}" aria-label="Remarks for ${escapeHtml(student.student_no)}"></td></tr>`
  ).join("")}</tbody></table></div><div class="form-actions" style="padding:18px"><button id="saveAttendance" class="primary">Save Attendance</button></div>`;
  document.getElementById("saveAttendance").addEventListener("click", event => saveAttendance(event.currentTarget));
}

function ensureAttendanceAccess(sectionId) {
  if (state.user.role === "ADMIN") return true;
  return state.user.teacherId ? true : false;
}

async function saveAttendance(button) {
  const sectionId = Number(document.querySelector('[name="attendanceSection"]').value);
  const courseId = document.querySelector('[name="attendanceCourse"]').value ? Number(document.querySelector('[name="attendanceCourse"]').value) : null;
  const date = document.querySelector('[name="attendanceDate"]').value;
  const records = [...document.querySelectorAll(".attendance-status")].map(select => {
    const row = select.closest("tr");
    return {
      studentId: Number(select.dataset.student),
      status: select.value,
      remarks: row.querySelector(".attendance-remarks").value
    };
  });
  if (!confirm(`Save attendance for ${records.length} student(s) on ${date}?`)) return;
  button.disabled = true;
  try {
    const result = await api("/api/attendance", { method: "POST", body: JSON.stringify({ sectionId, courseId, date, records }) });
    const refreshed = await loadWithFeedback(loadAttendanceRoster, "attendanceTable");
    const message = `${result.created} new attendance record(s) saved; ${result.updated} existing record(s) updated.`;
    toast(refreshed ? message : `${message} The database saved the changes, but attendance could not be refreshed.`);
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function renderReports() {
  const [sections, students] = await Promise.all([api("/api/sections"), api("/api/students")]);
  const content = document.getElementById("content");
  content.innerHTML = `<div class="panel"><div class="panel-header"><h2>Attendance Reports</h2><button id="printReport" class="secondary">Print Report</button></div>
    <div class="panel-header"><div class="toolbar">
      ${field("Section", "reportSection", "text", "", false, [{ value: "", label: "All Sections" }, ...sections.map(s => ({ value: s.id, label: s.section_name }))])}
      ${field("Student", "reportStudent", "text", "", false, [{ value: "", label: "All Students" }, ...students.map(s => ({ value: s.id, label: s.student_no + " - " + s.first_name + " " + s.last_name }))])}
      ${field("From", "reportFrom", "date", "", false)}
      ${field("To", "reportTo", "date", "", false)}
      <button id="runReport" class="primary">Generate</button>
    </div></div><div id="reportSummary" class="cards" style="padding:18px"></div><div id="reportTable"></div></div>`;
  document.getElementById("runReport").addEventListener("click", () =>
    loadWithFeedback(loadReport, "reportTable"));
  document.getElementById("printReport").addEventListener("click", () => window.print());
  await loadWithFeedback(loadReport, "reportTable");
}

async function loadReport() {
  const params = new URLSearchParams();
  const section = document.querySelector('[name="reportSection"]').value;
  const student = document.querySelector('[name="reportStudent"]').value;
  const from = document.querySelector('[name="reportFrom"]').value;
  const to = document.querySelector('[name="reportTo"]').value;
  if (section) params.set("sectionId", section);
  if (student) params.set("studentId", student);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  let data;
  try {
    data = await api(`/api/reports/attendance?${params}`);
  } catch (error) {
    document.getElementById("reportSummary").innerHTML = "";
    throw error;
  }
  document.getElementById("reportSummary").innerHTML = [
    ["total", "Total"], ["Present", "Present"], ["Absent", "Absent"], ["Late", "Late"], ["Excused", "Excused"], ["percentage", "Attendance %"]
  ].map(([key, label]) => `<div class="card"><span class="card-label">${label}</span><strong class="card-value">${data.summary[key]}${key === "percentage" ? "%" : ""}</strong></div>`).join("");
  document.getElementById("reportTable").innerHTML = table(["Date", "Student No.", "Student", "Section", "Status", "Remarks"], data.rows.map(row =>
    `<tr><td>${escapeHtml(row.attendance_date)}</td><td>${escapeHtml(row.student_no)}</td><td>${escapeHtml([row.first_name, row.middle_name, row.last_name].filter(Boolean).join(" "))}</td><td>${escapeHtml(row.section_name)}</td><td><span class="status ${row.status}">${row.status}</span></td><td>${escapeHtml(row.remarks)}</td></tr>`
  ));
}

async function renderUsers() {
  if (state.user.role !== "ADMIN") return navigate("dashboard");
  const [users, teachers] = await Promise.all([api("/api/users"), api("/api/teachers")]);
  const content = document.getElementById("content");
  content.innerHTML = `<div class="panel"><div class="panel-header"><h2>User Accounts</h2><button id="userAdd" class="primary">Add User</button></div>
    <form id="userForm" class="form-grid hidden">
      ${field("Username", "username")} ${field("Password", "password", "password")}
      ${field("Role", "role", "text", "TEACHER", true, [{ value: "ADMIN", label: "Administrator" }, { value: "TEACHER", label: "Teacher" }])}
      ${field("Teacher", "teacherId", "text", "", false, [{ value: "", label: "No teacher (administrator)" }, ...teachers.map(t => ({ value: t.id, label: t.first_name + " " + t.last_name }))])}
      <div class="form-actions"><button type="button" id="userClear" class="secondary">Clear</button><button class="primary">Save User</button></div>
    </form><div id="userTable"></div></div>`;
  document.getElementById("userAdd").addEventListener("click", () => document.getElementById("userForm").classList.remove("hidden"));
  document.getElementById("userClear").addEventListener("click", () => document.getElementById("userForm").reset());
  document.getElementById("userForm").addEventListener("submit", async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    body.teacherId = body.teacherId ? Number(body.teacherId) : null;
    await persistAndRefresh(
      () => api("/api/users", { method: "POST", body: JSON.stringify(body) }),
      renderUsers,
      "content",
      "User account created.",
      event.submitter
    );
  });
  document.getElementById("userTable").innerHTML = table(["Username", "Role", "Teacher", "Actions"], users.map(row =>
    `<tr><td>${escapeHtml(row.username)}</td><td>${escapeHtml(row.role)}</td><td>${escapeHtml(row.teacher_name || "-")}</td><td>
      <button class="icon-button" data-password="${row.id}">Reset Password</button>
      ${row.id !== state.user.id ? `<button class="icon-button danger" data-delete="${row.id}">Delete</button>` : ""}
    </td></tr>`
  ));
  document.querySelectorAll("[data-password]").forEach(button => button.addEventListener("click", async () => {
    const password = prompt("Enter a new password (at least 8 characters):");
    if (!password) return;
    await persistAndRefresh(
      () => api(`/api/users/${button.dataset.password}/password`, { method: "PUT", body: JSON.stringify({ password }) }),
      renderUsers,
      "content",
      "Password reset."
    );
  }));
  document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Delete this user?")) return;
    await persistAndRefresh(
      () => api(`/api/users/${button.dataset.delete}`, { method: "DELETE", body: "{}" }),
      renderUsers,
      "content",
      "User deleted.",
      button
    );
  }));
}

boot();
