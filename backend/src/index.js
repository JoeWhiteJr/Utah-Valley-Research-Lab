const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const pinoHttp = require('pino-http');
const logger = require('./config/logger');
const db = require('./config/database');
const socketService = require('./services/socketService');

const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const actionRoutes = require('./routes/actions');
const categoryRoutes = require('./routes/categories');
const fileRoutes = require('./routes/files');
const noteRoutes = require('./routes/notes');
const meetingRoutes = require('./routes/meetings');
const userRoutes = require('./routes/users');
const applicationRoutes = require('./routes/applications');
const chatRoutes = require('./routes/chats');
const adminRoutes = require('./routes/admin');
const notificationRoutes = require('./routes/notifications');
const aiRoutes = require('./routes/ai');
const publicRoutes = require('./routes/public');
const calendarRoutes = require('./routes/calendar');
const contactRoutes = require('./routes/contact');
const searchRoutes = require('./routes/search');
const commentRoutes = require('./routes/comments');
const activityRoutes = require('./routes/activity');
const trashRoutes = require('./routes/trash');
const folderRoutes = require('./routes/folders');
const plannerRoutes = require('./routes/planner');
const assistantRoutes = require('./routes/assistant');
const personalNoteRoutes = require('./routes/personalNotes');
const bookClubRoutes = require('./routes/bookClub');
const recommendationRoutes = require('./routes/recommendations');
const vvcRoutes = require('./routes/vvc');
const labDashboardRoutes = require('./routes/labDashboard');
const studyRoutes = require('./routes/study');
const { startRetentionSchedule } = require('./services/studyRetention');
const { publicRouter: siteContentPublicRoutes, adminRouter: siteContentAdminRoutes } = require('./routes/siteContent');
const { createLimiter } = require('./middleware/rateLimiter');

const app = express();
const PORT = process.env.PORT || 3001;

// Trust proxy (behind Nginx)
app.set('trust proxy', 1);

// Security headers
app.use(helmet());

// Structured HTTP request logging
app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));

// Middleware
app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    const allowed = process.env.CORS_ORIGIN;
    if (!allowed || allowed === '*') {
      if (process.env.NODE_ENV === 'production') {
        // In production, reject wildcard/unset CORS -- require explicit origins
        logger.warn('CORS_ORIGIN is wildcard or unset in production. Rejecting unknown origin: ' + origin);
        return callback(null, false);
      }
      // In non-production, allow any origin but mirror it back
      // (credentials: true requires a specific origin, not '*')
      return callback(null, origin);
    }
    // Support comma-separated origins
    const origins = allowed.split(',').map(o => o.trim());
    if (origins.includes(origin)) {
      return callback(null, origin);
    }
    return callback(null, false);
  },
  credentials: true
}));
app.use(express.json({ limit: '64kb' }));
app.use(express.urlencoded({ extended: true }));

// Serve public assets (cover images, avatars, resources) with S3 fallback.
// When the local file is present we sendFile() with a one-day cache. When the
// local file is missing but S3 is configured we redirect to a short-lived
// presigned URL. Otherwise 404. Other file uploads (project documents, chat
// attachments, etc.) remain behind authenticated API endpoints.
const fs = require('fs');
const s3Storage = require('./services/s3StorageService');
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '../uploads');

function makeStaticWithS3Fallback(subdir, s3ContentType) {
  return async (req, res) => {
    // path.basename strips any traversal segments so a request like
    // /uploads/covers/../../etc/passwd can only ever resolve to "passwd".
    const safeName = path.basename(req.path);
    const localPath = path.join(uploadDir, subdir, safeName);
    if (fs.existsSync(localPath)) {
      res.set('Cache-Control', 'public, max-age=86400');
      return res.sendFile(localPath);
    }
    if (s3Storage.isEnabled()) {
      try {
        const s3Key = `${subdir}/${safeName}`;
        const exists = await s3Storage.exists(s3Key);
        if (exists) {
          const url = await s3Storage.getPresignedViewUrl(s3Key, s3ContentType, 3600);
          return res.redirect(url);
        }
      } catch (err) {
        logger.error({ err, subdir, safeName }, 'S3 static fallback error');
      }
    }
    res.status(404).json({ error: { message: 'Not found' } });
  };
}

app.use('/uploads/covers', makeStaticWithS3Fallback('covers', 'image/jpeg'));
app.use('/uploads/avatars', makeStaticWithS3Fallback('avatars', 'image/jpeg'));
app.use('/uploads/resources', makeStaticWithS3Fallback('resources', 'application/octet-stream'));

// Rate limiting
// Router-level backstop for /api/auth/* — generous IP-only bucket so a refresh-heavy
// SPA (calling /me on every focus/visibility change) can't self-lock. The strict
// per-email loginLimiter on POST /login does the actual credential-stuffing defense.
const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60,
  message: 'Too many requests, please try again later'
});

const apiLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 100,
  message: 'Too many requests, please try again later'
});

// API Routes
app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/actions', actionRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/notes', noteRoutes);
app.use('/api/meetings', meetingRoutes);
app.use('/api/users', userRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api/trash', trashRoutes);
app.use('/api/folders', folderRoutes);
app.use('/api/planner', plannerRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/personal-notes', personalNoteRoutes);
app.use('/api/book-club', bookClubRoutes);
app.use('/api/recommendations', recommendationRoutes);
app.use('/api/vvc', vvcRoutes);
app.use('/api/lab-dashboard', labDashboardRoutes);
app.use('/api/study', studyRoutes);
app.use('/api/public', siteContentPublicRoutes);
app.use('/api/admin', siteContentAdminRoutes);

// Health check with DB connectivity verification
app.get('/api/health', async (req, res) => {
  try {
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('DB health check timeout')), 2000)
    );
    await Promise.race([db.query('SELECT 1'), timeoutPromise]);
    res.json({ status: 'ok', db: 'ok', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', db: 'error', timestamp: new Date().toISOString() });
  }
});

// Error handling middleware
app.use((err, req, res, _next) => {
  logger.error({ err }, 'Unhandled error');

  // body-parser strict-mode rejects bare JSON `null`/numbers/strings with a
  // SyntaxError + status 400. Without this branch the generic fallback below
  // surfaced as "Internal server error" on the study landing page when a
  // frontend caller posted a `null` body. Return a clear 400 instead so the
  // failure is diagnosable from the client.
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({
      error: { message: 'Invalid JSON body' }
    });
  }

  res.status(err.status || 500).json({
    error: {
      message: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error',
      ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
    }
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: { message: 'Not found' } });
});

// Create HTTP server
const server = http.createServer(app);

// Initialize Socket.io
const SOCKET_CORS = process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*'
  ? process.env.CORS_ORIGIN.split(',').map(o => o.trim())
  : '*';
socketService.initialize(server, SOCKET_CORS);

// Graceful shutdown
const gracefulShutdown = (signal) => {
  logger.info({ signal }, 'Graceful shutdown initiated');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Only start server if not in test environment
if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, '0.0.0.0', () => {
    logger.info({ port: PORT }, 'Stats Lab API running');
    logger.info('Socket.io ready');
  });
  // Hourly automatic deletion of expired platform IDs and unfinished study
  // sessions (services/studyRetention.js).
  startRetentionSchedule();
}

module.exports = { app, server };
