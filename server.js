require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { applicationDefault, cert, initializeApp, getApps } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

if (IS_PROD && !process.env.JWT_SECRET) {
  console.error('JWT_SECRET must be set in production.');
  process.exit(1);
}
// In development a random secret is used (sessions reset on restart).
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const COOKIE_NAME = 'sf_session';
const SESSION_HOURS = 8;
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';

// ---- Simple JSON file store (swap for a real database in production) ----
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'students.json');
const CLASSROOM_FILE = path.join(DATA_DIR, 'classroom.json');
const ENROLLMENTS_FILE = path.join(DATA_DIR, 'enrollments.json');
const DOCUMENTS_DIR = path.join(DATA_DIR, 'private-enrollment-documents');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(DATA_DIR, 0o700);
for (const file of [DB_FILE, CLASSROOM_FILE, ENROLLMENTS_FILE]) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function readStudents() {
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function writeStudents(students) {
  fs.writeFileSync(DB_FILE, JSON.stringify(students, null, 2));
}
function readClassroomPosts() {
  return JSON.parse(fs.readFileSync(CLASSROOM_FILE, 'utf8'));
}
function readEnrollments() {
  return JSON.parse(fs.readFileSync(ENROLLMENTS_FILE, 'utf8'));
}
function writeEnrollments(enrollments) {
  fs.writeFileSync(ENROLLMENTS_FILE, JSON.stringify(enrollments, null, 2));
}
function findEnrollmentByEmail(email) {
  return readEnrollments().find((enrollment) => enrollment.email === email);
}
function hasCurrentPasscode(enrollment) {
  const expiresAt = Date.parse(enrollment.passcodeExpiresAt);
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

// ---- Helpers ----
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalizeEmail = (v) => String(v || '').trim().toLowerCase();
const lecturerEmails = new Set(
  (process.env.LECTURER_EMAILS || '')
    .split(',')
    .map(normalizeEmail)
    .filter(Boolean)
);
const verifierEmails = new Set(
  (process.env.VERIFIER_EMAILS || '')
    .split(',')
    .map(normalizeEmail)
    .filter(Boolean)
);
const STAFF_SETUP_TOKEN = process.env.STAFF_SETUP_TOKEN || '';
const enrollmentEncryptionKey = (() => {
  const configuredKey = process.env.ENROLLMENT_ENCRYPTION_KEY;
  if (!configuredKey) {
    if (IS_PROD) {
      console.error('ENROLLMENT_ENCRYPTION_KEY must be set in production.');
      process.exit(1);
    }
    return crypto.createHash('sha256').update(JWT_SECRET).digest();
  }
  const key = Buffer.from(configuredKey, 'base64');
  if (key.length !== 32 || key.toString('base64') !== configuredKey) {
    console.error('ENROLLMENT_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
    process.exit(1);
  }
  return key;
})();
const isClassroomStaff = (email) => lecturerEmails.has(email);
function hasValidStaffSetupToken(value) {
  if (!STAFF_SETUP_TOKEN) return false;
  const provided = crypto.createHash('sha256').update(String(value || '')).digest();
  const configured = crypto.createHash('sha256').update(STAFF_SETUP_TOKEN).digest();
  return crypto.timingSafeEqual(provided, configured);
}
const classroomRole = (student) => lecturerEmails.has(student.email) ? 'Lecturer' : 'Student';
const classroomAuthor = (student) => ({ name: student.name, role: classroomRole(student) });

function isSupportedImage(buffer, mimeType) {
  if (mimeType === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function parseImageDataUrl(value, label, maxBytes) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value || ''));
  if (!match) throw new Error(`${label} must be a JPEG, PNG, or WebP image.`);
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.toString('base64') !== match[2]) throw new Error(`${label} has invalid image encoding.`);
  if (buffer.length > maxBytes) throw new Error(`${label} must be no larger than ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  if (!isSupportedImage(buffer, match[1])) throw new Error(`${label} is not a valid supported image.`);
  return { buffer, mimeType: match[1] };
}

function encryptDocument(buffer, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', enrollmentEncryptionKey, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function decryptDocument(encrypted, context) {
  if (encrypted.length < 28) throw new Error('Stored enrollment document is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', enrollmentEncryptionKey, encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
}

function saveEnrollmentDocument(enrollmentId, kind, image) {
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.mimeType];
  const fileName = `${enrollmentId}-${kind}.${extension}`;
  fs.mkdirSync(DOCUMENTS_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DOCUMENTS_DIR, 0o700);
  fs.writeFileSync(
    path.join(DOCUMENTS_DIR, fileName),
    encryptDocument(image.buffer, `${enrollmentId}:${kind}`),
    { mode: 0o600 }
  );
  return { fileName, mimeType: image.mimeType };
}

function issueSession(res, student) {
  const token = jwt.sign({ sub: student.id, email: student.email }, JWT_SECRET, {
    expiresIn: `${SESSION_HOURS}h`,
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: IS_PROD,
    maxAge: SESSION_HOURS * 60 * 60 * 1000,
  });
}

function requireAuth(req, res, next) {
  try {
    req.user = jwt.verify(req.cookies[COOKIE_NAME], JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Not authenticated.' });
  }
}

function getFirebaseServices() {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('FIREBASE_PROJECT_ID must be configured before Firebase services can be used.');
  }
  let app = getApps().find((item) => item.name === 'softwaresfast');
  if (!app) {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    let credential;
    if (serviceAccount) {
      try {
        credential = cert(JSON.parse(serviceAccount));
      } catch {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');
      }
    } else {
      credential = applicationDefault();
    }
    app = initializeApp({ credential, projectId: FIREBASE_PROJECT_ID }, 'softwaresfast');
  }
  return { auth: getAuth(app), firestore: getFirestore(app) };
}

async function verifyFirebaseToken(req) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) {
    const error = new Error('Sign in with Firebase before continuing.');
    error.status = 401;
    throw error;
  }
  const { auth } = getFirebaseServices();
  try {
    const decoded = await auth.verifyIdToken(match[1]);
    if (!decoded.uid || !decoded.email) throw new Error('Firebase account is missing its email.');
    return decoded;
  } catch (cause) {
    const error = new Error('Your Firebase sign-in is invalid or expired. Please sign in again.');
    error.status = 401;
    error.cause = cause;
    throw error;
  }
}

function legacyDocId(value, fallback) {
  const id = String(value || '');
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : fallback;
}

async function migrateLegacyClassroomPosts(firestore) {
  const marker = firestore.collection('_system').doc('legacyClassroomMigrationV1');
  if ((await marker.get()).exists) return;

  const posts = readClassroomPosts();
  let batch = firestore.batch();
  let writes = 0;
  const flush = async () => {
    if (writes === 0) return;
    await batch.commit();
    batch = firestore.batch();
    writes = 0;
  };
  const queue = async (reference, data) => {
    if (writes >= 450) await flush();
    batch.set(reference, data);
    writes += 1;
  };

  for (const [postIndex, post] of posts.entries()) {
    const postId = legacyDocId(post.id, `legacy-post-${postIndex + 1}`);
    const postRef = firestore.collection('classroomPosts').doc(postId);
    await queue(postRef, {
      author: post.author || { name: 'Class member', role: 'Student' },
      content: String(post.content || ''),
      createdAt: post.createdAt || new Date().toISOString(),
    });
    for (const [commentIndex, comment] of (post.comments || []).entries()) {
      const commentId = legacyDocId(comment.id, `legacy-comment-${commentIndex + 1}`);
      const commentRef = postRef.collection('comments').doc(commentId);
      await queue(commentRef, {
        author: comment.author || { name: 'Class member', role: 'Student' },
        content: String(comment.content || ''),
        createdAt: comment.createdAt || new Date().toISOString(),
      });
      for (const [replyIndex, reply] of (comment.replies || []).entries()) {
        const replyId = legacyDocId(reply.id, `legacy-reply-${replyIndex + 1}`);
        await queue(commentRef.collection('replies').doc(replyId), {
          author: reply.author || { name: 'Class member', role: 'Student' },
          content: String(reply.content || ''),
          createdAt: reply.createdAt || new Date().toISOString(),
        });
      }
    }
  }
  await flush();
  await marker.create({ completedAt: new Date().toISOString() }).catch(async (error) => {
    if (error.code !== 6 && error.code !== 'already-exists') throw error;
  });
}

async function getClassroomPosts(firestore) {
  await migrateLegacyClassroomPosts(firestore);
  const postSnapshot = await firestore.collection('classroomPosts').get();
  const posts = await Promise.all(postSnapshot.docs.map(async (postDoc) => {
    const post = { id: postDoc.id, ...postDoc.data(), comments: [] };
    const commentSnapshot = await postDoc.ref.collection('comments').get();
    post.comments = await Promise.all(commentSnapshot.docs.map(async (commentDoc) => {
      const comment = { id: commentDoc.id, ...commentDoc.data(), replies: [] };
      const replySnapshot = await commentDoc.ref.collection('replies').get();
      comment.replies = replySnapshot.docs
        .map((replyDoc) => ({ id: replyDoc.id, ...replyDoc.data() }))
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      return comment;
    }));
    post.comments.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return post;
  }));
  return posts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function respondAuthError(res, error) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error('Firebase authentication request failed:', error);
  return res.status(503).json({ error: 'Authentication services are temporarily unavailable.' });
}

const publicStudent = (s) => ({
  id: s.id,
  name: s.name,
  email: s.email,
  ...(s.phone ? { phone: s.phone } : {}),
  ...(s.program ? { program: s.program } : {}),
  ...(s.enrollmentId ? { enrollmentId: s.enrollmentId } : {}),
  ...(s.enrolledAt ? { enrolledAt: s.enrolledAt } : {}),
  createdAt: s.createdAt,
});
function requireRegisteredStudent(req, res, next) {
  requireAuth(req, res, () => {
    const student = readStudents().find((s) => s.id === req.user.sub);
    if (!student) return res.status(401).json({ error: 'Not authenticated.' });
    const enrollment = findEnrollmentByEmail(student.email);
    if (!isClassroomStaff(student.email) && (!enrollment || enrollment.status !== 'approved')) {
      return res.status(403).json({ error: 'Your student enrollment must be approved before classroom access is granted.' });
    }
    req.student = student;
    next();
  });
}
function requireClassroomInstructor(req, res, next) {
  if (classroomRole(req.student) !== 'Lecturer') {
    return res.status(403).json({ error: 'Only configured classroom lecturers can publish posts.' });
  }
  next();
}
function requireVerifier(req, res, next) {
  requireAuth(req, res, () => {
    const student = readStudents().find((s) => s.id === req.user.sub);
    if (!student || !verifierEmails.has(student.email)) {
      return res.status(403).json({ error: 'Only configured enrollment reviewers can access this page.' });
    }
    req.student = student;
    next();
  });
}

// ---- App ----
const app = express();
app.disable('x-powered-by');
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://www.gstatic.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https:'],
        mediaSrc: ["'self'", 'https:'],
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'", 'https:', 'data:'],
        connectSrc: [
          "'self'",
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
        ],
      },
    },
  })
);
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  if (!req.body) req.body = {};
  next();
});
app.use(cookieParser());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' },
});
const classroomLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many classroom updates. Please try again later.' },
});
const enrollmentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many enrollment submissions. Please try again later.' },
});
const passcodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many approval-code requests. Please try again later.' },
});
const reviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification updates. Please try again later.' },
});

app.post('/api/enrollments', enrollmentLimiter, (req, res) => {
  const firstName = String(req.body.firstName || '').trim();
  const lastName = String(req.body.lastName || '').trim();
  const name = `${firstName} ${lastName}`.trim();
  const email = normalizeEmail(req.body.email);
  const phone = String(req.body.phone || '').trim();
  const phoneDigits = phone.replace(/\D/g, '');
  const program = String(req.body.program || '').trim();
  const idType = String(req.body.idType || '');
  if (!firstName || firstName.length > 60 || !lastName || lastName.length > 60) {
    return res.status(400).json({ error: 'Enter a first and last name, each no longer than 60 characters.' });
  }
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!/^[+()0-9 .-]{7,30}$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    return res.status(400).json({ error: 'Please enter a valid phone number.' });
  }
  if (!['Diploma in Computer Science', 'Diploma in Software Engineering', 'Diploma in SEO', 'Diploma in Care-Giving', 'Degree in Health Sciences'].includes(program)) {
    return res.status(400).json({ error: 'Select a valid institute program.' });
  }
  if (req.body.idDocument && !['national_id', 'passport'].includes(idType)) return res.status(400).json({ error: 'Select a valid identity document type.' });
  if (req.body.consent !== true) return res.status(400).json({ error: 'Consent is required to submit enrollment information.' });

  let photo;
  let idDocument = null;
  try {
    photo = parseImageDataUrl(req.body.photo, 'Enrollment photo', 2 * 1024 * 1024);
    if (req.body.idDocument) idDocument = parseImageDataUrl(req.body.idDocument, 'Identity document', 5 * 1024 * 1024);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const enrollments = readEnrollments();
  const existing = enrollments.find((enrollment) => enrollment.email === email);
  if (existing && existing.status !== 'rejected') {
    return res.status(409).json({
      error: existing.status === 'approved'
        ? 'This email already has an approved enrollment. Create or sign in to your student account.'
        : 'An enrollment with this email is already awaiting review.',
    });
  }

  const id = existing ? existing.id : crypto.randomUUID();
  const documents = { photo: saveEnrollmentDocument(id, 'photo', photo) };
  if (idDocument) {
    documents.id = saveEnrollmentDocument(id, 'id', idDocument);
  } else {
    for (const extension of ['jpg', 'png', 'webp']) {
      const staleIdDocument = path.join(DOCUMENTS_DIR, `${id}-id.${extension}`);
      if (fs.existsSync(staleIdDocument)) fs.unlinkSync(staleIdDocument);
    }
  }
  const enrollment = {
    id,
    name,
    email,
    phone,
    program,
    ...(idDocument ? { idType } : {}),
    consent: true,
    status: 'pending',
    submittedAt: new Date().toISOString(),
    documents,
  };
  if (existing) enrollments[enrollments.indexOf(existing)] = enrollment;
  else enrollments.push(enrollment);
  writeEnrollments(enrollments);
  res.status(201).json({ enrollment: { id, name, status: enrollment.status, submittedAt: enrollment.submittedAt } });
});

app.post('/api/enrollments/:enrollmentId/passcode', passcodeLimiter, (req, res) => {
  const enrollments = readEnrollments();
  const enrollment = enrollments.find((item) => item.id === req.params.enrollmentId);
  if (!enrollment) {
    return res.status(404).json({ error: 'Pending enrollment not found.' });
  }
  if (enrollment.passcodeHash && hasCurrentPasscode(enrollment)) {
    return res.status(409).json({ error: 'A passcode has already been generated for this enrollment. Use the saved passcode or contact enrollment staff.' });
  }
  if (enrollment.status !== 'pending') {
    const canRenewExpiredApproval = enrollment.status === 'approved' &&
      enrollment.passcodeStatus === 'approved' &&
      !hasCurrentPasscode(enrollment);
    if (!canRenewExpiredApproval) {
      return res.status(409).json({ error: 'This enrollment is already approved or closed. Contact enrollment staff for help.' });
    }
    enrollment.status = 'pending';
  }

  const passcode = crypto.randomBytes(12).toString('hex').toUpperCase();
  enrollment.passcodeHash = crypto.createHash('sha256').update(passcode).digest('hex');
  enrollment.passcodeStatus = 'pending';
  enrollment.passcodeIssuedAt = new Date().toISOString();
  enrollment.passcodeExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  writeEnrollments(enrollments);
  res.status(201).json({ passcode, expiresAt: enrollment.passcodeExpiresAt });
});

// Link a Firebase account to an approved enrollment or an existing legacy account.
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const identity = await verifyFirebaseToken(req);
    const email = normalizeEmail(identity.email);
    const uid = identity.uid;
    const students = readStudents();
    const existing = students.find((student) => student.id === uid || normalizeEmail(student.email) === email);
    if (existing) {
      if (existing.id !== uid && identity.email_verified) {
        existing.id = uid;
        delete existing.passwordHash;
        writeStudents(students);
        return res.json({ student: publicStudent(existing), linkedLegacyAccount: true });
      } else if (existing.id !== uid) {
        return res.status(403).json({ error: 'Verify your email address before linking this existing account.' });
      } else {
        return res.status(409).json({ error: 'An account with this email is already registered.' });
      }
    }

    let name = String(req.body.name || '').trim();
    let enrollmentToConsume = null;
    let enrollmentProfile = null;
    if (isClassroomStaff(email) || verifierEmails.has(email)) {
      if (!hasValidStaffSetupToken(req.body.staffSetupToken)) {
        return res.status(403).json({ error: 'A valid institute staff setup key is required to create this account.' });
      }
      if (!name || name.length > 100) return res.status(400).json({ error: 'Please enter your full name.' });
    } else {
      const enrollment = findEnrollmentByEmail(email);
      const passcode = String(req.body.approvalCode || '').replace(/[\s-]/g, '').toUpperCase();
      const suppliedHash = crypto.createHash('sha256').update(passcode).digest();
      const storedHash = enrollment && enrollment.passcodeHash ? Buffer.from(enrollment.passcodeHash, 'hex') : Buffer.alloc(32);
      const passcodeMatches = storedHash.length === suppliedHash.length && crypto.timingSafeEqual(storedHash, suppliedHash);
      if (!enrollment || enrollment.status !== 'approved' || enrollment.passcodeStatus !== 'approved' ||
          !hasCurrentPasscode(enrollment) || !passcodeMatches) {
        return res.status(403).json({ error: 'Enter the valid passcode approved by enrollment staff. Your enrollment must also be approved.' });
      }
      name = enrollment.name;
      enrollmentToConsume = { id: enrollment.id, passcodeHash: suppliedHash.toString('hex') };
    }

    let enrollmentRecords;
    if (enrollmentToConsume) {
      enrollmentRecords = readEnrollments();
      const enrollment = enrollmentRecords.find((item) => item.id === enrollmentToConsume.id);
      if (!enrollment || enrollment.status !== 'approved' || enrollment.passcodeStatus !== 'approved' ||
          !hasCurrentPasscode(enrollment) || enrollment.passcodeHash !== enrollmentToConsume.passcodeHash) {
        return res.status(409).json({ error: 'This approval passcode has already been used or expired.' });
      }
      enrollment.passcodeStatus = 'used';
      enrollment.passcodeUsedAt = new Date().toISOString();
      enrollmentProfile = {
        id: enrollment.id,
        phone: enrollment.phone,
        program: enrollment.program,
        submittedAt: enrollment.submittedAt,
      };
    }

    const student = {
      id: uid,
      name,
      email,
      ...(enrollmentProfile ? {
        phone: enrollmentProfile.phone,
        program: enrollmentProfile.program,
        enrollmentId: enrollmentProfile.id,
        enrolledAt: enrollmentProfile.submittedAt,
      } : {}),
      createdAt: new Date().toISOString(),
    };
    students.push(student);
    writeStudents(students);
    if (enrollmentRecords) writeEnrollments(enrollmentRecords);
    res.status(201).json({ student: publicStudent(student) });
  } catch (error) {
    respondAuthError(res, error);
  }
});

// Verify Firebase sign-in, enforce enrollment access, then issue the site's HTTP-only session cookie.
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const identity = await verifyFirebaseToken(req);
    if (!identity.email_verified) {
      return res.status(403).json({ error: 'Verify your email address before signing in.' });
    }
    const email = normalizeEmail(identity.email);
    const students = readStudents();
    let student = students.find((item) => item.id === identity.uid);
    if (!student) {
      student = students.find((item) => normalizeEmail(item.email) === email);
      if (student) {
        student.id = identity.uid;
        delete student.passwordHash;
        writeStudents(students);
      }
    }
    if (!student) return res.status(403).json({ error: 'Create your account with your approved enrollment passcode first.' });
    if (!isClassroomStaff(email) && !verifierEmails.has(email)) {
      const enrollment = findEnrollmentByEmail(email);
      if (!enrollment || enrollment.status !== 'approved') {
        return res.status(403).json({ error: 'Your student enrollment is not approved. Contact the institute for help.' });
      }
    }
    issueSession(res, student);
    res.json({ student: publicStudent(student) });
  } catch (error) {
    respondAuthError(res, error);
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'strict', secure: IS_PROD });
  res.json({ ok: true });
});

// Current signed-in student
app.get('/api/auth/me', requireAuth, (req, res) => {
  const student = readStudents().find((s) => s.id === req.user.sub);
  if (!student) return res.status(401).json({ error: 'Not authenticated.' });
  res.json({ student: publicStudent(student) });
});

app.get('/api/enrollments/pending', requireVerifier, (req, res) => {
  const enrollments = readEnrollments()
    .filter((enrollment) => enrollment.status === 'pending')
    .map(({ id, name, email, phone, program, idType, submittedAt, passcodeStatus, passcodeIssuedAt, passcodeExpiresAt }) => ({
      id, name, email, phone, program, idType, submittedAt,
      passcodeStatus: passcodeExpiresAt && !hasCurrentPasscode({ passcodeExpiresAt }) ? 'expired' : (passcodeStatus || 'not_requested'),
      passcodeIssuedAt,
    }))
    .sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));
  res.json({ enrollments });
});

app.get('/api/enrollments/:enrollmentId/documents/:kind', requireVerifier, (req, res) => {
  const enrollment = readEnrollments().find((item) => item.id === req.params.enrollmentId);
  const kind = req.params.kind;
  const document = enrollment && ['photo', 'id'].includes(kind) && enrollment.documents[kind];
  const extension = document && { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[document.mimeType];
  if (!document || !extension || document.fileName !== `${enrollment.id}-${kind}.${extension}`) {
    return res.status(404).json({ error: 'Enrollment document not found.' });
  }
  const encrypted = fs.readFileSync(path.join(DOCUMENTS_DIR, document.fileName));
  const image = decryptDocument(encrypted, `${enrollment.id}:${req.params.kind}`);
  res.set({
    'Cache-Control': 'no-store',
    'Content-Type': document.mimeType,
    'Content-Disposition': 'inline',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(image);
});

app.post('/api/enrollments/:enrollmentId/review', requireVerifier, reviewLimiter, (req, res) => {
  const status = String(req.body.status || '');
  const note = String(req.body.note || '').trim();
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Choose approved or rejected.' });
  }
  if (note.length > 500) return res.status(400).json({ error: 'Review notes must be 500 characters or fewer.' });
  const enrollments = readEnrollments();
  const enrollment = enrollments.find((item) => item.id === req.params.enrollmentId);
  if (!enrollment) return res.status(404).json({ error: 'Enrollment not found.' });
  if (enrollment.status !== 'pending') return res.status(409).json({ error: 'This enrollment has already been reviewed.' });
  if (status === 'approved' &&
      (enrollment.passcodeStatus !== 'pending' || !hasCurrentPasscode(enrollment))) {
    return res.status(409).json({ error: 'The student must generate a current approval passcode before staff can approve this enrollment.' });
  }

  enrollment.status = status;
  if (status === 'approved') enrollment.passcodeStatus = 'approved';
  if (status === 'rejected') enrollment.passcodeStatus = 'rejected';
  enrollment.reviewedAt = new Date().toISOString();
  enrollment.reviewedBy = req.student.email;
  enrollment.reviewNote = note;
  writeEnrollments(enrollments);
  res.json({ enrollment: { id: enrollment.id, status: enrollment.status } });
});

// Classroom access and messages are available only to registered, signed-in accounts.
app.get('/api/classroom/access', requireRegisteredStudent, (req, res) => {
  res.json({ student: publicStudent(req.student), role: classroomRole(req.student) });
});

app.get('/api/classroom/posts', requireRegisteredStudent, async (req, res) => {
  try {
    const posts = await getClassroomPosts(getFirebaseServices().firestore);
    res.json({ posts });
  } catch (error) {
    console.error('Could not load classroom posts from Firestore:', error);
    res.status(503).json({ error: 'The classroom is temporarily unavailable.' });
  }
});

app.post('/api/classroom/posts', requireRegisteredStudent, requireClassroomInstructor, classroomLimiter, async (req, res) => {
  const content = String(req.body.content || '').trim();
  if (!content || content.length > 2000) {
    return res.status(400).json({ error: 'A post must be between 1 and 2,000 characters.' });
  }
  const post = {
    id: crypto.randomUUID(),
    author: classroomAuthor(req.student),
    content,
    createdAt: new Date().toISOString(),
    comments: [],
  };
  try {
    const firestore = getFirebaseServices().firestore;
    await migrateLegacyClassroomPosts(firestore);
    await firestore.collection('classroomPosts').doc(post.id).create({
      author: post.author,
      content: post.content,
      createdAt: post.createdAt,
    });
    res.status(201).json({ post });
  } catch (error) {
    console.error('Could not save classroom post to Firestore:', error);
    res.status(503).json({ error: 'The post could not be saved. Please try again.' });
  }
});

app.post('/api/classroom/posts/:postId/comments', requireRegisteredStudent, classroomLimiter, async (req, res) => {
  const content = String(req.body.content || '').trim();
  if (!content || content.length > 1000) {
    return res.status(400).json({ error: 'A comment must be between 1 and 1,000 characters.' });
  }
  const comment = {
    id: crypto.randomUUID(),
    author: classroomAuthor(req.student),
    content,
    createdAt: new Date().toISOString(),
    replies: [],
  };
  try {
    const firestore = getFirebaseServices().firestore;
    await migrateLegacyClassroomPosts(firestore);
    const postRef = firestore.collection('classroomPosts').doc(req.params.postId);
    if (!(await postRef.get()).exists) return res.status(404).json({ error: 'Classroom post not found.' });
    await postRef.collection('comments').doc(comment.id).create({
      author: comment.author,
      content: comment.content,
      createdAt: comment.createdAt,
    });
    res.status(201).json({ comment });
  } catch (error) {
    console.error('Could not save classroom comment to Firestore:', error);
    res.status(503).json({ error: 'The comment could not be saved. Please try again.' });
  }
});

app.post('/api/classroom/posts/:postId/comments/:commentId/replies', requireRegisteredStudent, classroomLimiter, async (req, res) => {
  const content = String(req.body.content || '').trim();
  if (!content || content.length > 1000) {
    return res.status(400).json({ error: 'A reply must be between 1 and 1,000 characters.' });
  }
  const reply = {
    id: crypto.randomUUID(),
    author: classroomAuthor(req.student),
    content,
    createdAt: new Date().toISOString(),
  };
  try {
    const firestore = getFirebaseServices().firestore;
    await migrateLegacyClassroomPosts(firestore);
    const commentRef = firestore
      .collection('classroomPosts').doc(req.params.postId)
      .collection('comments').doc(req.params.commentId);
    if (!(await commentRef.get()).exists) return res.status(404).json({ error: 'Classroom comment not found.' });
    await commentRef.collection('replies').doc(reply.id).create({
      author: reply.author,
      content: reply.content,
      createdAt: reply.createdAt,
    });
    res.status(201).json({ reply });
  } catch (error) {
    console.error('Could not save classroom reply to Firestore:', error);
    res.status(503).json({ error: 'The reply could not be saved. Please try again.' });
  }
});

// ---- Static site (whitelisted so server code and data are never exposed) ----
const ROOT = __dirname;
app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
app.get(/^\/([a-z0-9-]+\.(?:html|css|js))$/i, (req, res, next) => {
  const file = req.params[0];
  if (file === 'server.js') return next();
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) return next();
  res.sendFile(full);
});

app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

app.listen(PORT, () => console.log(`Softwaresfast running at http://localhost:${PORT}`));
