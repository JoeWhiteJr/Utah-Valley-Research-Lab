import axios from 'axios'
import { toast } from '../store/toastStore'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'
// Base URL for static files (uploads)
const API_BASE_URL = API_URL.replace('/api', '')

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json'
  }
})

// Helper to get full URL for uploaded files
export const getUploadUrl = (path) => {
  if (!path) return null
  // If already a full URL, return as-is
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path
  }
  // Route chat uploads through the authenticated API endpoint
  if (path.startsWith('/uploads/chat/')) {
    const filename = path.replace('/uploads/chat/', '')
    return `${API_URL}/chats/uploads/${filename}`
  }
  // Prepend the backend base URL
  return `${API_BASE_URL}${path}`
}

// Fetch a chat upload file as an authenticated blob URL
export const fetchAuthenticatedBlobUrl = async (path) => {
  if (!path) return null
  try {
    const response = await api.get(`/chats/uploads/${path.replace('/uploads/chat/', '')}`, {
      responseType: 'blob'
    })
    return URL.createObjectURL(response.data)
  } catch {
    return null
  }
}

// Add auth token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Handle auth errors and surface server / network failures as toasts
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 403 && error.response?.data?.error?.code === 'ACCOUNT_DELETED') {
      localStorage.removeItem('token')
      window.location.href = '/access-revoked'
      return Promise.reject(error)
    }
    if (error.response?.status === 401) {
      // Don't redirect on auth endpoints (login/register) to avoid loops
      const url = error.config?.url || ''
      if (!url.includes('/auth/login') && !url.includes('/auth/register')) {
        localStorage.removeItem('token')
        // Use dynamic import to avoid circular dependency
        import('../store/authStore').then(({ useAuthStore }) => {
          useAuthStore.getState().logout()
        })
      }
      return Promise.reject(error)
    }

    // Surface 5xx and network failures as a global toast so users aren't
    // staring at a UI that silently rejected their click. Callers that
    // already render their own error UI can opt out by setting
    // `_silent: true` in the request config.
    const silent = error.config?._silent === true
    if (!silent) {
      const status = error.response?.status
      if (status >= 500) {
        const serverMessage = error.response?.data?.error?.message
        toast.error(serverMessage || 'Something went wrong on our end. Please try again.')
      } else if (!error.response) {
        // No response object means the request never completed: network
        // down, CORS failure, timeout, or request was cancelled (skip the
        // last one — cancellations are not user-facing failures).
        if (!axios.isCancel?.(error) && error.code !== 'ERR_CANCELED') {
          toast.error('Network error. Check your connection and try again.')
        }
      }
    }

    return Promise.reject(error)
  }
)

// Auth
export const authApi = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (token, password) => api.post('/auth/reset-password', { token, password }),
}

// Projects
export const projectsApi = {
  list: (status) => api.get('/projects', { params: { status } }),
  get: (id) => api.get(`/projects/${id}`),
  create: (data) => api.post('/projects', data),
  update: (id, data) => api.put(`/projects/${id}`, data),
  delete: (id) => api.delete(`/projects/${id}`),
  uploadCover: (id, formData) => api.post(`/projects/${id}/cover`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  getMembers: (id) => api.get(`/projects/${id}/members`),
  getMembershipStatus: (id) => api.get(`/projects/${id}/membership-status`),
  requestJoin: (id, message) => api.post(`/projects/${id}/join-request`, { message }),
  getJoinRequests: (id) => api.get(`/projects/${id}/join-requests`),
  reviewJoinRequest: (id, reqId, action) => api.put(`/projects/${id}/join-requests/${reqId}`, { action }),
  leaveProject: (id) => api.delete(`/projects/${id}/leave`),
  setLead: (id, userId) => api.put(`/projects/${id}/lead`, { user_id: userId }),
  addMember: (id, userId) => api.post(`/projects/${id}/members`, { user_id: userId }),
  togglePin: (id) => api.post(`/projects/${id}/pin`)
}

// Actions
export const actionsApi = {
  my: (filters) => api.get('/actions/my', { params: filters }),
  list: (projectId) => api.get(`/actions/project/${projectId}`),
  create: (projectId, data) => api.post(`/actions/project/${projectId}`, data),
  update: (id, data) => api.put(`/actions/${id}`, data),
  delete: (id) => api.delete(`/actions/${id}`),
  reorder: (items) => api.put('/actions/reorder', { items }),
  getProgress: (projectId) => api.get(`/actions/project/${projectId}/progress`)
}

// Categories
export const categoriesApi = {
  list: (projectId) => api.get(`/categories/project/${projectId}`),
  create: (projectId, data) => api.post(`/categories/project/${projectId}`, data),
  update: (id, data) => api.put(`/categories/${id}`, data),
  delete: (id) => api.delete(`/categories/${id}`)
}

// Files
export const filesApi = {
  list: (projectId, folderId) => api.get(`/files/project/${projectId}`, { params: folderId ? { folder_id: folderId } : undefined }),
  upload: (projectId, file, onUploadProgress) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post(`/files/project/${projectId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: onUploadProgress
        ? (progressEvent) => {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            )
            onUploadProgress(percentCompleted)
          }
        : undefined
    })
  },
  download: (id) => api.get(`/files/${id}/download`, { responseType: 'blob' }),
  delete: (id) => api.delete(`/files/${id}`),
  move: (fileId, folderId) => api.put(`/files/${fileId}/move`, { folder_id: folderId }),
  getViewUrl: (id) => api.get(`/files/${id}/view-url`),
  getPreviewHtml: (id) => api.get(`/files/${id}/preview`, { responseType: 'text' })
}

// Folders
export const foldersApi = {
  list: (projectId) => api.get(`/folders/project/${projectId}`),
  create: (projectId, data) => api.post(`/folders/project/${projectId}`, data),
  rename: (id, name) => api.put(`/folders/${id}`, { name }),
  move: (id, parentId) => api.put(`/folders/${id}/move`, { parent_id: parentId }),
  delete: (id) => api.delete(`/folders/${id}`)
}

// Personal Notes (private, not project-scoped)
export const personalNotesApi = {
  list: () => api.get('/personal-notes'),
  create: (data) => api.post('/personal-notes', data),
  update: (id, data) => api.put(`/personal-notes/${id}`, data),
  delete: (id) => api.delete(`/personal-notes/${id}`),
}

// Book Club
export const bookClubApi = {
  list: () => api.get('/book-club'),
  create: (data) => api.post('/book-club', data),
  update: (id, data) => api.put(`/book-club/${id}`, data),
  delete: (id) => api.delete(`/book-club/${id}`),
  setCurrent: (id, data) => api.post(`/book-club/${id}/set-current`, data),
  shelve: (id) => api.post(`/book-club/${id}/shelve`),
  moveToUpcoming: (id) => api.post(`/book-club/${id}/move-to-upcoming`),
  vote: (id) => api.post(`/book-club/${id}/vote`),
  removeVote: (id) => api.delete(`/book-club/${id}/vote`),
  updateMeeting: (id, data) => api.put(`/book-club/${id}/meeting`, data),
  uploadAudio: (id, audioFile) => {
    const formData = new FormData()
    formData.append('audio', audioFile)
    return api.put(`/book-club/${id}/audio`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  getAudio: (id) => api.get(`/book-club/${id}/audio`, { responseType: 'blob' }),
}

// VVC (Vasu's Vibe Coding)
export const vvcApi = {
  list: () => api.get('/vvc'),
  create: (data) => api.post('/vvc', data),
  update: (id, data) => api.put(`/vvc/${id}`, data),
  delete: (id) => api.delete(`/vvc/${id}`),
  uploadVideo: (id, videoFile, onProgress) => {
    const formData = new FormData()
    formData.append('video', videoFile)
    return api.put(`/vvc/${id}/video`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: onProgress
        ? (progressEvent) => {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            )
            onProgress(percentCompleted)
          }
        : undefined
    })
  },
  getVideo: (id) => api.get(`/vvc/${id}/video`, { responseType: 'blob' }),
  uploadImages: (id, files) => {
    const formData = new FormData()
    files.forEach(f => formData.append('images', f))
    return api.post(`/vvc/${id}/images`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  getImageUrl: (sessionId, imageId) => `${API_URL}/vvc/${sessionId}/images/${imageId}`,
  deleteImage: (sessionId, imageId) => api.delete(`/vvc/${sessionId}/images/${imageId}`),
  getResources: () => api.get('/vvc/resources'),
  updateResource: (key, value) => api.put('/vvc/resources', { key, value }),
  // Member projects
  listProjects: () => api.get('/vvc/projects'),
  createProject: (data) => api.post('/vvc/projects', data),
  updateProject: (id, data) => api.put(`/vvc/projects/${id}`, data),
  deleteProject: (id) => api.delete(`/vvc/projects/${id}`),
  uploadScreenshot: (id, file) => {
    const formData = new FormData()
    formData.append('screenshot', file)
    return api.put(`/vvc/projects/${id}/screenshot`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  getScreenshotUrl: (id) => `${API_URL}/vvc/projects/${id}/screenshot`,
}

// Notes
export const notesApi = {
  list: (projectId, search) => api.get(`/notes/project/${projectId}`, { params: search ? { search } : undefined }),
  get: (id) => api.get(`/notes/${id}`),
  create: (projectId, data) => api.post(`/notes/project/${projectId}`, data),
  update: (id, data) => api.put(`/notes/${id}`, data),
  delete: (id) => api.delete(`/notes/${id}`),
  togglePin: (noteId) => api.post(`/notes/${noteId}/pin`),
  toggleProjectPin: (noteId) => api.post(`/notes/${noteId}/pin-project`)
}

// Meetings
export const meetingsApi = {
  list: (projectId) => api.get(`/meetings/project/${projectId}`),
  get: (id) => api.get(`/meetings/${id}`),
  create: (projectId, data, audioFile) => {
    const formData = new FormData()
    formData.append('title', data.title)
    if (data.recorded_at) formData.append('recorded_at', data.recorded_at)
    if (data.notes) formData.append('notes', data.notes)
    if (audioFile) formData.append('audio', audioFile)
    return api.post(`/meetings/project/${projectId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  update: (id, data) => api.put(`/meetings/${id}`, data),
  delete: (id) => api.delete(`/meetings/${id}`),
  transcribe: (id) => api.post(`/meetings/${id}/transcribe`),
  getAudio: (id) => api.get(`/meetings/${id}/audio`, { responseType: 'blob' }),
  uploadAudio: (id, audioFile) => {
    const formData = new FormData()
    formData.append('audio', audioFile)
    return api.put(`/meetings/${id}/audio`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  }
}

// Users
export const usersApi = {
  list: () => api.get('/users'),
  team: () => api.get('/users/team'),
  get: (id) => api.get(`/users/${id}`),
  updateProfile: (data) => api.put('/users/profile', data),
  changePassword: (data) => api.put('/users/password', data),
  updateRole: (id, role) => api.put(`/users/${id}/role`, { role }),
  delete: (id) => api.delete(`/users/${id}`),
  getPreferences: () => api.get('/users/preferences'),
  updatePreferences: (data) => api.put('/users/preferences', data),
  getStreak: () => api.get('/users/streak'),
  blockUser: (userId) => api.post(`/users/${userId}/block`),
  uploadAvatar: (file) => {
    const formData = new FormData()
    formData.append('avatar', file)
    return api.post('/users/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
}

// Chat
export const chatApi = {
  listRooms: () => api.get('/chats'),
  createRoom: (data) => api.post('/chats', data),
  getRoom: (id) => api.get(`/chats/${id}`),
  getMessages: (roomId, { limit, before } = {}) =>
    api.get(`/chats/${roomId}/messages`, { params: { limit, before } }),
  sendMessage: (roomId, data) => api.post(`/chats/${roomId}/messages`, data),
  deleteMessage: (roomId, messageId) =>
    api.delete(`/chats/${roomId}/messages/${messageId}`),
  editMessage: (roomId, messageId, content) =>
    api.put(`/chats/${roomId}/messages/${messageId}`, { content }),
  addMembers: (roomId, userIds) =>
    api.post(`/chats/${roomId}/members`, { userIds }),
  removeMember: (roomId, userId) =>
    api.delete(`/chats/${roomId}/members/${userId}`),
  markRead: (roomId) => api.put(`/chats/${roomId}/read`),
  renameRoom: (roomId, name) => api.put(`/chats/${roomId}`, { name }),
  deleteRoom: (roomId) => api.delete(`/chats/${roomId}`),
  toggleMute: (roomId) => api.put(`/chats/${roomId}/mute`),
  markUnread: (roomId) => api.put(`/chats/${roomId}/mark-unread`),
  togglePin: (roomId) => api.put(`/chats/${roomId}/pin`),
  toggleArchive: (roomId) => api.put(`/chats/${roomId}/archive`),
  searchMessages: (roomId, query) => api.get(`/chats/${roomId}/messages/search`, { params: { q: query } }),
  getMedia: (roomId, type) => api.get(`/chats/${roomId}/media`, { params: { type } }),
  listArchivedRooms: () => api.get('/chats', { params: { archived: true } }),
  uploadRoomImage: (roomId, file) => {
    const formData = new FormData()
    formData.append('image', file)
    return api.post(`/chats/${roomId}/image`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  // Reactions
  toggleReaction: (roomId, messageId, emoji) =>
    api.post(`/chats/${roomId}/messages/${messageId}/reactions`, { emoji }),
  getReactions: (roomId, messageId) =>
    api.get(`/chats/${roomId}/messages/${messageId}/reactions`),
  uploadAudio: (roomId, audioFile, duration) => {
    const formData = new FormData()
    formData.append('audio', audioFile)
    formData.append('duration', String(duration || 0))
    return api.post(`/chats/${roomId}/audio`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  // File upload for chat
  uploadFile: (roomId, file, onUploadProgress) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post(`/chats/${roomId}/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: onUploadProgress
        ? (progressEvent) => {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            )
            onUploadProgress(percentCompleted)
          }
        : undefined
    })
  },
  // Project chat room
  getProjectRoom: (projectId) => api.get(`/chats/project/${projectId}`)
}

// Applications
export const applicationsApi = {
  submit: (data) => api.post('/applications', data),
  list: (status) => api.get('/applications', { params: { status } }),
  get: (id) => api.get(`/applications/${id}`),
  approve: (id, role) => api.put(`/applications/${id}/approve`, { role }),
  reject: (id, reason) => api.put(`/applications/${id}/reject`, { reason }),
  updateNotes: (id, notes) => api.put(`/applications/${id}/notes`, { notes }),
  delete: (id) => api.delete(`/applications/${id}`),
  bulk: (ids, action, reason) =>
    api.post('/applications/bulk', { ids, action, reason })
}

// Admin
export const adminApi = {
  getStats: () => api.get('/admin/stats'),
  getAuditLog: ({ limit, offset, action, entity_type } = {}) =>
    api.get('/admin/audit-log', { params: { limit, offset, action, entity_type } }),
  searchUsers: (q, role) =>
    api.get('/admin/users/search', { params: { q, role } }),
  getApplicationTrends: () => api.get('/admin/applications/trends'),
  getPublishedProjects: () => api.get('/admin/published-projects'),
  publishProject: (data) => api.post('/admin/publish-project', data),
  updatePublishedProject: (id, data) => api.put(`/admin/published-projects/${id}`, data),
  unpublishProject: (id) => api.delete(`/admin/published-projects/${id}`),
  getAllSiteContent: () => api.get('/admin/site-content'),
  updateSiteContent: (section, key, value) => api.put(`/admin/site-content/${section}`, { key, value }),
  getTeamMembers: () => api.get('/admin/team-members'),
  createTeamMember: (data) => api.post('/admin/team-members', data),
  updateTeamMember: (id, data) => api.put(`/admin/team-members/${id}`, data),
  deleteTeamMember: (id) => api.delete(`/admin/team-members/${id}`),
}

// Public (no auth)
export const publicApi = {
  getProjects: () => api.get('/public/projects'),
  getSiteContent: (section) => api.get(`/public/site-content/${section}`),
  getTeam: () => api.get('/public/team'),
}

// Notifications
export const notificationsApi = {
  list: ({ limit, offset, unread_only } = {}) =>
    api.get('/notifications', { params: { limit, offset, unread_only } }),
  getUnreadCount: () => api.get('/notifications/unread-count'),
  getUnreadCountsByType: () => api.get('/notifications/unread-counts-by-type'),
  markRead: (id) => api.put(`/notifications/${id}/read`),
  markReadByType: (referenceType) => api.put(`/notifications/read-by-type/${referenceType}`),
  markAllRead: () => api.put('/notifications/read-all'),
  delete: (id) => api.delete(`/notifications/${id}`)
}

// AI
export const aiApi = {
  getStatus: () => api.get('/ai/status'),
  chat: (message, context) => api.post('/ai/chat', { message, context }),
  reviewApplication: (applicationId) =>
    api.post('/ai/review-application', { applicationId }),
  summarizeChat: (roomId, messageCount) =>
    api.post('/ai/summarize-chat', { roomId, messageCount }),
  adminSummary: (dateRange) =>
    api.post('/ai/admin-summary', { dateRange }),
  summarizeProject: (projectId) =>
    api.post('/ai/summarize-project', { projectId }),
  summarizeDashboard: () =>
    api.post('/ai/summarize-dashboard')
}

// Planner
export const plannerApi = {
  getToday: () => api.get('/planner/today'),
  generate: (force) => api.post('/planner/generate', { force }),
  toggleStep: (stepId) => api.put(`/planner/steps/${stepId}/toggle`),
  respondToCheckin: (checkinId, responses) => api.post('/planner/checkin/respond', { checkinId, responses }),
  dismissCheckin: (checkinId) => api.post('/planner/checkin/dismiss', { checkinId }),
  getHistory: (params) => api.get('/planner/history', { params }),
  generateWeeklyReview: () => api.post('/planner/weekly-review'),
  getWeeklyReview: () => api.get('/planner/weekly-review'),
}

// Calendar
export const calendarApi = {
  listEvents: (params) => api.get('/calendar/events', { params }),
  getEvent: (id) => api.get(`/calendar/events/${id}`),
  createEvent: (data) => api.post('/calendar/events', data),
  updateEvent: (id, data) => api.put(`/calendar/events/${id}`, data),
  deleteEvent: (id) => api.delete(`/calendar/events/${id}`),
  moveEvent: (id, data) => api.patch(`/calendar/events/${id}/move`, data),
  listCategories: (scope) => api.get('/calendar/categories', { params: { scope } }),
  createCategory: (data) => api.post('/calendar/categories', data),
  updateCategory: (id, data) => api.put(`/calendar/categories/${id}`, data),
  deleteCategory: (id) => api.delete(`/calendar/categories/${id}`),
  rsvp: (eventId, status) => api.post(`/calendar/events/${eventId}/attend`, { status }),
  getDeadlines: (start, end) => api.get('/calendar/events/deadlines', { params: { start, end } }),
}

// Search
export const searchApi = {
  search: (q) => api.get('/search', { params: { q } })
}

// Comments
export const commentsApi = {
  list: (actionId) => api.get(`/comments/actions/${actionId}/comments`),
  create: (actionId, content) => api.post(`/comments/actions/${actionId}/comments`, { content }),
  delete: (actionId, commentId) => api.delete(`/comments/actions/${actionId}/comments/${commentId}`),
  counts: (projectId) => api.get(`/comments/project/${projectId}/comment-counts`)
}

// Trash (admin)
export const trashApi = {
  list: () => api.get('/trash'),
  restore: (type, id) => api.post(`/trash/${type}/${id}/restore`),
  permanentDelete: (type, id) => api.delete(`/trash/${type}/${id}`)
}

// Activity
export const activityApi = {
  list: (params) => api.get('/activity', { params })
}

// AI Research Assistant
export const assistantApi = {
  getStatus: () => api.get('/assistant/status'),
  createConversation: (projectId, title) =>
    api.post('/assistant/conversations', { projectId, title }),
  listConversations: () => api.get('/assistant/conversations'),
  getConversation: (id) => api.get(`/assistant/conversations/${id}`),
  deleteConversation: (id) => api.delete(`/assistant/conversations/${id}`),
  sendMessage: (conversationId, message) =>
    api.post(`/assistant/conversations/${conversationId}/messages`, { message }),
}

// Recommendations
export const recommendationsApi = {
  submit: (data) => api.post('/recommendations', data),
  list: (params) => api.get('/recommendations', { params }),
  getNewCount: () => api.get('/recommendations/new-count'),
  update: (id, data) => api.put(`/recommendations/${id}`, data),
  delete: (id) => api.delete(`/recommendations/${id}`)
}

// Lab Dashboard
export const labDashboardApi = {
  getNews: () => api.get('/lab-dashboard/news'),
  createNews: (data) => api.post('/lab-dashboard/news', data),
  updateNews: (id, data) => api.put(`/lab-dashboard/news/${id}`, data),
  deleteNews: (id) => api.delete(`/lab-dashboard/news/${id}`),
  getContent: () => api.get('/lab-dashboard/content'),
  updateContent: (key, value) => api.put('/lab-dashboard/content', { key, value }),
}

// Resources
export const resourcesApi = {
  getContent: () => api.get('/public/site-content/resources'),
  updateContent: (key, value) => api.put('/admin/site-content/resources', { key, value }),
  uploadFile: (file) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post('/lab-dashboard/resources/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },
  deleteFile: (filename) => api.delete(`/lab-dashboard/resources/file/${filename}`),
}

// Research study (effort-justification games at /study)
export const studyApi = {
  // slug is optional; when null the backend uses the most recently created active study.
  // Landing "Begin Study": writes nothing server-side, returns the study title
  // and the consent ticket that start() needs.
  begin: (slug = null) =>
    api.get('/study/begin', { params: slug ? { slug } : undefined }),
  // Called when the participant agrees on the consent screen; nothing is saved
  // before this (PD IRB revision 2026-11-28).
  // `platform` = { platform, pid, study_id, session_id } from the Prolific /
  // Qualtrics link (see pages/study/platformParams.js), or null for testers.
  start: (slug, consentTicket, platform = null) =>
    api.post(
      '/study/start',
      { consented: true, consent_ticket: consentTicket, ...(platform ? { platform } : {}) },
      { params: slug ? { slug } : undefined },
    ),
  // PD: base + bonus + total computed server-side from the saved rounds.
  paymentSummary: (participant_code) =>
    api.post('/study/payment-summary', { participant_code }),
  // The /consent endpoint is reused for the initial consent submit AND the
  // post-game demographics submit. Body shape decides which:
  //   { consented: true, demographics: null } → stamps consent_given_at
  //   { demographics: {...} }                  → records demographics only
  // Callers must pass the body explicitly so the backend's consent gate
  // (added in fix/study-finish-quota-poison) can tell them apart.
  consent: (participant_code, body = {}) =>
    api.post('/study/consent', { participant_code, ...body }),
  save: (participant_code, payload) =>
    api.post('/study/save', { participant_code, payload }),
  snapshot: (participant_code, payload) =>
    api.post('/study/snapshot', { participant_code, payload }),
  // Marks the session complete. Call ONLY from the Debrief page's Finish
  // button — calling earlier (e.g. on Demographics submit) re-creates the bug
  // where tab-close on Demographics leaves a "completed" row with empty
  // demographics.
  finish: (participant_code) =>
    api.post('/study/finish', { participant_code }),
  // Public listing of active studies for the homepage card + /participate page.
  listActiveStudies: () => api.get('/study/list', { _silent: true }),
  // participant_code is required as proof-of-participation; the backend
  // validates it but does NOT store it alongside the email — anonymity intact.
  followUp: (email, study_slug = null, participant_code = null) =>
    api.post('/study/follow-up', {
      email,
      ...(study_slug ? { study_slug } : {}),
      ...(participant_code ? { participant_code } : {}),
    }),
  stats: (slug = null) => api.get('/study/stats', { params: slug ? { slug } : undefined }),
  exportUrl: (experiment, slug = null) =>
    `${API_URL}/study/export/${experiment}${slug ? `?slug=${encodeURIComponent(slug)}` : ''}`,
  listParticipants: (params = {}) =>
    api.get('/study/participants', { params }),
  getParticipant: (code) => api.get(`/study/participants/${code}`),
  funnel: (slug) => api.get(`/study/${encodeURIComponent(slug)}/funnel`),
  limitHits: (slug) => api.get(`/study/${encodeURIComponent(slug)}/limit-hits`),
  // Admin: recruitment-platform completion settings, payment CSVs, ID purge.
  panelSettings: () => api.get('/study/panel-settings'),
  updatePanelSettings: (slug, body) =>
    api.put(`/study/${encodeURIComponent(slug)}/panel-settings`, body),
  paymentCsvUrl: (slug, kind) =>
    `${API_URL}/study/${encodeURIComponent(slug)}/payments/${kind}.csv`,
  purgePlatformIds: (days) => api.post('/study/platform-ids/purge', days ? { days } : {}),
}

export default api
