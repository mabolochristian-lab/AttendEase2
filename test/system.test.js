const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

const port = 3101;
const base = `http://127.0.0.1:${port}`;
let server;
let testDirectory;

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(`${base}/api/me`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Test server did not start.");
}

async function login(username, password) {
  const response = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, "Login should set a session cookie.");
  const cookie = setCookie.split(";")[0];
  return { response, cookie };
}

test.before(async () => {
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "student-system-test-"));
  server = spawn(process.execPath, ["server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DB_FILE: path.join(testDirectory, "school.db"),
      SESSION_SECRET: "test-session-secret",
      ADMIN_SETUP_KEY: "test-admin-setup-secret"
    },
    stdio: "ignore"
  });
  await waitForServer();
  const invalidSetup = await fetch(`${base}/api/setup/admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      setupKey: "wrong-setup-key",
      username: "admin",
      password: "admin123"
    })
  });
  if (invalidSetup.status !== 403) throw new Error("Invalid administrator setup key was not rejected.");

  const setup = await fetch(`${base}/api/setup/admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      setupKey: "test-admin-setup-secret",
      username: "admin",
      password: "admin123"
    })
  });
  if (setup.status !== 201) throw new Error("Test administrator setup failed.");
});

test.after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise(resolve => server.once("exit", resolve));
    server.kill();
    await exited;
  }
  if (testDirectory) fs.rmSync(testDirectory, { recursive: true, force: true });
});

test("valid administrator login and dashboard", async () => {
  const { response, cookie } = await login("admin", "admin123");
  assert.equal(response.status, 200);
  const dashboard = await fetch(`${base}/api/dashboard`, { headers: { Cookie: cookie } });
  assert.equal(dashboard.status, 200);
  const data = await dashboard.json();
  assert.equal(data.students, 10);
  assert.equal(data.sections, 6);
  const students = await fetch(`${base}/api/students?status=Active`, { headers: { Cookie: cookie } });
  const activeStudents = await students.json();
  assert.equal(activeStudents.length, 10);
  assert.ok(activeStudents.some(student => student.id === 1));
  const byStudentId = await fetch(`${base}/api/students?search=10&status=Active`, { headers: { Cookie: cookie } });
  assert.ok((await byStudentId.json()).some(student => student.id === 10));
});

test("invalid login is rejected", async () => {
  const response = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "wrong-password" })
  });
  assert.equal(response.status, 401);
});

test("administrator setup is protected and one-time", async () => {
  const status = await fetch(`${base}/api/setup/status`);
  assert.deepEqual(await status.json(), { available: false });

  const repeat = await fetch(`${base}/api/setup/admin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      setupKey: "test-admin-setup-secret",
      username: "another-admin",
      password: "securepass123"
    })
  });
  assert.equal(repeat.status, 409);

});

test("teacher can register an account and immediately sign in", async () => {
  const registration = await fetch(`${base}/api/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      employeeNo: "QA-REGISTER-1",
      firstName: "Registered",
      lastName: "Teacher",
      email: "registered.teacher@example.edu",
      username: "qa-registered-teacher",
      password: "securepass123"
    })
  });
  assert.equal(registration.status, 201);
  const { user } = await registration.json();
  assert.equal(user.role, "TEACHER");
  assert.ok(user.teacherId);

  const cookie = registration.headers.get("set-cookie").split(";")[0];
  const me = await fetch(`${base}/api/me`, { headers: { Cookie: cookie } });
  assert.equal((await me.json()).user.username, "qa-registered-teacher");

  const dashboard = await fetch(`${base}/api/dashboard`, { headers: { Cookie: cookie } });
  assert.equal(dashboard.status, 200);
  assert.equal((await dashboard.json()).students, 0);

  const directory = await fetch(`${base}/api/teachers`, { headers: { Cookie: cookie } });
  assert.equal(directory.status, 200);
  assert.ok((await directory.json()).some(teacher => teacher.employee_no === "T-001"));

  const invalidPassword = await fetch(`${base}/api/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      employeeNo: "QA-REGISTER-2",
      firstName: "Invalid",
      lastName: "Password",
      email: "invalid.password@example.edu",
      username: "qa-invalid-password",
      password: "short"
    })
  });
  assert.equal(invalidPassword.status, 400);

  const duplicate = await fetch(`${base}/api/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      employeeNo: "QA-REGISTER-2",
      firstName: "Duplicate",
      lastName: "Account",
      email: "duplicate@example.edu",
      username: "qa-registered-teacher",
      password: "securepass123"
    })
  });
  assert.equal(duplicate.status, 409);

  const { cookie: adminCookie } = await login("admin", "admin123");
  const sectionResponse = await fetch(`${base}/api/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      section_name: "QA Registered Teacher Section",
      grade_level: "Grade 10",
      teacher_id: user.teacherId
    })
  });
  assert.equal(sectionResponse.status, 201);
  const section = await sectionResponse.json();
  const teacherSections = await fetch(`${base}/api/sections`, { headers: { Cookie: cookie } });
  assert.deepEqual((await teacherSections.json()).map(row => row.id), [section.id]);

  const removeSection = await fetch(`${base}/api/sections/${section.id}`, {
    method: "DELETE",
    headers: { Cookie: adminCookie }
  });
  assert.equal(removeSection.status, 200);
});

test("teacher cannot access administrator student creation", async () => {
  const { cookie } = await login("teacher1", "teacher123");
  const response = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-TEST-DENIED",
      firstName: "Test",
      lastName: "Denied",
      sectionId: 1,
      status: "Active"
    })
  });
  assert.equal(response.status, 403);
});

test("teacher can view the teacher directory but cannot modify teacher records", async () => {
  const { cookie } = await login("teacher1", "teacher123");
  const response = await fetch(`${base}/api/teachers`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const teachers = await response.json();
  assert.ok(teachers.some(teacher => teacher.employee_no === "T-001"));

  const create = await fetch(`${base}/api/teachers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      employee_no: "TEACHER-UNAUTHORIZED",
      first_name: "Unauthorized",
      last_name: "Change",
      email: "unauthorized@example.edu"
    })
  });
  assert.equal(create.status, 403);
});

test("teacher can only view courses assigned to their sections", async () => {
  const { cookie } = await login("teacher1", "teacher123");
  const ownCourses = await fetch(`${base}/api/sections/1/courses`, { headers: { Cookie: cookie } });
  const otherCourses = await fetch(`${base}/api/sections/2/courses`, { headers: { Cookie: cookie } });
  assert.equal(ownCourses.status, 200);
  assert.equal(otherCourses.status, 403);
});

test("attendance requires authentication and teachers cannot submit for another section", async () => {
  const unauthenticated = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sectionId: 1,
      date: "2001-02-10",
      records: [{ studentId: 1, status: "Present" }]
    })
  });
  assert.equal(unauthenticated.status, 401);

  const { cookie } = await login("teacher1", "teacher123");
  const unauthorized = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 2,
      date: "2001-02-10",
      records: [{ studentId: 2, status: "Present" }]
    })
  });
  assert.equal(unauthorized.status, 403);

  const { cookie: adminCookie } = await login("admin", "admin123");
  const history = await fetch(`${base}/api/attendance?date=2001-02-10`, {
    headers: { Cookie: adminCookie }
  });
  assert.deepEqual(await history.json(), []);
});

test("report endpoint calculates attendance summary", async () => {
  const { cookie } = await login("admin", "admin123");
  const response = await fetch(`${base}/api/reports/attendance`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(typeof data.summary.total, "number");
  assert.equal(typeof data.summary.percentage, "number");
});

test("attendance save is transactional and updates without duplication", async () => {
  const { cookie } = await login("admin", "admin123");
  const date = new Date().toISOString().slice(0, 10);
  const before = await fetch(`${base}/api/attendance?date=${date}`, { headers: { Cookie: cookie } });
  const beforeRows = await before.json();
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date,
      records: [{ studentId: 1, status: "Excused" }]
    })
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.created, 0);
  assert.equal(result.updated, 1);
  const after = await fetch(`${base}/api/attendance?date=${date}`, { headers: { Cookie: cookie } });
  const afterRows = await after.json();
  assert.equal(afterRows.length, beforeRows.length);
});

test("attendance creates a new database record and returns it in history", async () => {
  const { cookie } = await login("admin", "admin123");
  const date = "2001-02-08";
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date,
      courseId: 1,
      records: [{ studentId: 1, status: "Present" }]
    })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { created: 1, updated: 0 });

  const history = await fetch(`${base}/api/attendance?sectionId=1&date=${date}`, { headers: { Cookie: cookie } });
  const rows = await history.json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "Present");
  assert.equal(rows[0].course_id, 1);
});

test("attendance rejects a course that is not assigned to the section", async () => {
  const { cookie } = await login("admin", "admin123");
  const studentResponse = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-UNASSIGNED-COURSE",
      firstName: "Course",
      lastName: "Test",
      sectionId: 5
    })
  });
  assert.equal(studentResponse.status, 201);
  const student = await studentResponse.json();
  const date = "2001-02-09";
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 5,
      courseId: 4,
      date,
      records: [{ studentId: student.id, status: "Present" }]
    })
  });
  assert.equal(response.status, 400);

  const history = await fetch(`${base}/api/attendance?date=${date}`, { headers: { Cookie: cookie } });
  assert.deepEqual(await history.json(), []);
  const removeStudent = await fetch(`${base}/api/students/${student.id}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal(removeStudent.status, 200);
});

test("missing required student fields are rejected", async () => {
  const { cookie } = await login("admin", "admin123");
  const response = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ firstName: "Missing", lastName: "Fields" })
  });
  assert.equal(response.status, 400);
});

test("teacher dashboard excludes other sections", async () => {
  const { cookie } = await login("teacher1", "teacher123");
  const response = await fetch(`${base}/api/dashboard`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(data.students > 0);
  assert.ok(data.students < 25);
});

test("section requires an assigned teacher", async () => {
  const { cookie } = await login("admin", "admin123");
  const response = await fetch(`${base}/api/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ section_name: "Unassigned", grade_level: "Grade 10" })
  });
  assert.equal(response.status, 400);
});

test("invalid calendar dates are rejected for attendance", async () => {
  const { cookie } = await login("admin", "admin123");
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date: "2026-02-30",
      records: [{ studentId: 1, status: "Present" }]
    })
  });
  assert.equal(response.status, 400);
});

test("invalid attendance statuses are rejected", async () => {
  const { cookie } = await login("admin", "admin123");
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date: "2001-02-05",
      records: [{ studentId: 1, status: "Unknown" }]
    })
  });
  assert.equal(response.status, 400);
});

test("attendance batches roll back if a student is from another section", async () => {
  const { cookie } = await login("admin", "admin123");
  const studentResponse = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-OTHER-SECTION",
      firstName: "Other",
      lastName: "Section",
      sectionId: 5
    })
  });
  assert.equal(studentResponse.status, 201);
  const otherStudent = await studentResponse.json();
  const date = "2001-02-03";
  const response = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date,
      records: [
        { studentId: 1, status: "Present" },
        { studentId: otherStudent.id, status: "Absent" }
      ]
    })
  });
  assert.equal(response.status, 400);
  const check = await fetch(`${base}/api/attendance?date=${date}`, { headers: { Cookie: cookie } });
  assert.deepEqual(await check.json(), []);
  const removeStudent = await fetch(`${base}/api/students/${otherStudent.id}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal(removeStudent.status, 200);
});

test("attendance rejects missing and repeated students in a batch", async () => {
  const { cookie } = await login("admin", "admin123");
  const missingStudent = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date: "2001-02-06",
      records: [{ studentId: 99999, status: "Present" }]
    })
  });
  assert.equal(missingStudent.status, 404);

  const duplicateStudent = await fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date: "2001-02-07",
      records: [
        { studentId: 1, status: "Present" },
        { studentId: 1, status: "Absent" }
      ]
    })
  });
  assert.equal(duplicateStudent.status, 400);
});

test("SQLite constraints enforce required section teachers and matching attendance sections", () => {
  const db = new Database(path.join(testDirectory, "school.db"));
  db.pragma("foreign_keys = ON");
  assert.throws(() => db.prepare(
    "INSERT INTO sections (section_name, grade_level, teacher_id) VALUES (?, ?, ?)"
  ).run("Unassigned", "Grade 10", null), /NOT NULL|assigned teacher/);
  assert.throws(() => db.prepare(
    "INSERT INTO attendance (student_id, section_id, attendance_date, status, recorded_by) VALUES (?, ?, ?, ?, ?)"
  ).run(1, 2, "2001-02-04", "Present", 1), /Attendance section must match/);
  const insertAttendance = db.prepare(
    "INSERT INTO attendance (student_id, section_id, attendance_date, status, recorded_by) VALUES (?, ?, ?, ?, ?)"
  );
  insertAttendance.run(1, 1, "2001-02-04", "Present", 1);
  assert.throws(() => insertAttendance.run(1, 1, "2001-02-04", "Absent", 1), /UNIQUE constraint failed/);
  assert.throws(() => insertAttendance.run(1, 1, "2001-02-05", "Unknown", 1), /CHECK constraint failed/);
  assert.throws(() => insertAttendance.run(1, 1, "2026-02-30", "Present", 1), /Attendance date|CHECK constraint/);
  db.close();
});

test("student registration checks duplicate IDs and section existence", async () => {
  const { cookie } = await login("admin", "admin123");
  const duplicate = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-0001",
      firstName: "Duplicate",
      lastName: "Student",
      sectionId: 1
    })
  });
  assert.equal(duplicate.status, 409);

  const missingSection = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-NEW-SECTION",
      firstName: "New",
      lastName: "Student",
      sectionId: 99999
    })
  });
  assert.equal(missingSection.status, 404);
});

test("student creation, update, listing, and deletion use persisted records", async () => {
  const { cookie } = await login("admin", "admin123");
  const create = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-CRUD",
      firstName: "Record",
      lastName: "Test",
      sectionId: 1
    })
  });
  assert.equal(create.status, 201);
  const student = await create.json();

  const list = await fetch(`${base}/api/students?search=S-QA-CRUD`, { headers: { Cookie: cookie } });
  assert.equal((await list.json()).length, 1);

  const update = await fetch(`${base}/api/students/${student.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-CRUD",
      firstName: "Updated",
      lastName: "Test",
      sectionId: 1,
      status: "Inactive"
    })
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).status, "Inactive");

  const activeList = await fetch(`${base}/api/students?search=S-QA-CRUD&status=Active`, { headers: { Cookie: cookie } });
  assert.deepEqual(await activeList.json(), []);
  const inactiveList = await fetch(`${base}/api/students?search=S-QA-CRUD&status=Inactive`, { headers: { Cookie: cookie } });
  assert.equal((await inactiveList.json()).length, 1);

  const remove = await fetch(`${base}/api/students/${student.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(remove.status, 200);
});

test("student profile fields are validated, persisted, and searchable", async () => {
  const { cookie } = await login("admin", "admin123");
  const create = await fetch(`${base}/api/students`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-PROFILE",
      firstName: "Ada",
      middleName: "Lovelace",
      lastName: "Byron",
      gender: "Female",
      course: "Computer Science",
      yearLevel: "Year 2",
      email: "ada@example.edu",
      contactNumber: "555-0100",
      address: "QA-Daypay",
      sectionId: 1
    })
  });
  assert.equal(create.status, 201);
  const student = await create.json();
  assert.equal(student.middle_name, "Lovelace");
  assert.equal(student.address, "QA-Daypay");
  assert.equal(student.updated_at, student.created_at);

  const list = await fetch(`${base}/api/students?search=QA-Daypay`, { headers: { Cookie: cookie } });
  assert.equal((await list.json()).length, 1);

  const update = await fetch(`${base}/api/students/${student.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-PROFILE",
      firstName: "Ada",
      middleName: "Augusta",
      lastName: "Byron",
      gender: "Female",
      course: "Software Engineering",
      yearLevel: "Year 3",
      email: "ada@example.edu",
      contactNumber: "555-0101",
      address: "QA-Torrijos",
      sectionId: 1
    })
  });
  assert.equal(update.status, 200);
  const updated = await update.json();
  assert.equal(updated.middle_name, "Augusta");
  assert.equal(updated.course, "Software Engineering");
  assert.equal(updated.address, "QA-Torrijos");
  assert.ok(updated.updated_at >= student.updated_at);

  const invalid = await fetch(`${base}/api/students/${student.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      studentNo: "S-QA-PROFILE",
      firstName: "Ada",
      lastName: "Byron",
      sectionId: 1,
      address: { unexpected: "object" }
    })
  });
  assert.equal(invalid.status, 400);

  const remove = await fetch(`${base}/api/students/${student.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(remove.status, 200);
});

test("attendance remarks persist in history and reports without duplicate dates", async () => {
  const { cookie } = await login("admin", "admin123");
  const date = "2001-02-11";
  const save = async (remarks) => fetch(`${base}/api/attendance`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      sectionId: 1,
      date,
      records: [{ studentId: 1, status: "Late", remarks }]
    })
  });

  const created = await save("Arrived after the bell");
  assert.deepEqual(await created.json(), { created: 1, updated: 0 });
  const updated = await save("Provided a transit delay note");
  assert.deepEqual(await updated.json(), { created: 0, updated: 1 });

  const history = await fetch(`${base}/api/attendance?sectionId=1&date=${date}`, { headers: { Cookie: cookie } });
  const rows = await history.json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].remarks, "Provided a transit delay note");

  const report = await fetch(`${base}/api/reports/attendance?from=${date}&to=${date}`, { headers: { Cookie: cookie } });
  const reportData = await report.json();
  assert.equal(reportData.rows.length, 1);
  assert.equal(reportData.rows[0].remarks, "Provided a transit delay note");
});

test("teacher CRUD validates, checks duplicates, and persists updates", async () => {
  const { cookie } = await login("admin", "admin123");
  const create = await fetch(`${base}/api/teachers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      employee_no: "QA-TEACHER-1",
      first_name: "Test",
      last_name: "Teacher",
      email: "qa.teacher@school.edu",
      contact_no: "09123456789",
      department: ""
    })
  });
  assert.equal(create.status, 201);
  const teacher = await create.json();
  assert.equal(teacher.contact_no, "09123456789");

  const duplicate = await fetch(`${base}/api/teachers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      employee_no: "QA-TEACHER-1",
      first_name: "Duplicate",
      last_name: "Teacher",
      email: "duplicate@school.edu"
    })
  });
  assert.equal(duplicate.status, 409);

  const update = await fetch(`${base}/api/teachers/${teacher.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      employee_no: "QA-TEACHER-1",
      first_name: "Updated",
      last_name: "Teacher",
      email: "qa.teacher@school.edu",
      contact_no: "09876543210",
      department: "Testing"
    })
  });
  assert.equal(update.status, 200);
  const updatedTeacher = await update.json();
  assert.equal(updatedTeacher.department, "Testing");
  assert.equal(updatedTeacher.contact_no, "09876543210");

  const remove = await fetch(`${base}/api/teachers/${teacher.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(remove.status, 200);
});

test("duplicate section names are allowed while duplicate course assignments are rejected", async () => {
  const { cookie } = await login("admin", "admin123");
  const sectionList = await fetch(`${base}/api/sections`, { headers: { Cookie: cookie } });
  assert.equal(sectionList.status, 200);
  const existingSections = (await sectionList.json())
    .filter(row => row.section_name === "BSIT 3A")
    .map(row => row.id)
    .sort((a, b) => a - b);
  assert.deepEqual(existingSections, [1]);
  const keeperCourses = await fetch(`${base}/api/sections/1/courses`, { headers: { Cookie: cookie } });
  assert.equal(keeperCourses.status, 200);
  assert.equal((await keeperCourses.json()).length, 5);

  const section = await fetch(`${base}/api/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ section_name: "QA Section", grade_level: "Grade 10", teacher_id: 1 })
  });
  assert.equal(section.status, 201);
  const createdSection = await section.json();

  const duplicateSection = await fetch(`${base}/api/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ section_name: "BSIT 3A", grade_level: "3rd Year", teacher_id: 1 })
  });
  assert.equal(duplicateSection.status, 201);
  const duplicateSectionRecord = await duplicateSection.json();
  assert.notEqual(duplicateSectionRecord.id, 1);

  const update = await fetch(`${base}/api/sections/${createdSection.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ section_name: "BSIT 3A", grade_level: "3rd Year", teacher_id: 1 })
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).section_name, "BSIT 3A");
  const updatedSearch = await fetch(`${base}/api/sections?search=BSIT%203A`, { headers: { Cookie: cookie } });
  assert.ok((await updatedSearch.json()).some(row => row.id === createdSection.id));

  const assignment = await fetch(`${base}/api/section-courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ sectionId: 1, courseId: 1 })
  });
  assert.equal(assignment.status, 409);

  const cleanup = await fetch(`${base}/api/sections/${createdSection.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(cleanup.status, 200);
  const duplicateCleanup = await fetch(`${base}/api/sections/${duplicateSectionRecord.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(duplicateCleanup.status, 200);
});

test("section-course assignment is saved, listed, and removed", async () => {
  const { cookie } = await login("admin", "admin123");
  const sectionResponse = await fetch(`${base}/api/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ section_name: "QA Assignment Section", grade_level: "Grade 10", teacher_id: 1 })
  });
  assert.equal(sectionResponse.status, 201);
  const section = await sectionResponse.json();

  const assignmentResponse = await fetch(`${base}/api/section-courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ sectionId: section.id, courseId: 1 })
  });
  assert.equal(assignmentResponse.status, 201);
  const assignment = await assignmentResponse.json();

  const list = await fetch(`${base}/api/section-courses?search=QA%20Assignment%20Section`, { headers: { Cookie: cookie } });
  assert.equal((await list.json()).length, 1);

  const removeAssignment = await fetch(`${base}/api/section-courses/${assignment.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(removeAssignment.status, 200);
  await fetch(`${base}/api/sections/${section.id}`, { method: "DELETE", headers: { Cookie: cookie } });
});

test("course creation reports duplicates and invalid course data", async () => {
  const { cookie } = await login("admin", "admin123");
  const invalid = await fetch(`${base}/api/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ course_code: "QA-COURSE", course_name: "   " })
  });
  assert.equal(invalid.status, 400);

  const duplicate = await fetch(`${base}/api/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ course_code: "SCI101", course_name: "Duplicate Science" })
  });
  assert.equal(duplicate.status, 409);

  const create = await fetch(`${base}/api/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ course_code: "QA-COURSE", course_name: "Quality Assurance" })
  });
  assert.equal(create.status, 201);
  const course = await create.json();

  const update = await fetch(`${base}/api/courses/${course.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ course_code: "QA-COURSE", course_name: "Updated Quality Assurance" })
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).course_name, "Updated Quality Assurance");

  const remove = await fetch(`${base}/api/courses/${course.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(remove.status, 200);
});

test("user accounts validate, persist, reset passwords, and delete", async () => {
  const { cookie } = await login("admin", "admin123");
  const create = await fetch(`${base}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ username: "qa-user", password: "initial123", role: "TEACHER", teacherId: 1 })
  });
  assert.equal(create.status, 201);
  const user = await create.json();

  const duplicate = await fetch(`${base}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ username: "qa-user", password: "initial123", role: "TEACHER", teacherId: 1 })
  });
  assert.equal(duplicate.status, 409);

  const reset = await fetch(`${base}/api/users/${user.id}/password`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ password: "updated123" })
  });
  assert.equal(reset.status, 200);
  assert.equal((await login("qa-user", "updated123")).response.status, 200);

  const remove = await fetch(`${base}/api/users/${user.id}`, {
    method: "DELETE",
    headers: { Cookie: cookie }
  });
  assert.equal(remove.status, 200);
});
