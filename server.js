const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const DB_DIR = path.join(__dirname, "database");
const DB_FILE = process.env.DB_FILE || path.join(DB_DIR, "school.db");

fs.mkdirSync(DB_DIR, { recursive: true });
const db = new Database(DB_FILE);
db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");
db.exec(fs.readFileSync(path.join(DB_DIR, "schema.sql"), "utf8"));

function migrateSectionNameDuplicates() {
  const hasUniqueSectionName = db.pragma("index_list(sections)").some(index => {
    if (!index.unique) return false;
    const columns = db.pragma(`index_info(${JSON.stringify(index.name)})`);
    return columns.length === 1 && columns[0].name === "section_name";
  });
  if (!hasUniqueSectionName) return;

  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.exec(`
        DROP VIEW IF EXISTS view_student_sections;
        DROP VIEW IF EXISTS view_teacher_sections;
        DROP VIEW IF EXISTS view_section_courses;
        CREATE TABLE sections_replacement (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          section_name TEXT NOT NULL,
          grade_level TEXT NOT NULL,
          teacher_id INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );
        INSERT INTO sections_replacement (id, section_name, grade_level, teacher_id, created_at)
        SELECT id, section_name, grade_level, teacher_id, created_at FROM sections;
        DROP TABLE sections;
        ALTER TABLE sections_replacement RENAME TO sections;
      `);
    })();
  } finally {
    db.pragma("foreign_keys = ON");
  }

  db.exec(`
    CREATE TRIGGER IF NOT EXISTS sections_teacher_required_insert
    BEFORE INSERT ON sections
    WHEN NEW.teacher_id IS NULL
    BEGIN
      SELECT RAISE(ABORT, 'Every section must have an assigned teacher.');
    END;

    CREATE TRIGGER IF NOT EXISTS sections_teacher_required_update
    BEFORE UPDATE OF teacher_id ON sections
    WHEN NEW.teacher_id IS NULL
    BEGIN
      SELECT RAISE(ABORT, 'Every section must have an assigned teacher.');
    END;
  `);
  db.exec(`
    CREATE VIEW IF NOT EXISTS view_student_sections AS
    SELECT s.id AS student_id, s.student_no, s.first_name, s.last_name,
           sec.id AS section_id, sec.section_name, sec.grade_level
    FROM students s
    JOIN sections sec ON sec.id = s.section_id;

    CREATE VIEW IF NOT EXISTS view_teacher_sections AS
    SELECT t.id AS teacher_id, t.employee_no, t.first_name, t.last_name,
           sec.id AS section_id, sec.section_name, sec.grade_level
    FROM teachers t
    JOIN sections sec ON sec.teacher_id = t.id;

    CREATE VIEW IF NOT EXISTS view_section_courses AS
    SELECT sec.id AS section_id, sec.section_name,
           c.id AS course_id, c.course_code, c.course_name
    FROM section_courses sc
    JOIN sections sec ON sec.id = sc.section_id
    JOIN courses c ON c.id = sc.course_id;
  `);
  const violations = db.pragma("foreign_key_check");
  if (violations.length) throw new Error(`Section migration caused foreign key violations: ${JSON.stringify(violations)}`);
}
migrateSectionNameDuplicates();

function migrateStudentAttendanceFields() {
  const studentColumns = new Set(db.pragma("table_info(students)").map(column => column.name));
  const attendanceColumns = new Set(db.pragma("table_info(attendance)").map(column => column.name));
  const studentAdditions = [
    ["middle_name", "TEXT"],
    ["gender", "TEXT"],
    ["course", "TEXT"],
    ["year_level", "TEXT"],
    ["contact_number", "TEXT"],
    ["address", "TEXT"],
    ["updated_at", "TEXT"]
  ];
  for (const [name, type] of studentAdditions) {
    if (!studentColumns.has(name)) db.exec(`ALTER TABLE students ADD COLUMN ${name} ${type}`);
  }
  if (!attendanceColumns.has("remarks")) db.exec("ALTER TABLE attendance ADD COLUMN remarks TEXT");
  db.exec("UPDATE students SET updated_at = created_at WHERE updated_at IS NULL");
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS students_updated_at_on_insert
    AFTER INSERT ON students
    WHEN NEW.updated_at IS NULL
    BEGIN
      UPDATE students
      SET updated_at = COALESCE(NEW.created_at, strftime('%Y-%m-%d %H:%M:%f', 'now'))
      WHERE id = NEW.id;
    END;

    CREATE TRIGGER IF NOT EXISTS students_updated_at
    AFTER UPDATE ON students
    WHEN NEW.updated_at IS OLD.updated_at
    BEGIN
      UPDATE students
      SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
      WHERE id = NEW.id;
    END;
  `);
}
migrateStudentAttendanceFields();

function migrateTeacherContactField() {
  const teacherColumns = new Set(db.pragma("table_info(teachers)").map(column => column.name));
  if (!teacherColumns.has("contact_no")) db.exec("ALTER TABLE teachers ADD COLUMN contact_no TEXT");
}
migrateTeacherContactField();

function migrateUserAccounts() {
  const columns = new Set(db.pragma("table_info(users)").map(column => column.name));
  if (!columns.has("is_active")) {
    db.exec("ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))");
    db.prepare("UPDATE users SET is_active = 0 WHERE username = ? AND role = 'ADMIN'").run("admin");
  }
}
migrateUserAccounts();

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "strict", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

function seedDatabase() {
  const count = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (count > 0) return;

  const seed = db.transaction(() => {
    const teacherInsert = db.prepare(
      "INSERT INTO teachers (employee_no, first_name, last_name, email, contact_no) VALUES (?, ?, ?, ?, ?)"
    );
    const teachers = [
      ["T-001", "Dane", "Go", "dane@gmail.com", "09123456789"],
      ["T-002", "Maria", "Santos", "maria@gmail.com", "09842290111"],
      ["T-003", "Dhomalin", "Suarez", "dhomalin@gmail.com", "098752014508"],
      ["T-004", "Kierven", "Villarruel", "kierven@gmail.com", "09990743135"],
      ["T-005", "Doreena", "Borja", "doreena@gmail.com", "096487023691"],
      ["T-006", "Raymond", "Maano", "raymond@gmail.com", "09560937012"],
      ["T-007", "Carlo", "Valenzuela", "carlo@gmail.com", "09544702341"],
      ["T-008", "Ernalds", "Garcia", "ernalds@gmail.com", "09348512093"],
      ["T-009", "Ella", "Lasac", "ella@gmail.com", "09547098123"],
      ["T-010", "Mark", "Lamoc", "mark@gmail.com", "09907865232"]
    ];
    const teacherIds = teachers.map(row => teacherInsert.run(...row).lastInsertRowid);

    const sectionInsert = db.prepare(
      "INSERT INTO sections (id, section_name, grade_level, teacher_id) VALUES (?, ?, ?, ?)"
    );
    const sections = [
      [1, "BSIT 3A", "3rd Year", teacherIds[0]],
      [5, "BSIT 3B", "3rd Year", teacherIds[4]],
      [7, "BSIS 3A", "3rd Year", teacherIds[6]],
      [8, "BSCS 2A", "2nd Year", teacherIds[7]],
      [9, "BSCE 4B", "4th Year", teacherIds[8]],
      [10, "BCAED 1C", "1st Year", teacherIds[9]]
    ];
    sections.forEach(section => sectionInsert.run(...section));
    const sectionIds = sections.map(section => section[0]);

    const courseInsert = db.prepare(
      "INSERT INTO courses (course_code, course_name) VALUES (?, ?)"
    );
    const courseIds = [
      courseInsert.run("SCI101", "General Science").lastInsertRowid,
      courseInsert.run("MATH101", "Mathematics").lastInsertRowid,
      courseInsert.run("ENG101", "English").lastInsertRowid,
      courseInsert.run("SOC101", "Araling Panlipunan").lastInsertRowid,
      courseInsert.run("ICT101", "Computer Technology").lastInsertRowid
    ];

    const assignmentInsert = db.prepare(
      "INSERT INTO section_courses (section_id, course_id) VALUES (?, ?)"
    );
    sectionIds.forEach(sectionId => {
      if (sectionId === 1) {
        courseIds.forEach(courseId => assignmentInsert.run(sectionId, courseId));
        return;
      }
      const index = sectionId - 1;
      assignmentInsert.run(sectionId, courseIds[index % courseIds.length]);
      assignmentInsert.run(sectionId, courseIds[(index + 1) % courseIds.length]);
      assignmentInsert.run(sectionId, courseIds[(index + 2) % courseIds.length]);
    });

    const studentInsert = db.prepare(
      `INSERT INTO students
       (id, student_no, first_name, last_name, gender, birth_date, contact_number, address, section_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const studentSeedRows = [
      [1, "Christian", "Mabolo", "Male", "2004-12-21", "09567812032", "Janagdong", 1],
      [2, "Grace", "Latorena", "Female", "2006-07-15", "09120965831", "Daypay", 1],
      [3, "Juan", "Ola", "Male", "2006-12-28", "09083465783", "Sumangga", 1],
      [4, "Nichole", "Lacerna", "Female", "2006-07-10", "09079273285", "Laon", 1],
      [5, "Joshua", "Perez", "Male", "2006-09-16", "09880026471", "Capayang", 1],
      [6, "James", "Ramento", "Male", "2003-01-11", "09001195623", "Torrijos", 1],
      [7, "Kurt", "Magpayo", "Male", "2001-09-30", "09674509213", "Mogpog", 1],
      [8, "Dave", "Morong", "Male", "2007-04-07", "09162438045", "Maybo", 1],
      [9, "Alexa", "Molle", "Female", "2008-02-23", "09920114512", "Stacruz", 1],
      [10, "Rami", "Mutya", "Female", "2005-12-29", "090932187645", "Gasan", 1]
    ];
    studentSeedRows.forEach(([id, firstName, lastName, gender, birthDate, contactNumber, address, sectionId]) => {
      studentInsert.run(id, `S-${String(id).padStart(4, "0")}`, firstName, lastName,
        gender, birthDate, contactNumber, address, sectionId);
    });

    const userInsert = db.prepare(
      "INSERT INTO users (username, password_hash, role, teacher_id) VALUES (?, ?, ?, ?)"
    );
    teacherIds.slice(0, 5).forEach((teacherId, index) => {
      userInsert.run(`teacher${index + 1}`, bcrypt.hashSync("teacher123", 10), "TEACHER", teacherId);
    });

    const students = db.prepare("SELECT id, section_id FROM students").all();
    const attendanceInsert = db.prepare(
      "INSERT INTO attendance (student_id, section_id, course_id, attendance_date, status, recorded_by) VALUES (?, ?, ?, ?, ?, ?)"
    );
    const seedRecorderId = db.prepare("SELECT id FROM users WHERE username = ?").get("teacher1").id;
    const today = new Date();
    for (let day = 0; day < 10; day++) {
      const date = new Date(today);
      date.setDate(today.getDate() - day);
      const dateText = date.toISOString().slice(0, 10);
      students.forEach((student, index) => {
        const status = day === 0
          ? (index % 8 === 3 ? "Late" : index % 11 === 4 ? "Absent" : "Present")
          : (index % 10 === 7 ? "Absent" : index % 13 === 5 ? "Late" : "Present");
        attendanceInsert.run(student.id, student.section_id, null, dateText, status, seedRecorderId);
      });
    }
  });
  seed();
}
seedDatabase();

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Authentication required." });
  next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.status(401).json({ error: "Authentication required." });
    }
    if (req.session.user.role !== role) {
      return res.status(403).json({ error: "You do not have permission for this action." });
    }
    next();
  };
}

function teacherSectionIds(req) {
  if (req.session.user.role === "ADMIN") return null;
  const rows = db.prepare("SELECT id FROM sections WHERE teacher_id = ?").all(req.session.user.teacherId);
  return rows.map(row => row.id);
}

function ensureTeacherCanAccessSection(req, sectionId) {
  const ids = teacherSectionIds(req);
  return ids === null || ids.includes(Number(sectionId));
}

function validEmail(value) {
  return value == null || value === "" || (typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

function optionalText(value) {
  return typeof value === "string" ? value.trim() || null : null;
}

function validOptionalTextFields(body, fields) {
  return fields.every(field => body[field] === undefined || body[field] === null || typeof body[field] === "string");
}

function validISODate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validId(value) {
  return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

function activeAdminExists() {
  return Boolean(db.prepare("SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 LIMIT 1").get());
}

app.get("/api/setup/status", (req, res) => {
  res.json({ available: Boolean(process.env.ADMIN_SETUP_KEY) && !activeAdminExists() });
});

app.post("/api/setup/admin", (req, res, next) => {
  const expectedKey = process.env.ADMIN_SETUP_KEY;
  if (!expectedKey) {
    return res.status(503).json({ error: "Administrator setup is not configured on this server." });
  }
  if (activeAdminExists()) {
    return res.status(409).json({ error: "Administrator setup has already been completed." });
  }

  const { setupKey, username, password } = req.body || {};
  const supplied = typeof setupKey === "string" ? Buffer.from(setupKey, "utf8") : Buffer.alloc(0);
  const expected = Buffer.from(expectedKey, "utf8");
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: "Invalid administrator setup key." });
  }
  if (typeof username !== "string" || !username.trim()
    || typeof password !== "string" || password.length < 8
    || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Enter a username and a password between 8 characters and 72 bytes." });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  try {
    const user = db.transaction(() => {
      if (activeAdminExists()) {
        const error = new Error("Administrator setup has already been completed.");
        error.status = 409;
        throw error;
      }
      const result = db.prepare(
        "INSERT INTO users (username, password_hash, role, teacher_id) VALUES (?, ?, 'ADMIN', NULL)"
      ).run(username.trim(), passwordHash);
      return db.prepare("SELECT id, username, role, teacher_id FROM users WHERE id=?")
        .get(result.lastInsertRowid);
    })();
    establishSession(req, res, user, next, 201);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "That username is already in use." });
    }
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

function establishSession(req, res, user, next, status = 200) {
  req.session.regenerate(error => {
    if (error) return next(error);
    req.session.user = {
      id: user.id,
      username: user.username,
      role: user.role,
      teacherId: user.teacher_id
    };
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      res.status(status).json({ user: req.session.user });
    });
  });
}

app.post("/api/register", (req, res, next) => {
  const { employeeNo, firstName, lastName, email, username, password } = req.body || {};
  const requiredFields = [employeeNo, firstName, lastName, email, username, password];
  if (requiredFields.some(value => typeof value !== "string" || !value.trim())) {
    return res.status(400).json({ error: "Complete every field to create an account." });
  }
  if (!validEmail(email.trim())) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 bytes." });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  try {
    const user = db.transaction(() => {
      const teacher = db.prepare(
        "INSERT INTO teachers (employee_no, first_name, last_name, email) VALUES (?, ?, ?, ?)"
      ).run(employeeNo.trim(), firstName.trim(), lastName.trim(), email.trim());
      const result = db.prepare(
        "INSERT INTO users (username, password_hash, role, teacher_id) VALUES (?, ?, 'TEACHER', ?)"
      ).run(username.trim(), passwordHash, teacher.lastInsertRowid);
      return db.prepare("SELECT id, username, role, teacher_id FROM users WHERE id=?")
        .get(result.lastInsertRowid);
    })();
    establishSession(req, res, user, next, 201);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "Employee number, email, or username already exists." });
    }
    next(error);
  }
});

app.post("/api/login", (req, res, next) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE username = ? AND is_active = 1").get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Invalid username or password." });
  }
  establishSession(req, res, user, next);
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: "Could not end the session." });
    res.clearCookie("connect.sid");
    res.json({ ok: true });
  });
});

app.get("/api/me", (req, res) => {
  res.json({ user: req.session.user || null });
});

app.get("/api/dashboard", requireAuth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const sectionIds = teacherSectionIds(req);
  const sectionFilter = sectionIds ? sectionIds.map(() => "?").join(",") : null;
  const sectionParams = sectionIds || [];
  const whereStudent = sectionIds
    ? `WHERE status = 'Active' AND section_id IN (${sectionFilter})`
    : "WHERE status = 'Active'";
  const whereAttendance = sectionIds ? `WHERE section_id IN (${sectionFilter})` : "";

  const cards = {
    students: db.prepare(`SELECT COUNT(*) AS count FROM students ${whereStudent}`).get(...sectionParams).count,
    teachers: db.prepare("SELECT COUNT(*) AS count FROM teachers").get().count,
    sections: db.prepare(sectionIds ? `SELECT COUNT(*) AS count FROM sections WHERE id IN (${sectionFilter})` : "SELECT COUNT(*) AS count FROM sections").get(...sectionParams).count,
    courses: db.prepare("SELECT COUNT(*) AS count FROM courses").get().count,
    present: db.prepare(`SELECT COUNT(*) AS count FROM attendance ${whereAttendance}${whereAttendance ? " AND" : "WHERE"} attendance_date = ? AND status = 'Present'`).get(...sectionParams, today).count,
    absent: db.prepare(`SELECT COUNT(*) AS count FROM attendance ${whereAttendance}${whereAttendance ? " AND" : "WHERE"} attendance_date = ? AND status = 'Absent'`).get(...sectionParams, today).count,
    late: db.prepare(`SELECT COUNT(*) AS count FROM attendance ${whereAttendance}${whereAttendance ? " AND" : "WHERE"} attendance_date = ? AND status = 'Late'`).get(...sectionParams, today).count,
    todayRecords: db.prepare(`SELECT COUNT(*) AS count FROM attendance ${whereAttendance}${whereAttendance ? " AND" : "WHERE"} attendance_date = ?`).get(...sectionParams, today).count
  };
  res.json(cards);
});

app.get("/api/students", requireAuth, (req, res) => {
  const search = `%${String(req.query.search || "").trim()}%`;
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
  const status = req.query.status ? String(req.query.status) : null;
  if ((req.query.sectionId && !validId(sectionId))
    || (status && !["Active", "Inactive"].includes(status))) {
    return res.status(400).json({ error: "Invalid section ID or student status." });
  }
  const sectionIds = teacherSectionIds(req);
  let sql = `SELECT s.*, sec.section_name
             FROM students s JOIN sections sec ON sec.id = s.section_id
             WHERE (CAST(s.id AS TEXT) LIKE ? OR s.student_no LIKE ? OR s.first_name LIKE ?
               OR s.middle_name LIKE ? OR s.last_name LIKE ? OR s.gender LIKE ? OR s.birth_date LIKE ?
               OR s.contact_number LIKE ? OR s.address LIKE ?)`;
  const params = Array(9).fill(search);
  if (sectionId) { sql += " AND s.section_id = ?"; params.push(sectionId); }
  if (status) { sql += " AND s.status = ?"; params.push(status); }
  if (sectionIds) { sql += ` AND s.section_id IN (${sectionIds.map(() => "?").join(",")})`; params.push(...sectionIds); }
  sql += " ORDER BY s.last_name, s.first_name";
  res.json(db.prepare(sql).all(...params));
});

app.post("/api/students", requireRole("ADMIN"), (req, res) => {
  const { studentNo, firstName, middleName, lastName, gender, course, yearLevel, email, contactNumber, address, birthDate, sectionId, status } = req.body;
  const optionalFields = ["middleName", "gender", "course", "yearLevel", "contactNumber", "address"];
  if (!String(studentNo || "").trim() || !String(firstName || "").trim()
    || !String(lastName || "").trim() || !validId(sectionId)
    || !validOptionalTextFields(req.body, optionalFields)
    || !validEmail(email) || (birthDate && !validISODate(birthDate))
    || (status && !["Active", "Inactive"].includes(status))) {
    return res.status(400).json({ error: "Enter a student number, first and last name, valid section, and valid optional student details, email, birth date, and status." });
  }
  if (!db.prepare("SELECT id FROM sections WHERE id=?").get(Number(sectionId))) {
    return res.status(404).json({ error: "The selected section does not exist." });
  }
  if (db.prepare("SELECT id FROM students WHERE student_no=?").get(String(studentNo).trim())) {
    return res.status(409).json({ error: "A student with this student number already exists." });
  }
  try {
    const result = db.prepare(
      `INSERT INTO students
       (student_no, first_name, middle_name, last_name, gender, course, year_level, email,
        contact_number, address, birth_date, section_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(String(studentNo).trim(), String(firstName).trim(), optionalText(middleName), String(lastName).trim(),
      optionalText(gender), optionalText(course), optionalText(yearLevel), optionalText(email),
      optionalText(contactNumber), optionalText(address), birthDate || null, Number(sectionId), status || "Active");
    res.status(201).json(db.prepare("SELECT * FROM students WHERE id = ?").get(result.lastInsertRowid));
  } catch (error) {
    res.status(error.code === "SQLITE_CONSTRAINT_UNIQUE" ? 409 : 400).json({
      error: error.code === "SQLITE_CONSTRAINT_UNIQUE" ? "A student with this student number already exists." : error.message
    });
  }
});

app.put("/api/students/:id", requireRole("ADMIN"), (req, res) => {
  const id = Number(req.params.id);
  const { studentNo, firstName, middleName, lastName, gender, course, yearLevel, email, contactNumber, address, birthDate, sectionId, status } = req.body;
  const optionalFields = ["middleName", "gender", "course", "yearLevel", "contactNumber", "address"];
  if (!validId(id) || !String(studentNo || "").trim() || !String(firstName || "").trim()
    || !String(lastName || "").trim() || !validId(sectionId)
    || !validOptionalTextFields(req.body, optionalFields)
    || !validEmail(email) || (birthDate && !validISODate(birthDate))
    || (status && !["Active", "Inactive"].includes(status))) {
    return res.status(400).json({ error: "Enter a student number, first and last name, valid section, and valid optional student details, email, birth date, and status." });
  }
  if (!db.prepare("SELECT id FROM students WHERE id=?").get(id)) {
    return res.status(404).json({ error: "Student not found." });
  }
  if (!db.prepare("SELECT id FROM sections WHERE id=?").get(Number(sectionId))) {
    return res.status(404).json({ error: "The selected section does not exist." });
  }
  if (db.prepare("SELECT id FROM students WHERE student_no=? AND id<>?").get(String(studentNo).trim(), id)) {
    return res.status(409).json({ error: "A student with this student number already exists." });
  }
  try {
    const result = db.prepare(
      `UPDATE students
       SET student_no=?, first_name=?, middle_name=?, last_name=?, gender=?, course=?, year_level=?,
           email=?, contact_number=?, address=?, birth_date=?, section_id=?, status=? WHERE id=?`
    ).run(String(studentNo).trim(), String(firstName).trim(), optionalText(middleName), String(lastName).trim(),
      optionalText(gender), optionalText(course), optionalText(yearLevel), optionalText(email),
      optionalText(contactNumber), optionalText(address), birthDate || null, Number(sectionId), status || "Active", id);
    if (!result.changes) return res.status(404).json({ error: "Student not found." });
    res.json(db.prepare("SELECT * FROM students WHERE id = ?").get(id));
  } catch (error) {
    res.status(error.code === "SQLITE_CONSTRAINT_UNIQUE" ? 409 : 400).json({
      error: error.code === "SQLITE_CONSTRAINT_UNIQUE" ? "A student with this student number already exists." : error.message
    });
  }
});

app.delete("/api/students/:id", requireRole("ADMIN"), (req, res) => {
  try {
    const result = db.prepare("DELETE FROM students WHERE id = ?").run(Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: "Student not found." });
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: "This student cannot be deleted because attendance records depend on it." });
  }
});

function crudRoutes(table, selectSql, paramCount, columns, requiredFields, uniqueMessage) {
  app.get(`/api/${table}`, requireAuth, (req, res) => {
    const search = `%${String(req.query.search || "").trim()}%`;
    let rows = db.prepare(selectSql).all(...Array(paramCount).fill(search));
    if (table === "sections" && req.session.user.role === "TEACHER") {
      const ids = teacherSectionIds(req);
      rows = rows.filter(row => ids.includes(row.id));
    }
    res.json(rows);
  });

  app.post(`/api/${table}`, requireRole("ADMIN"), (req, res) => {
    if (requiredFields.some(field => req.body[field] === undefined || String(req.body[field]).trim() === "")) {
      return res.status(400).json({ error: "Required fields cannot be empty." });
    }
    if (table === "teachers" && !validEmail(req.body.email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }
    if (table === "sections" && !validId(req.body.teacher_id)) {
      return res.status(400).json({ error: "Every section must have an assigned teacher." });
    }
    if (table === "sections" && !db.prepare("SELECT id FROM teachers WHERE id=?").get(Number(req.body.teacher_id))) {
      return res.status(404).json({ error: "The selected teacher does not exist." });
    }
    const duplicate = findCrudDuplicate(table, req.body);
    if (duplicate) return res.status(409).json({ error: uniqueMessage });
    try {
      const values = columns.map(col => typeof req.body[col] === "string"
        ? (req.body[col].trim() || null)
        : (req.body[col] ?? null));
      const placeholders = columns.map(() => "?").join(",");
      const result = db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${placeholders})`).run(...values);
      res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(result.lastInsertRowid));
    } catch (error) {
      res.status(error.code === "SQLITE_CONSTRAINT_UNIQUE" ? 409 : 400).json({
        error: error.code === "SQLITE_CONSTRAINT_UNIQUE" ? uniqueMessage : error.message
      });
    }
  });

  app.put(`/api/${table}/:id`, requireRole("ADMIN"), (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid record ID." });
    if (!db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(Number(req.params.id))) {
      return res.status(404).json({ error: "Record not found." });
    }
    if (requiredFields.some(field => req.body[field] === undefined || String(req.body[field]).trim() === "")) {
      return res.status(400).json({ error: "Required fields cannot be empty." });
    }
    if (table === "teachers" && !validEmail(req.body.email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }
    if (table === "sections" && !validId(req.body.teacher_id)) {
      return res.status(400).json({ error: "Every section must have an assigned teacher." });
    }
    if (table === "sections" && !db.prepare("SELECT id FROM teachers WHERE id=?").get(Number(req.body.teacher_id))) {
      return res.status(404).json({ error: "The selected teacher does not exist." });
    }
    const duplicate = findCrudDuplicate(table, req.body, Number(req.params.id));
    if (duplicate) return res.status(409).json({ error: uniqueMessage });
    try {
      const assignments = columns.map(col => `${col}=?`).join(",");
      const values = columns.map(col => typeof req.body[col] === "string"
        ? (req.body[col].trim() || null)
        : (req.body[col] ?? null));
      const result = db.prepare(`UPDATE ${table} SET ${assignments} WHERE id=?`).run(...values, Number(req.params.id));
      if (!result.changes) return res.status(404).json({ error: "Record not found." });
      res.json(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(Number(req.params.id)));
    } catch (error) {
      res.status(error.code === "SQLITE_CONSTRAINT_UNIQUE" ? 409 : 400).json({
        error: error.code === "SQLITE_CONSTRAINT_UNIQUE" ? uniqueMessage : error.message
      });
    }
  });

  app.delete(`/api/${table}/:id`, requireRole("ADMIN"), (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid record ID." });
    try {
      const result = db.prepare(`DELETE FROM ${table} WHERE id=?`).run(Number(req.params.id));
      if (!result.changes) return res.status(404).json({ error: "Record not found." });
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: "This record cannot be deleted because other records depend on it." });
    }
  });
}

function findCrudDuplicate(table, body, exceptId) {
  const exclusion = exceptId ? " AND id<>?" : "";
  const queries = {
    teachers: {
      sql: `SELECT id FROM teachers WHERE (employee_no=? OR email=?)${exclusion}`,
      params: [String(body.employee_no).trim(), String(body.email).trim()]
    },
    courses: {
      sql: `SELECT id FROM courses WHERE course_code=?${exclusion}`,
      params: [String(body.course_code).trim()]
    }
  };
  const duplicateQuery = queries[table];
  if (!duplicateQuery) return false;
  if (exceptId) duplicateQuery.params.push(exceptId);
  return Boolean(db.prepare(duplicateQuery.sql).get(...duplicateQuery.params));
}

crudRoutes(
  "teachers",
  `SELECT * FROM teachers WHERE employee_no LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR email LIKE ? OR contact_no LIKE ? ORDER BY last_name, first_name`,
  5,
  ["employee_no", "first_name", "last_name", "email", "contact_no", "department"],
  ["employee_no", "first_name", "last_name", "email"],
  "Employee number or email already exists."
);

crudRoutes(
  "sections",
  `SELECT sec.*, t.first_name || ' ' || t.last_name AS teacher_name
             FROM sections sec LEFT JOIN teachers t ON t.id=sec.teacher_id
             WHERE sec.section_name LIKE ? OR sec.grade_level LIKE ?
             ORDER BY sec.grade_level, sec.section_name`,
  2,
  ["section_name", "grade_level", "teacher_id"],
  ["section_name", "grade_level", "teacher_id"],
  "Section could not be saved."
);

crudRoutes(
  "courses",
  `SELECT * FROM courses WHERE course_code LIKE ? OR course_name LIKE ? ORDER BY course_code`,
  2,
  ["course_code", "course_name"],
  ["course_code", "course_name"],
  "Course code already exists."
);

app.get("/api/section-courses", requireAuth, (req, res) => {
  const search = `%${String(req.query.search || "").trim()}%`;
  let rows = db.prepare(`
    SELECT sc.id, sc.section_id, sc.course_id, sec.section_name, c.course_code, c.course_name
    FROM section_courses sc
    JOIN sections sec ON sec.id=sc.section_id
    JOIN courses c ON c.id=sc.course_id
    WHERE sec.section_name LIKE ? OR c.course_code LIKE ? OR c.course_name LIKE ?
    ORDER BY sec.section_name, c.course_code
  `).all(search, search, search);
  const sectionIds = teacherSectionIds(req);
  if (sectionIds) rows = rows.filter(row => sectionIds.includes(row.section_id));
  res.json(rows);
});

app.post("/api/section-courses", requireRole("ADMIN"), (req, res) => {
  if (!validId(req.body.sectionId) || !validId(req.body.courseId)) {
    return res.status(400).json({ error: "Select a valid section and course." });
  }
  const sectionId = Number(req.body.sectionId);
  const courseId = Number(req.body.courseId);
  if (!db.prepare("SELECT id FROM sections WHERE id=?").get(sectionId)) {
    return res.status(404).json({ error: "The selected section does not exist." });
  }
  if (!db.prepare("SELECT id FROM courses WHERE id=?").get(courseId)) {
    return res.status(404).json({ error: "The selected course does not exist." });
  }
  if (db.prepare("SELECT id FROM section_courses WHERE section_id=? AND course_id=?").get(sectionId, courseId)) {
    return res.status(409).json({ error: "This course is already assigned to the section." });
  }
  try {
    const result = db.prepare("INSERT INTO section_courses (section_id, course_id) VALUES (?, ?)").run(sectionId, courseId);
    res.status(201).json(db.prepare("SELECT * FROM section_courses WHERE id=?").get(result.lastInsertRowid));
  } catch (error) {
    const duplicate = error.code === "SQLITE_CONSTRAINT_UNIQUE";
    res.status(duplicate ? 409 : 400).json({
      error: duplicate
        ? "This course is already assigned to the section."
        : "The selected section or course could not be saved."
    });
  }
});

app.delete("/api/section-courses/:id", requireRole("ADMIN"), (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid assignment ID." });
  const result = db.prepare("DELETE FROM section_courses WHERE id=?").run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "Assignment not found." });
  res.json({ ok: true });
});

app.get("/api/sections/:id/courses", requireAuth, (req, res) => {
  const sectionId = Number(req.params.id);
  if (!validId(sectionId)) return res.status(400).json({ error: "Invalid section ID." });
  if (!ensureTeacherCanAccessSection(req, sectionId)) {
    return res.status(403).json({ error: "You cannot access this section." });
  }
  res.json(db.prepare(`
    SELECT c.id, c.course_code, c.course_name
    FROM section_courses sc
    JOIN courses c ON c.id=sc.course_id
    WHERE sc.section_id=?
    ORDER BY c.course_code
  `).all(sectionId));
});

app.get("/api/attendance", requireAuth, (req, res) => {
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
  const date = req.query.date ? String(req.query.date) : null;
  if ((req.query.sectionId && !validId(sectionId)) || (date && !validISODate(date))) {
    return res.status(400).json({ error: "Invalid section or attendance date filter." });
  }
  const search = `%${String(req.query.search || "").trim()}%`;
  const sectionIds = teacherSectionIds(req);
  let sql = `SELECT a.*, s.student_no, s.first_name, s.middle_name, s.last_name, sec.section_name,
                    c.course_code, c.course_name
             FROM attendance a
             JOIN students s ON s.id=a.student_id
             JOIN sections sec ON sec.id=a.section_id
             LEFT JOIN courses c ON c.id=a.course_id
             WHERE (s.student_no LIKE ? OR s.first_name LIKE ? OR s.last_name LIKE ?)`;
  const params = [search, search, search];
  if (sectionId) { sql += " AND a.section_id=?"; params.push(sectionId); }
  if (date) { sql += " AND a.attendance_date=?"; params.push(date); }
  if (sectionIds) { sql += ` AND a.section_id IN (${sectionIds.map(() => "?").join(",")})`; params.push(...sectionIds); }
  sql += " ORDER BY a.attendance_date DESC, s.last_name, s.first_name";
  res.json(db.prepare(sql).all(...params));
});

app.post("/api/attendance", requireAuth, (req, res) => {
  const { sectionId, courseId, date, records } = req.body;
  if (!validId(sectionId)) {
    return res.status(400).json({ error: "Select a valid section." });
  }
  if (!validISODate(date)) {
    return res.status(400).json({ error: "Enter a valid attendance date in YYYY-MM-DD format." });
  }
  if (!Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: "Load at least one student before saving attendance." });
  }
  if (!ensureTeacherCanAccessSection(req, sectionId)) {
    return res.status(403).json({ error: "You cannot record attendance for this section." });
  }
  const validStatuses = ["Present", "Absent", "Late", "Excused"];
  if (courseId !== undefined && courseId !== null && courseId !== "" && !validId(courseId)) {
    return res.status(400).json({ error: "Select a valid course or leave it blank." });
  }
  if (records.some(record => !record || !validId(record.studentId))) {
    return res.status(400).json({ error: "Each attendance entry must reference a valid student." });
  }
  if (records.some(record => !validStatuses.includes(record.status))) {
    return res.status(400).json({ error: "Attendance status must be Present, Absent, Late, or Excused." });
  }
  if (records.some(record => record.remarks !== undefined && record.remarks !== null && typeof record.remarks !== "string")) {
    return res.status(400).json({ error: "Attendance remarks must be text." });
  }
  if (new Set(records.map(record => Number(record.studentId))).size !== records.length) {
    return res.status(400).json({ error: "A student appears more than once in this attendance submission." });
  }
  const save = db.transaction(() => {
    let created = 0;
    let updated = 0;
    if (courseId) {
      const assignment = db.prepare(
        "SELECT id FROM section_courses WHERE section_id=? AND course_id=?"
      ).get(Number(sectionId), Number(courseId));
      if (!assignment) {
        const error = new Error("The selected course is not assigned to this section.");
        error.status = 400;
        throw error;
      }
    }
    const statement = db.prepare(`
      INSERT INTO attendance (student_id, section_id, course_id, attendance_date, status, remarks, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(student_id, attendance_date)
      DO UPDATE SET section_id=excluded.section_id, course_id=excluded.course_id,
                    status=excluded.status, remarks=excluded.remarks, recorded_by=excluded.recorded_by,
                    updated_at=datetime('now')
    `);
    records.forEach(record => {
      const student = db.prepare("SELECT id, section_id FROM students WHERE id=?").get(Number(record.studentId));
      if (!student) {
        const error = new Error(`Student ID ${record.studentId} does not exist.`);
        error.status = 404;
        throw error;
      }
      if (student.section_id !== Number(sectionId)) {
        const error = new Error(`Student ${record.studentId} does not belong to the selected section.`);
        error.status = 400;
        throw error;
      }
      const existing = db.prepare(
        "SELECT id, remarks FROM attendance WHERE student_id=? AND attendance_date=?"
      ).get(student.id, date);
      if (existing) updated++;
      else created++;
      const remarks = record.remarks === undefined
        ? existing?.remarks ?? null
        : optionalText(record.remarks);
      statement.run(student.id, Number(sectionId), courseId ? Number(courseId) : null,
        date, record.status, remarks, req.session.user.id);
    });
    return { created, updated };
  });
  try {
    res.json(save());
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

app.get("/api/reports/attendance", requireAuth, (req, res) => {
  const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
  const studentId = req.query.studentId ? Number(req.query.studentId) : null;
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;
  if ((req.query.sectionId && !validId(sectionId))
    || (req.query.studentId && !validId(studentId))
    || (from && !validISODate(from))
    || (to && !validISODate(to))
    || (from && to && from > to)) {
    return res.status(400).json({ error: "Enter valid report filters and a valid date range." });
  }
  const sectionIds = teacherSectionIds(req);

  let where = "WHERE 1=1";
  const params = [];
  if (sectionId) { where += " AND a.section_id=?"; params.push(sectionId); }
  if (studentId) { where += " AND a.student_id=?"; params.push(studentId); }
  if (from) { where += " AND a.attendance_date>=?"; params.push(from); }
  if (to) { where += " AND a.attendance_date<=?"; params.push(to); }
  if (sectionIds) { where += ` AND a.section_id IN (${sectionIds.map(() => "?").join(",")})`; params.push(...sectionIds); }

  const rows = db.prepare(`
    SELECT a.attendance_date, a.status, a.remarks, s.student_no,
           s.first_name, s.middle_name, s.last_name, sec.section_name
    FROM attendance a
    JOIN students s ON s.id=a.student_id
    JOIN sections sec ON sec.id=a.section_id
    ${where}
    ORDER BY a.attendance_date DESC, sec.section_name, s.last_name
  `).all(...params);

  const summary = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN a.status='Present' THEN 1 ELSE 0 END) AS Present,
           SUM(CASE WHEN a.status='Absent' THEN 1 ELSE 0 END) AS Absent,
           SUM(CASE WHEN a.status='Late' THEN 1 ELSE 0 END) AS Late,
           SUM(CASE WHEN a.status='Excused' THEN 1 ELSE 0 END) AS Excused,
           ROUND(
             100.0 * SUM(CASE WHEN a.status IN ('Present', 'Late') THEN 1 ELSE 0 END)
             / NULLIF(SUM(CASE WHEN a.status != 'Excused' THEN 1 ELSE 0 END), 0)
           ) AS percentage
    FROM attendance a
    JOIN students s ON s.id=a.student_id
    JOIN sections sec ON sec.id=a.section_id
    ${where}
  `).get(...params);
  for (const key of ["total", "Present", "Absent", "Late", "Excused", "percentage"]) {
    summary[key] = Number(summary[key] || 0);
  }
  res.json({ rows, summary });
});

app.get("/api/users", requireRole("ADMIN"), (req, res) => {
  res.json(db.prepare(`
    SELECT u.id, u.username, u.role, u.teacher_id,
           t.first_name || ' ' || t.last_name AS teacher_name
    FROM users u LEFT JOIN teachers t ON t.id=u.teacher_id
    WHERE u.is_active = 1
    ORDER BY u.username
  `).all());
});

app.post("/api/users", requireRole("ADMIN"), (req, res) => {
  const { username, password, role, teacherId } = req.body;
  if (!String(username || "").trim() || typeof password !== "string" || !["ADMIN", "TEACHER"].includes(role)) {
    return res.status(400).json({ error: "Username, password, and role are required." });
  }
  if (role === "TEACHER" && !validId(teacherId)) {
    return res.status(400).json({ error: "Teacher accounts require an assigned teacher." });
  }
  if (role === "ADMIN" && teacherId) {
    return res.status(400).json({ error: "Administrator accounts cannot be linked to a teacher." });
  }
  if (role === "TEACHER" && !db.prepare("SELECT id FROM teachers WHERE id=?").get(Number(teacherId))) {
    return res.status(404).json({ error: "The selected teacher does not exist." });
  }
  if (db.prepare("SELECT id FROM users WHERE username=?").get(username.trim())) {
    return res.status(409).json({ error: "That username is already in use." });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters." });
  }
  try {
    const result = db.prepare(
      "INSERT INTO users (username, password_hash, role, teacher_id) VALUES (?, ?, ?, ?)"
    ).run(username.trim(), bcrypt.hashSync(password, 10), role, role === "TEACHER" ? Number(teacherId) : null);
    res.status(201).json(db.prepare("SELECT id, username, role, teacher_id FROM users WHERE id=?").get(result.lastInsertRowid));
  } catch (error) {
    res.status(error.code === "SQLITE_CONSTRAINT_UNIQUE" ? 409 : 400).json({
      error: error.code === "SQLITE_CONSTRAINT_UNIQUE" ? "That username is already in use." : error.message
    });
  }
});

app.put("/api/users/:id/password", requireRole("ADMIN"), (req, res) => {
  const password = String(req.body.password || "");
  if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid user ID." });
  if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
  const result = db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(bcrypt.hashSync(password, 10), Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "User not found." });
  res.json({ ok: true });
});

app.delete("/api/users/:id", requireRole("ADMIN"), (req, res) => {
  const id = Number(req.params.id);
  if (!validId(id)) return res.status(400).json({ error: "Invalid user ID." });
  if (id === req.session.user.id) return res.status(400).json({ error: "You cannot delete your own account." });
  try {
    const result = db.prepare("DELETE FROM users WHERE id=?").run(id);
    if (!result.changes) return res.status(404).json({ error: "User not found." });
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: "This user cannot be deleted because attendance records depend on it." });
  }
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({ error: "An unexpected server error occurred." });
});

app.listen(PORT, () => {
  console.log(`AttendEase running at http://localhost:${PORT}`);
});
