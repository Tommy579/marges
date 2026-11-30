import { createClient, type SupabaseClient, type User, type Session } from '@supabase/supabase-js';
import { STORAGE_KEYS, deleteCookie } from './persistence';

// Clés officielles du projet Supabase Marges
export const DEFAULT_SUPABASE_CONFIG = {
  URL: 'https://aejqzkoyxhzxavprgyxd.supabase.co',
  ANON_KEY: 'sb_publishable_64uddUzZQyNVozlAS7ZYAg_mwl9Hci-',
};

const STORAGE_KEY_URL = 'marges_supabase_url';
const STORAGE_KEY_ANON = 'marges_supabase_anon_key';

export function getSupabaseCredentials(): { url: string; anonKey: string; isConfigured: boolean } {
  if (typeof window === 'undefined') {
    return { url: DEFAULT_SUPABASE_CONFIG.URL, anonKey: DEFAULT_SUPABASE_CONFIG.ANON_KEY, isConfigured: true };
  }

  let storedUrl = localStorage.getItem(STORAGE_KEY_URL);
  let storedKey = localStorage.getItem(STORAGE_KEY_ANON);

  // Nettoyage automatique des valeurs factices ou obsolètes restées dans le navigateur
  if (storedUrl && (storedUrl.includes('xxxx.supabase.co') || storedUrl.includes('votre-projet') || !storedUrl.startsWith('http'))) {
    localStorage.removeItem(STORAGE_KEY_URL);
    storedUrl = null;
  }
  if (storedKey && (storedKey.includes('dummy') || storedKey.length < 15)) {
    localStorage.removeItem(STORAGE_KEY_ANON);
    storedKey = null;
  }

  const rawUrl =
    storedUrl ||
    (import.meta.env.PUBLIC_SUPABASE_URL as string) ||
    (import.meta.env.SUPABASE_URL as string) ||
    DEFAULT_SUPABASE_CONFIG.URL;
  const rawKey =
    storedKey ||
    (import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string) ||
    (import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY as string) ||
    (import.meta.env.SUPABASE_PUBLISHABLE_KEY as string) ||
    (import.meta.env.SUPABASE_ANON_KEY as string) ||
    DEFAULT_SUPABASE_CONFIG.ANON_KEY;

  const url = (rawUrl || DEFAULT_SUPABASE_CONFIG.URL).trim().replace(/\/+$/, '');
  const anonKey = (rawKey || DEFAULT_SUPABASE_CONFIG.ANON_KEY).trim();

  const isConfigured = Boolean(
    url &&
    !url.includes('xxxx.supabase.co') &&
    !url.includes('votre-projet') &&
    anonKey &&
    !anonKey.includes('dummy')
  );

  return { url, anonKey, isConfigured };
}

function validateSupabaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('URL Supabase manquante.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL Supabase invalide.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error("L'URL Supabase doit utiliser le protocole HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("L'URL Supabase ne doit pas contenir d'identifiants intégrés.");
  }
  return trimmed;
}

export function isValidSupabaseUrl(rawUrl: string): boolean {
  try {
    validateSupabaseUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

function disposeSupabaseInstance(): void {
  if (!supabaseInstance) return;
  try {
    supabaseInstance.auth.stopAutoRefresh();
  } catch {}
  supabaseInstance = null;
  supabaseInstanceUrl = '';
}

export function saveSupabaseCredentials(url: string, anonKey: string): void {
  const validUrl = validateSupabaseUrl(url);
  const cleanKey = String(anonKey || '').trim();
  if (!cleanKey || cleanKey.length < 15) {
    throw new Error('Clé publique (anon/publishable) Supabase invalide.');
  }
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_URL, validUrl);
  localStorage.setItem(STORAGE_KEY_ANON, cleanKey);
  disposeSupabaseInstance();
}

export function resetSupabaseCredentialsToDefault(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY_URL);
  localStorage.removeItem(STORAGE_KEY_ANON);
  disposeSupabaseInstance();
}

/**
 * Traduit les erreurs réseau Supabase (CORS, adblocker, domaine injoignable)
 * en explications limpides pour l'utilisateur.
 */
export function formatSupabaseError(err: any): string {
  if (!err) return 'Erreur inconnue';
  const msg = err.message || String(err);
  if (
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('Load failed') ||
    msg.includes('ERR_BLOCKED_BY_CLIENT') ||
    msg.includes('ERR_CONNECTION_REFUSED')
  ) {
    const creds = getSupabaseCredentials();
    return `Impossible de joindre le serveur Supabase (${creds.url}). Causes courantes : 1) Un bloqueur de publicité ou protection de navigation (Brave Shields, uBlock Origin, Privacy Badger) bloque les requêtes vers supabase.co : désactivez-le pour ce site ; 2) Connexion Internet interrompue ; 3) Anciens identifiants corrompus en mémoire locale.`;
  }
  return msg;
}

let supabaseInstance: SupabaseClient | null = null;
let supabaseInstanceUrl = '';

export function getSupabase(): SupabaseClient {
  const { url, anonKey } = getSupabaseCredentials();
  const normalizedUrl = url.replace(/\/+$/, '');

  // Si l'instance existe déjà mais ciblait une autre URL ou une URL factice, on la recrée
  if (supabaseInstance) {
    // @ts-ignore
    const cur: string = String(supabaseInstance.supabaseUrl || supabaseInstanceUrl || '').replace(/\/+$/, '');
    if (cur.includes('xxxx.supabase.co') || (normalizedUrl && cur !== normalizedUrl)) {
      disposeSupabaseInstance();
    }
  }

  if (supabaseInstance) return supabaseInstance;

  supabaseInstance = createClient(normalizedUrl, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  supabaseInstanceUrl = normalizedUrl;

  return supabaseInstance;
}

export const TIMETABLE_SYNC_TITLE = '__USER_TIMETABLE_ICS__';
export const SYSTEM_TAG = '__system__';

/**
 * Nettoie toutes les données privées stockées localement sur la machine (EDT, rappels, cours custom)
 * pour éviter toute contamination entre comptes utilisateurs différents sur le même navigateur.
 */
export function clearLocalUserData(): void {
  if (typeof window === 'undefined') return;
  const keysToRemove = [
    STORAGE_KEYS.TIMETABLE_ICS,
    STORAGE_KEYS.TIMETABLE_URL,
    STORAGE_KEYS.REMINDERS,
    STORAGE_KEYS.REMINDERS_CONFIG,
    STORAGE_KEYS.NOTIFICATIONS_HISTORY,
    'marges_custom_schedule_events',
    'marges_custom_subjects',
    'marges_custom_courses',
    'marges_notes_cache',
    'marges_notes_cache_meta',
    'marges_guest_notes',
    'marges_guest_notes_meta',
    'marges_deleted_courses_tombstones',
    'marges_pending_course_sync',
    'marges_notes_collapsed',
    'marges_gemini_api_key',
    'marges_groq_api_key',
    'marges_ai_provider',
    'marges_fired_reminder_slots_v1',
  ];
  keysToRemove.forEach((k) => {
    try {
      localStorage.removeItem(k);
      deleteCookie(k);
    } catch {}
  });

  // Nettoyage de sécurité de tous les jetons d'authentification Supabase locaux
  // et des caches de cours/notes par compte utilisateur
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith('sb-') ||
          k.includes('-auth-token') ||
          k.startsWith('marges_user_courses_') ||
          k.startsWith('marges_notes_cache_') ||
          k.startsWith('marges_deleted_courses_') ||
          k.startsWith('marges_pending_course_sync_'))
      ) {
        localStorage.removeItem(k);
      }
    }
  } catch {}
}

// -------------------------------------------------------------
// Fonctions d'authentification
// -------------------------------------------------------------

export async function loginWithPassword(email: string, password: string): Promise<User> {
  clearLocalUserData();
  const sb = getSupabase();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.user) throw new Error('Aucun utilisateur renvoyé par Supabase.');

  // Appliquer immédiatement la couleur d'ambiance associée à ce compte Supabase
  const accountAmbiance = normalizeAmbianceColor(data.user.user_metadata?.ambiance_color);
  applyAmbianceToDOM(accountAmbiance);

  // Si l'utilisateur avait une ancienne sauvegarde volumineuse dans ses métadonnées, on la purge pour alléger le JWT
  if (data.user.user_metadata?.timetable_ics) {
    sb.auth.updateUser({ data: { timetable_ics: null } }).catch(() => {});
  }

  return data.user;
}

export async function logoutUser(): Promise<void> {
  // 1. Révoquer la session côté serveur tant que le jeton est encore présent en stockage local
  try {
    const sb = getSupabase();
    await sb.auth.signOut();
  } catch (err) {
    console.warn('[Supabase Logout] signOut réseau ignoré:', err);
  }
  // 2. Effacer toutes les données locales, clés IA, IndexedDB et état mémoire
  clearLocalUserData();
  try {
    const { clearLocalDocumentDatabase } = await import('./fileStorage');
    await clearLocalDocumentDatabase();
  } catch {}
  try {
    const { resetRemindersRuntimeState } = await import('./reminders');
    resetRemindersRuntimeState();
  } catch {}
  applyAmbianceToDOM('default');
  supabaseInstance = null;
  supabaseInstanceUrl = '';
}

function isExplicitAuthRejection(error: any): boolean {
  if (!error) return false;
  const status = Number(error.status ?? error.statusCode ?? 0);
  if (status === 401 || status === 403) return true;
  const msg = String(error.message || '');
  return /invalid jwt|jwt expired|session.*missing|revoked|unauthorized|user from sub claim/i.test(msg);
}

export async function getCurrentUser(): Promise<User | null> {
  const sb = getSupabase();
  let explicitRejection = false;

  try {
    const { data: { user }, error } = await sb.auth.getUser();
    if (user && !error) return user;
    if (error && isExplicitAuthRejection(error)) {
      explicitRejection = true;
    }
  } catch (err) {
    console.warn('[Supabase Auth] getUser réseau:', err);
  }

  // Si getUser a échoué (ex: token expiré ou coupure réseau), tenter un rafraîchissement
  try {
    const { data: { session }, error: refreshErr } = await sb.auth.refreshSession();
    if (session?.user && !refreshErr) return session.user;
    if (refreshErr && isExplicitAuthRejection(refreshErr)) {
      explicitRejection = true;
    }
  } catch (err) {
    console.warn('[Supabase Auth] refreshSession:', err);
  }

  // Si le serveur a explicitement rejeté le JWT (401/403), ne jamais faire confiance à la session locale
  if (explicitRejection) {
    return null;
  }

  // Repli hors-ligne uniquement en cas d'indisponibilité réseau
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (session?.user) {
      const exp = Number(session.expires_at || 0);
      if (!exp || exp * 1000 > Date.now()) {
        return session.user;
      }
    }
  } catch {}

  return null;
}

export async function getCurrentSession(): Promise<Session | null> {
  const sb = getSupabase();
  const { data: { session } } = await sb.auth.getSession();
  return session;
}

export async function updatePassword(newPassword: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function updateUserProfile(metadata: { full_name?: string }): Promise<void> {
  const sb = getSupabase();
  const { data, error } = await sb.auth.updateUser({ data: metadata });
  if (error) throw error;

  const userId = data?.user?.id || getCurrentUserCached()?.id;
  if (userId && metadata.full_name !== undefined) {
    const { error: profileErr } = await sb
      .from('profiles')
      .upsert({ id: userId, display_name: metadata.full_name }, { onConflict: 'id' });
    if (profileErr) throw profileErr;
  }
}

// -------------------------------------------------------------
// Modèles de données Supabase (Courses, Events, Reminders)
// -------------------------------------------------------------

export interface DbCourse {
  id?: string;
  user_id?: string;
  title: string;
  body_md: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
}

export interface DbScheduleEvent {
  id?: string;
  user_id?: string;
  title: string;
  day_of_week: number; // 1 = Lundi, 7 = Dimanche
  start_time: string;  // "08:00:00"
  end_time: string;    // "10:00:00"
  location?: string;
  notes?: string;
  created_at?: string;
}

export interface DbReminder {
  id?: string;
  user_id?: string;
  kind: 'cours' | 'texte' | 'libre';
  label?: string;
  target_slug?: string;
  time_of_day: string;
  days_of_week?: number[];
  enabled: boolean;
  created_at?: string;
}

// -------------------------------------------------------------
// Opérations CRUD sécurisées par RLS avec cache résilient par compte
// -------------------------------------------------------------

function getUserCoursesStorageKey(userId: string): string {
  return `marges_user_courses_${userId}`;
}

export function getLocalUserCourses(userId: string): DbCourse[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = localStorage.getItem(getUserCoursesStorageKey(userId));
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveLocalUserCourses(userId: string, courses: DbCourse[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    localStorage.setItem(getUserCoursesStorageKey(userId), JSON.stringify(courses));
  } catch (err) {
    console.warn('[Courses Cache] Erreur sauvegarde locale:', err);
    // Le cache local sert à l'affichage immédiat : s'il ne peut plus être écrit,
    // l'utilisateur voit des données périmées sans explication. On le signale
    // plutôt que de laisser un console.warn muet.
    try {
      window.dispatchEvent(new CustomEvent('marges:cache-full', { detail: { userId } }));
    } catch {}
  }
}

function getActiveSupabaseProjectRef(): string | null {
  try {
    const { url } = getSupabaseCredentials();
    const host = new URL(url).hostname;
    const firstLabel = host.split('.')[0];
    return firstLabel || null;
  } catch {
    return null;
  }
}

export function getCurrentUserCached(): User | null {
  if (typeof window === 'undefined') return null;
  try {
    const activeRef = getActiveSupabaseProjectRef();
    const expectedKey = activeRef ? `sb-${activeRef}-auth-token` : null;
    const raw = expectedKey ? localStorage.getItem(expectedKey) : null;
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const session = parsed?.currentSession || parsed;
    const expiresAt = Number(session?.expires_at || 0);
    if (expiresAt > 0 && expiresAt * 1000 <= Date.now()) {
      return null;
    }
    if (session?.user?.id) return session.user;
  } catch {}
  return null;
}

function getDeletedCoursesKey(userId?: string): string {
  const uid = userId || getCurrentUserCached()?.id;
  return uid ? `marges_deleted_courses_${uid}` : 'marges_deleted_courses_tombstones';
}

export function getDeletedCourseTombstones(userId?: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(getDeletedCoursesKey(userId));
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.map((s: string) => String(s).toLowerCase().trim()) : []);
  } catch {
    return new Set();
  }
}

/**
 * Identifiants de cours créés localement et pas encore confirmés par Supabase.
 *
 * Sans ce marqueur, impossible de distinguer « supprimé depuis un autre appareil »
 * de « créé ici mais l'insertion distante a échoué » : la synchronisation écrasait
 * alors le cache local par la liste distante, et les cours fraîchement importés
 * disparaissaient juste après être apparus.
 */
function getPendingSyncKey(userId?: string): string {
  const uid = userId || getCurrentUserCached()?.id;
  return uid ? `marges_pending_course_sync_${uid}` : 'marges_pending_course_sync';
}

export function getPendingCourseIds(userId?: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(getPendingSyncKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map((id: unknown) => String(id)) : []);
  } catch {
    return new Set();
  }
}

function writePendingCourseIds(ids: Set<string>, userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getPendingSyncKey(userId), JSON.stringify(Array.from(ids).slice(-500)));
  } catch {}
}

export function markCoursesPendingSync(ids: Array<string | undefined>, userId?: string): void {
  const valid = ids.filter((id): id is string => Boolean(id));
  if (valid.length === 0) return;
  const pending = getPendingCourseIds(userId);
  valid.forEach((id) => pending.add(id));
  writePendingCourseIds(pending, userId);
}

export function clearCoursesPendingSync(ids: Array<string | undefined>, userId?: string): void {
  const pending = getPendingCourseIds(userId);
  if (pending.size === 0) return;
  let changed = false;
  ids.forEach((id) => {
    if (id && pending.delete(id)) changed = true;
  });
  if (changed) writePendingCourseIds(pending, userId);
}

export function addDeletedCourseTombstone(idOrTitle: string, userId?: string): void {
  if (typeof window === 'undefined' || !idOrTitle) return;
  try {
    const set = getDeletedCourseTombstones(userId);
    set.add(String(idOrTitle).toLowerCase().trim());
    localStorage.setItem(getDeletedCoursesKey(userId), JSON.stringify(Array.from(set).slice(-500)));
  } catch {}
}

export function clearCourseTombstone(idOrTitle: string, userId?: string): void {
  if (typeof window === 'undefined' || !idOrTitle) return;
  try {
    const set = getDeletedCourseTombstones(userId);
    set.delete(String(idOrTitle).toLowerCase().trim());
    localStorage.setItem(getDeletedCoursesKey(userId), JSON.stringify(Array.from(set)));
  } catch {}
}

export function notifyCoursesChanged(action: 'create' | 'update' | 'delete' | 'clear', payload?: any): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent('marges:courses-changed', {
        detail: { action, payload, timestamp: Date.now() },
      })
    );
  } catch {}
}

export async function cleanupCourseFiles(course: DbCourse, userId?: string): Promise<void> {
  if (typeof window === 'undefined' || !course) return;
  const user = getCurrentUserCached();
  const activeId = userId || user?.id || '';
  try {
    const { deleteDocumentFile } = await import('./fileStorage');

    // 1. Si le titre correspond à un fichier (ex: document.pdf, TD1.docx)
    if (course.title && course.title.includes('.')) {
      const subject = course.tags?.[0];
      const folder = course.tags?.[1];
      await deleteDocumentFile(course.title, { userId: activeId, subject, folder }).catch(() => {});
    }

    // 2. Si le corps markdown référence des fichiers dans des sous-dossiers
    if (course.body_md) {
      const lines = course.body_md.split('\n');
      let currentFolder = 'Documents';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('### ')) {
          currentFolder = trimmed.replace(/^###\s+/, '').trim();
        } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          const raw = trimmed.replace(/^[-*]\s+/, '').trim();
          const linkMatch = raw.match(/^\[([^\]]+)\]/);
          const fileName = (linkMatch ? linkMatch[1] : raw).trim();
          if (fileName && fileName.includes('.')) {
            await deleteDocumentFile(fileName, {
              userId: activeId,
              subject: course.title,
              folder: currentFolder,
            }).catch(() => {});
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Course Cleanup] Erreur suppression fichiers associés:', err);
  }
}

export function getUserCoursesImmediate(): DbCourse[] {
  if (typeof window === 'undefined') return [];
  const user = getCurrentUserCached();
  if (!user?.id) return [];
  return getLocalUserCourses(user.id);
}

export function isValidUuid(str: any): boolean {
  return typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}

export async function fetchUserCourses(): Promise<DbCourse[]> {
  const cachedUser = getCurrentUserCached();
  const user = cachedUser || (await getCurrentUser().catch(() => null));
  const activeId = user?.id;
  if (!activeId) return [];
  const localCourses = getLocalUserCourses(activeId);

  const remoteFetch = async (): Promise<DbCourse[]> => {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('courses')
      .select('*')
      .eq('user_id', activeId)
      .neq('title', TIMETABLE_SYNC_TITLE)
      .order('updated_at', { ascending: false });
    if (error) throw error;

    const tombstones = getDeletedCourseTombstones(activeId);

    const isCourseTombstoned = (c: DbCourse): boolean => {
      const idKey = (c.id || '').toLowerCase().trim();
      if (idKey && tombstones.has(idKey)) return true;
      // N'utiliser la correspondance par titre que pour les lignes sans UUID valide
      if (!c.id || !isValidUuid(c.id)) {
        return tombstones.has((c.title || '').toLowerCase().trim());
      }
      return false;
    };

    const remoteFiltered = (data || []).filter(
      (c) =>
        c.title !== TIMETABLE_SYNC_TITLE &&
        (!c.tags || !c.tags.includes(SYSTEM_TAG)) &&
        !isCourseTombstoned(c)
    );

    // Supprimer silencieusement sur Supabase uniquement les éléments ciblés par leur UUID tombstoné
    (data || []).forEach((c) => {
      const idKey = (c.id || '').toLowerCase().trim();
      if (idKey && isValidUuid(c.id) && tombstones.has(idKey)) {
        Promise.resolve(sb.from('courses').delete().eq('id', c.id).eq('user_id', activeId)).catch(() => {});
      }
    });

    // Synchronisation bidirectionnelle : on ne perd jamais une création locale.
    const remoteIds = new Set(remoteFiltered.map((r) => r.id).filter(Boolean) as string[]);
    const pendingIds = getPendingCourseIds(activeId);

    const pendingLocal = localCourses.filter((l) => {
      if (l.user_id && l.user_id !== activeId) return false;
      const title = (l.title || '').toLowerCase().trim();
      if (!title) return false;
      if (isCourseTombstoned(l)) return false;
      if (l.id && remoteIds.has(l.id)) return false;
      return !l.id || !isValidUuid(l.id) || pendingIds.has(l.id);
    });

    if (pendingLocal.length > 0) {
      createBatchUserCourses(pendingLocal).catch((e) =>
        console.warn('[Supabase Sync] Téléversement des cours locaux non synchronisés:', e)
      );
    }

    const merged = [...remoteFiltered, ...pendingLocal];
    if (merged.length > 0) {
      saveLocalUserCourses(activeId, merged);
      return merged;
    }

    // Vraiment rien nulle part : le cache peut être vidé.
    saveLocalUserCourses(activeId, []);
    return [];
  };

  // Timeout généreux (8s) pour réseaux mobiles lents (nettoyé dès la résolution)
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<DbCourse[]>((_, reject) => {
    timerId = setTimeout(() => reject(new Error('Supabase network timeout')), 8000);
  });

  try {
    return await Promise.race([remoteFetch(), timeout]);
  } catch (err) {
    console.warn('[Supabase Courses] Requête réseau expirée ou indisponible, utilisation du cache immédiat:', err);
    return localCourses;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

export async function createUserCourse(course: Omit<DbCourse, 'id' | 'user_id' | 'created_at' | 'updated_at'>): Promise<DbCourse> {
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour enregistrer un cours.');
  }

  const now = new Date().toISOString();
  const rawId = (course as any).id;
  const hasValidId = isValidUuid(rawId);

  const newCourse: DbCourse = {
    ...course,
    id: hasValidId ? rawId : (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined),
    user_id: user.id,
    created_at: now,
    updated_at: now,
  };

  clearCourseTombstone(newCourse.title, user.id);
  if (newCourse.id) {
    clearCourseTombstone(newCourse.id, user.id);
    markCoursesPendingSync([newCourse.id], user.id);
  }

  // Sauvegarde optimiste locale dédiée à ce compte
  const localList = getLocalUserCourses(user.id);
  const updatedList = [newCourse, ...localList.filter((c) => (newCourse.id ? c.id !== newCourse.id : c.title !== newCourse.title))];
  saveLocalUserCourses(user.id, updatedList);
  notifyCoursesChanged('create', newCourse);

  // Synchronisation distante Supabase
  try {
    const sb = getSupabase();
    const payload: any = {
      user_id: user.id,
      title: newCourse.title,
      body_md: newCourse.body_md || '',
      tags: Array.isArray(newCourse.tags) ? newCourse.tags : [],
    };
    if (newCourse.id && isValidUuid(newCourse.id)) {
      payload.id = newCourse.id;
    }

    const { data, error } = await sb
      .from('courses')
      .insert([payload])
      .select()
      .single();

    if (error) {
      console.warn('[Supabase Course] Insert distant échoué:', error);
      // Nouvelle tentative sans imposer l'UUID pour laisser Postgres gen_random_uuid()
      if (payload.id) {
        delete payload.id;
        const retry = await sb.from('courses').insert([payload]).select().single();
        if (retry.data) {
          clearCoursesPendingSync([newCourse.id, retry.data.id], user.id);
          const freshLocal = getLocalUserCourses(user.id);
          const idx = freshLocal.findIndex((c) => (newCourse.id && c.id === newCourse.id) || c.title === newCourse.title);
          if (idx !== -1) freshLocal[idx] = retry.data;
          else freshLocal.unshift(retry.data);
          saveLocalUserCourses(user.id, freshLocal);
          notifyCoursesChanged('create', retry.data);
          return retry.data;
        }
      }
    } else if (data) {
      clearCoursesPendingSync([newCourse.id, data.id], user.id);
      const freshLocal = getLocalUserCourses(user.id);
      const idx = freshLocal.findIndex((c) => (newCourse.id && c.id === newCourse.id) || c.title === newCourse.title);
      if (idx !== -1) freshLocal[idx] = data;
      else freshLocal.unshift(data);
      saveLocalUserCourses(user.id, freshLocal);
      notifyCoursesChanged('create', data);
      return data;
    }
  } catch (netErr) {
    console.warn('[Supabase Course] Erreur réseau distant (cours conservé localement):', netErr);
  }

  return newCourse;
}

export async function upsertUserCourse(course: DbCourse): Promise<DbCourse> {
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour enregistrer une note.');
  }

  const now = course.updated_at || new Date().toISOString();
  const id = isValidUuid(course.id)
    ? course.id!
    : typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : undefined;

  const savedCourse: DbCourse = {
    ...course,
    id,
    user_id: user.id,
    created_at: course.created_at || now,
    updated_at: now,
  };

  if (savedCourse.id) {
    clearCourseTombstone(savedCourse.id, user.id);
    markCoursesPendingSync([savedCourse.id], user.id);
  }

  const local = getLocalUserCourses(user.id);
  const existingIdx = local.findIndex((c) => c.id === savedCourse.id);
  if (existingIdx !== -1) {
    local[existingIdx] = savedCourse;
  } else {
    local.unshift(savedCourse);
  }
  saveLocalUserCourses(user.id, local);
  notifyCoursesChanged(existingIdx !== -1 ? 'update' : 'create', savedCourse);

  try {
    const sb = getSupabase();
    const payload: any = {
      user_id: user.id,
      title: savedCourse.title,
      body_md: savedCourse.body_md || '',
      tags: Array.isArray(savedCourse.tags) ? savedCourse.tags : [],
      updated_at: now,
    };
    if (savedCourse.id && isValidUuid(savedCourse.id)) {
      payload.id = savedCourse.id;
    }

    const { data, error } = await sb
      .from('courses')
      .upsert([payload], { onConflict: 'id' })
      .select()
      .single();

    if (error) throw error;
    if (data) {
      clearCoursesPendingSync([savedCourse.id, data.id], user.id);
      const freshLocal = getLocalUserCourses(user.id);
      const idx = freshLocal.findIndex((c) => c.id === savedCourse.id || c.id === data.id);
      if (idx !== -1) {
        // Ne pas écraser une frappe locale plus récente survenue pendant la requête
        const localTime = new Date(freshLocal[idx].updated_at || 0).getTime();
        const remoteTime = new Date(now).getTime();
        if (localTime <= remoteTime) {
          freshLocal[idx] = data;
          saveLocalUserCourses(user.id, freshLocal);
        }
      }
      return data;
    }
  } catch (err) {
    console.warn('[Supabase Course] Upsert distant différé (conservé localement):', err);
  }

  return savedCourse;
}

export async function createBatchUserCourses(courses: Array<Omit<DbCourse, 'id' | 'user_id' | 'created_at' | 'updated_at'>>): Promise<DbCourse[]> {
  if (!courses || courses.length === 0) return [];
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour importer des cours.');
  }

  const now = new Date().toISOString();
  const coursesWithUser: DbCourse[] = courses.map((c) => {
    const rawId = (c as any).id;
    const hasValidId = isValidUuid(rawId);
    return {
      ...c,
      id: hasValidId ? rawId : (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : undefined),
      user_id: user.id,
      created_at: now,
      updated_at: now,
    };
  });

  coursesWithUser.forEach((c) => {
    clearCourseTombstone(c.title, user.id);
    if (c.id) clearCourseTombstone(c.id, user.id);
  });

  // Tant que l'insertion distante n'a pas réussi, ces lignes ne doivent jamais être
  // effacées par la synchronisation au prochain chargement.
  markCoursesPendingSync(coursesWithUser.map((c) => c.id), user.id);

  // Sauvegarde optimiste immédiate dans le stockage local du compte
  const currentLocal = getLocalUserCourses(user.id);
  const existingIds = new Set(currentLocal.map((c) => c.id).filter(Boolean));
  const existingTitles = new Set(currentLocal.map((c) => c.title.toLowerCase().trim()));

  const toAddLocally = coursesWithUser.filter(
    (c) => (c.id && !existingIds.has(c.id)) || (!c.id && !existingTitles.has(c.title.toLowerCase().trim()))
  );
  const merged = [...toAddLocally, ...currentLocal];
  saveLocalUserCourses(user.id, merged);
  notifyCoursesChanged('create', coursesWithUser);

  // Synchronisation distante Supabase
  try {
    const sb = getSupabase();
    const rowsToInsert = coursesWithUser.map((c) => {
      const row: any = {
        user_id: user.id,
        title: c.title,
        body_md: c.body_md || '',
        tags: Array.isArray(c.tags) ? c.tags : [],
      };
      if (c.id && isValidUuid(c.id)) {
        row.id = c.id;
      }
      return row;
    });

    const { data, error } = await sb
      .from('courses')
      .insert(rowsToInsert)
      .select();

    if (error) {
      console.warn('[Supabase Courses] Batch insert distant échoué:', error);
      // Tentative de secours sans IDs forcés
      const fallbackRows = rowsToInsert.map(({ id, ...rest }) => rest);
      const retry = await sb.from('courses').insert(fallbackRows).select();
      if (retry.data && retry.data.length > 0) {
        clearCoursesPendingSync(coursesWithUser.map((c) => c.id), user.id);
        const updated = [...retry.data, ...currentLocal.filter((c) => !retry.data.some((d) => d.title.toLowerCase() === c.title.toLowerCase()))];
        saveLocalUserCourses(user.id, updated);
        notifyCoursesChanged('create', retry.data);
        return retry.data;
      }
    } else if (data && data.length > 0) {
      clearCoursesPendingSync(coursesWithUser.map((c) => c.id), user.id);
      const updated = [...data, ...currentLocal.filter((c) => !data.some((d) => d.id === c.id || d.title.toLowerCase() === c.title.toLowerCase()))];
      saveLocalUserCourses(user.id, updated);
      notifyCoursesChanged('create', data);
      return data;
    }
  } catch (netErr) {
    console.warn('[Supabase Courses] Erreur réseau distant (cours conservés localement):', netErr);
  }

  return coursesWithUser;
}

export async function updateUserCourse(id: string, updates: Partial<Omit<DbCourse, 'id' | 'user_id' | 'created_at'>>): Promise<DbCourse> {
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour modifier un cours.');
  }

  const now = new Date().toISOString();
  let updatedCourse: DbCourse = {
    id,
    user_id: user.id,
    title: updates.title || '',
    body_md: updates.body_md || '',
    tags: updates.tags,
    updated_at: now,
  };

  const local = getLocalUserCourses(user.id);
  const idx = local.findIndex((c) => c.id === id);
  if (idx !== -1) {
    updatedCourse = { ...local[idx], ...updates, updated_at: now };
    local[idx] = updatedCourse;
    saveLocalUserCourses(user.id, local);
    notifyCoursesChanged('update', updatedCourse);
  }

  if (isValidUuid(id)) {
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('courses')
        .update({ ...updates, updated_at: now })
        .eq('id', id)
        .eq('user_id', user.id)
        .select()
        .single();
      if (error) throw error;
      if (data) {
        const freshLocal = getLocalUserCourses(user.id);
        const freshIdx = freshLocal.findIndex((c) => c.id === id);
        if (freshIdx !== -1) {
          freshLocal[freshIdx] = data;
          saveLocalUserCourses(user.id, freshLocal);
          notifyCoursesChanged('update', data);
        }
        return data;
      }
    } catch (err) {
      console.warn('[Supabase Course] Échec mise à jour distante (conservé localement):', err);
    }
  }

  return updatedCourse;
}

export async function deleteUserCourse(id: string): Promise<void> {
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  const activeId = user?.id;
  const byUuid = isValidUuid(id);

  addDeletedCourseTombstone(id, activeId);
  clearCoursesPendingSync([id], activeId);

  if (activeId) {
    const local = getLocalUserCourses(activeId);
    const targetCourse = local.find(
      (c) => (c.id && c.id === id) || (!byUuid && c.title.toLowerCase().trim() === id.toLowerCase().trim())
    );
    if (targetCourse) {
      if (targetCourse.id) addDeletedCourseTombstone(targetCourse.id, activeId);
      else addDeletedCourseTombstone(targetCourse.title, activeId);
      cleanupCourseFiles(targetCourse, activeId).catch(() => {});
    }

    const updated = local.filter(
      (c) => !(c.id && c.id === id) && (byUuid || c.title.toLowerCase().trim() !== id.toLowerCase().trim())
    );
    saveLocalUserCourses(activeId, updated);
  }

  notifyCoursesChanged('delete', id);

  try {
    const sb = getSupabase();
    if (byUuid) {
      await sb.from('courses').delete().eq('id', id);
    } else if (activeId) {
      await sb.from('courses').delete().eq('user_id', activeId).eq('title', id);
    }
  } catch (err) {
    console.warn('[Supabase Course] Échec suppression distante (supprimé localement):', err);
  }
}

export async function deleteBatchUserCourses(ids: string[]): Promise<void> {
  if (!ids || ids.length === 0) return;
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  const activeId = user?.id;

  ids.forEach((id) => addDeletedCourseTombstone(id, activeId));
  clearCoursesPendingSync(ids, activeId);

  if (activeId) {
    const toDel = new Set(ids.map((i) => i.toLowerCase().trim()));
    const local = getLocalUserCourses(activeId);
    const targetCourses = local.filter(
      (c) => (c.id && toDel.has(c.id.toLowerCase().trim())) || toDel.has(c.title.toLowerCase().trim())
    );
    targetCourses.forEach((tc) => {
      if (tc.id) addDeletedCourseTombstone(tc.id, activeId);
      else addDeletedCourseTombstone(tc.title, activeId);
      cleanupCourseFiles(tc, activeId).catch(() => {});
    });

    const remaining = local.filter(
      (c) => !(c.id && toDel.has(c.id.toLowerCase().trim())) && !toDel.has(c.title.toLowerCase().trim())
    );
    saveLocalUserCourses(activeId, remaining);
  }

  notifyCoursesChanged('delete', ids);

  const validIds = ids.filter((id) => isValidUuid(id));
  if (validIds.length > 0) {
    try {
      const sb = getSupabase();
      await sb.from('courses').delete().in('id', validIds);
    } catch (err) {
      console.warn('[Supabase Courses] Échec suppression batch distante (supprimé localement):', err);
    }
  }
}

export async function clearUserCourses(): Promise<void> {
  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  const activeId = user?.id;

  if (activeId) {
    const local = getLocalUserCourses(activeId);
    local.forEach((c) => {
      if (c.id) addDeletedCourseTombstone(c.id, activeId);
      else addDeletedCourseTombstone(c.title, activeId);
      cleanupCourseFiles(c, activeId).catch(() => {});
    });
    clearCoursesPendingSync(local.map((c) => c.id), activeId);
    saveLocalUserCourses(activeId, []);
  }

  notifyCoursesChanged('clear');

  if (activeId) {
    try {
      const sb = getSupabase();
      await sb
        .from('courses')
        .delete()
        .eq('user_id', activeId)
        .neq('title', TIMETABLE_SYNC_TITLE);
    } catch (err) {
      console.warn('[Supabase Courses] Échec purge distante:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      ['marges_custom_courses', 'marges_custom_subjects', 'marges_notes_cache', 'marges_notes_cache_meta', 'marges_guest_notes', 'marges_guest_notes_meta'].forEach((k) => {
        localStorage.removeItem(k);
        deleteCookie(k);
      });
    } catch {}
  }
}


export async function fetchUserScheduleEvents(): Promise<DbScheduleEvent[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('schedule_events')
    .select('*')
    .order('day_of_week')
    .order('start_time');
  if (error) throw error;
  return data || [];
}

export async function createUserScheduleEvent(event: Omit<DbScheduleEvent, 'id' | 'user_id' | 'created_at'>): Promise<DbScheduleEvent> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour enregistrer un créneau.');
  }
  const sb = getSupabase();
  const { data, error } = await sb
    .from('schedule_events')
    .insert([{ ...event, user_id: user.id }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateUserScheduleEvent(id: string, updates: Partial<Omit<DbScheduleEvent, 'id' | 'user_id' | 'created_at'>>): Promise<DbScheduleEvent> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour modifier un créneau.');
  }
  const sb = getSupabase();
  const { data, error } = await sb
    .from('schedule_events')
    .update(updates)
    .eq('id', id)
    .eq('user_id', user.id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteUserScheduleEvent(id: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour supprimer un créneau.');
  }
  const sb = getSupabase();
  const { error } = await sb
    .from('schedule_events')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) throw error;
}

export async function createBatchUserScheduleEvents(
  events: Array<Omit<DbScheduleEvent, 'id' | 'user_id' | 'created_at'>>
): Promise<DbScheduleEvent[]> {
  if (!events || events.length === 0) return [];
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour enregistrer des créneaux.');
  }
  const sb = getSupabase();
  const { data, error } = await sb
    .from('schedule_events')
    .insert(events.map((e) => ({ ...e, user_id: user.id })))
    .select();
  if (error) throw error;
  return data || [];
}

export async function clearUserScheduleEvents(): Promise<void> {
  const sb = getSupabase();
  const user = await getCurrentUser();
  if (!user) return;
  const { error } = await sb
    .from('schedule_events')
    .delete()
    .eq('user_id', user.id);
  if (error) throw error;
}

export async function syncTimetableToSupabase(data: {
  icsContent?: string;
  icsUrl?: string;
}): Promise<void> {
  const sb = getSupabase();
  const user = await getCurrentUser();
  if (!user) return;

  const currentMeta = user.user_metadata || {};
  const metaUpdates: Record<string, any> = {
    ...currentMeta,
    timetable_updated_at: new Date().toISOString(),
    // On s'assure impérativement que timetable_ics ne reste JAMAIS dans user_metadata
    // pour éviter de saturer la taille des en-têtes HTTP du JWT
    timetable_ics: null,
  };

  if (data.icsUrl !== undefined) {
    metaUpdates.timetable_url = data.icsUrl;
  }

  // 1. Mettre à jour les métadonnées légères dans auth
  try {
    await sb.auth.updateUser({ data: metaUpdates });
  } catch (metaErr) {
    console.warn('[Supabase Sync] Note updateUser metadata:', metaErr);
  }

  // 2. Si un contenu ICS est fourni, on le persiste dans la table courses (avec RLS)
  if (data.icsContent !== undefined) {
    try {
      const { data: existingRows, error: selectErr } = await sb
        .from('courses')
        .select('id')
        .eq('user_id', user.id)
        .eq('title', TIMETABLE_SYNC_TITLE)
        .order('updated_at', { ascending: false })
        .limit(1);
      if (selectErr) throw selectErr;

      const existing = existingRows?.[0];
      if (existing && existing.id) {
        if (!data.icsContent) {
          const { error: delErr } = await sb
            .from('courses')
            .delete()
            .eq('user_id', user.id)
            .eq('title', TIMETABLE_SYNC_TITLE);
          if (delErr) throw delErr;
        } else {
          const { error: updErr } = await sb
            .from('courses')
            .update({
              body_md: data.icsContent,
              tags: [SYSTEM_TAG, 'timetable'],
              updated_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .eq('user_id', user.id);
          if (updErr) throw updErr;
        }
      } else if (data.icsContent) {
        const { error: insErr } = await sb.from('courses').insert([{
          user_id: user.id,
          title: TIMETABLE_SYNC_TITLE,
          body_md: data.icsContent,
          tags: [SYSTEM_TAG, 'timetable'],
        }]);
        if (insErr) throw insErr;
      }
    } catch (dbErr) {
      console.warn('[Supabase Sync] Échec sauvegarde calendrier table courses:', dbErr);
      throw dbErr;
    }
  }
}

export async function fetchTimetableFromSupabase(): Promise<{
  icsContent?: string;
  icsUrl?: string;
  updatedAt?: string;
} | null> {
  try {
    const sb = getSupabase();
    const user = await getCurrentUser();
    if (!user) return null;

    // 1. Lire d'abord depuis la table courses (filtré par user_id, tolérant aux doublons)
    let icsFromDb: string | undefined;
    let updatedAtFromDb: string | undefined;

    try {
      const { data: rows, error } = await sb
        .from('courses')
        .select('body_md, updated_at')
        .eq('user_id', user.id)
        .eq('title', TIMETABLE_SYNC_TITLE)
        .order('updated_at', { ascending: false })
        .limit(1);

      const row = !error && Array.isArray(rows) ? rows[0] : null;
      if (row && row.body_md) {
        icsFromDb = row.body_md;
        updatedAtFromDb = row.updated_at;
      }
    } catch (e) {
      console.warn('[Supabase Sync] Lecture courses échouée:', e);
    }

    const meta = user.user_metadata || {};
    const legacyIcs = typeof meta.timetable_ics === 'string' ? meta.timetable_ics : undefined;

    // Si un ancien contenu ICS résidait dans user_metadata, on le purge pour alléger le JWT
    if (legacyIcs) {
      sb.auth.updateUser({ data: { timetable_ics: null } }).catch(() => {});
    }

    return {
      icsContent: icsFromDb || legacyIcs,
      icsUrl: typeof meta.timetable_url === 'string' ? meta.timetable_url : undefined,
      updatedAt: updatedAtFromDb || (typeof meta.timetable_updated_at === 'string' ? meta.timetable_updated_at : undefined),
    };
  } catch {
    return null;
  }
}


export async function fetchUserReminders(): Promise<DbReminder[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('reminders')
    .select('*')
    .order('time_of_day');
  if (error) throw error;
  return data || [];
}

export async function createUserReminder(reminder: Omit<DbReminder, 'id' | 'user_id' | 'created_at'>): Promise<DbReminder> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour enregistrer un rappel.');
  }
  const sb = getSupabase();
  const { data, error } = await sb
    .from('reminders')
    .insert([{ ...reminder, user_id: user.id }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function toggleUserReminder(id: string, enabled: boolean): Promise<void> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour modifier un rappel.');
  }
  const sb = getSupabase();
  const { error } = await sb
    .from('reminders')
    .update({ enabled })
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) throw error;
}

export async function deleteUserReminder(id: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte pour supprimer un rappel.');
  }
  const sb = getSupabase();
  const { error } = await sb
    .from('reminders')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) throw error;
}

// -------------------------------------------------------------
// Couleur d'ambiance associée au compte Supabase
// -------------------------------------------------------------

export type AmbianceColorId =
  | 'default'
  | 'rose'
  | 'vert'
  | 'bleu'
  | 'lavande'
  | 'peche'
  | 'citron'
  | 'menthe';

export interface AmbianceOption {
  id: AmbianceColorId;
  label: string;
  subtitle: string;
  lightBg: string;
  lightSurface: string;
  lightSoft: string;
  lightAccent: string;
  darkBg: string;
  darkSurface: string;
  darkSoft: string;
  darkAccent: string;
}

export const AMBIANCE_OPTIONS: AmbianceOption[] = [
  {
    id: 'default',
    label: 'Crème & Terracotta',
    subtitle: 'Papier ivoire & ocre brûlé',
    lightBg: '#faf6f0',
    lightSurface: '#fffdf9',
    lightSoft: '#ede4d7',
    lightAccent: '#c8553d',
    darkBg: '#121110',
    darkSurface: '#1a1816',
    darkSoft: '#24211e',
    darkAccent: '#e06d53',
  },
  {
    id: 'rose',
    label: 'Rose poudré',
    subtitle: 'Pastel floral & nuit carmin',
    lightBg: '#fceef2',
    lightSurface: '#fff6f8',
    lightSoft: '#f5dde4',
    lightAccent: '#b83b66',
    darkBg: '#170d11',
    darkSurface: '#211318',
    darkSoft: '#2c1a21',
    darkAccent: '#f288ad',
  },
  {
    id: 'vert',
    label: 'Vert sauge',
    subtitle: 'Pastel céladon & forêt sombre',
    lightBg: '#eaf5ee',
    lightSurface: '#f5fbf7',
    lightSoft: '#d9ecdf',
    lightAccent: '#216d43',
    darkBg: '#0b150f',
    darkSurface: '#112017',
    darkSoft: '#192c21',
    darkAccent: '#68d496',
  },
  {
    id: 'bleu',
    label: 'Bleu brume',
    subtitle: 'Pastel azur & ardoise nocturne',
    lightBg: '#eaf3fb',
    lightSurface: '#f4f9fe',
    lightSoft: '#d8e8f6',
    lightAccent: '#235da2',
    darkBg: '#0a121a',
    darkSurface: '#101b27',
    darkSoft: '#172636',
    darkAccent: '#76b2f5',
  },
  {
    id: 'lavande',
    label: 'Lavande douce',
    subtitle: 'Pastel mauve & prune profonde',
    lightBg: '#f1eefb',
    lightSurface: '#f8f6fe',
    lightSoft: '#e3ddf5',
    lightAccent: '#5b3fad',
    darkBg: '#110d1a',
    darkSurface: '#191426',
    darkSoft: '#231c35',
    darkAccent: '#b095f8',
  },
  {
    id: 'peche',
    label: 'Pêche ambrée',
    subtitle: 'Pastel abricot & terre d’ombre',
    lightBg: '#fceede',
    lightSurface: '#fff7ef',
    lightSoft: '#f5dfca',
    lightAccent: '#b5501e',
    darkBg: '#17100a',
    darkSurface: '#22170f',
    darkSoft: '#2e2015',
    darkAccent: '#f29663',
  },
  {
    id: 'citron',
    label: 'Jaune vanille',
    subtitle: 'Pastel blé & bronze nocturne',
    lightBg: '#faf5df',
    lightSurface: '#fffcf0',
    lightSoft: '#efe7c6',
    lightAccent: '#8c6610',
    darkBg: '#141209',
    darkSurface: '#1e1b0e',
    darkSoft: '#292514',
    darkAccent: '#e3bf59',
  },
  {
    id: 'menthe',
    label: 'Menthe d’eau',
    subtitle: 'Pastel turquoise & abysse boréal',
    lightBg: '#e8f6f6',
    lightSurface: '#f4fcfc',
    lightSoft: '#d5eced',
    lightAccent: '#196f75',
    darkBg: '#091516',
    darkSurface: '#0f2022',
    darkSoft: '#162c2f',
    darkAccent: '#5ecbd2',
  },
];

const VALID_AMBIANCE_IDS = new Set<string>(AMBIANCE_OPTIONS.map((o) => o.id));

export function normalizeAmbianceColor(raw: unknown): AmbianceColorId {
  if (typeof raw === 'string' && VALID_AMBIANCE_IDS.has(raw.trim().toLowerCase())) {
    return raw.trim().toLowerCase() as AmbianceColorId;
  }
  return 'default';
}

export function applyAmbianceToDOM(color: AmbianceColorId): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeAmbianceColor(color);
  if (normalized === 'default') {
    delete document.documentElement.dataset.ambiance;
  } else {
    document.documentElement.dataset.ambiance = normalized;
  }
}

export function getCachedAccountAmbianceColor(): AmbianceColorId {
  const cachedUser = getCurrentUserCached();
  if (!cachedUser) return 'default';
  return normalizeAmbianceColor(cachedUser.user_metadata?.ambiance_color);
}

/**
 * Récupère la couleur d'ambiance enregistrée sur le compte Supabase actif
 * et l'applique immédiatement au document.
 */
export async function fetchUserAmbianceColor(): Promise<AmbianceColorId> {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    applyAmbianceToDOM('default');
    return 'default';
  }

  let colorFromProfile: string | undefined;
  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('profiles')
      .select('ambiance_color')
      .eq('id', user.id)
      .maybeSingle();
    if (!error && data && typeof data.ambiance_color === 'string') {
      colorFromProfile = data.ambiance_color;
    }
  } catch {}

  const resolved = normalizeAmbianceColor(
    colorFromProfile || user.user_metadata?.ambiance_color
  );
  applyAmbianceToDOM(resolved);
  return resolved;
}

/**
 * Sauvegarde la couleur d'ambiance directement sur le compte Supabase de l'utilisateur
 * (user_metadata Auth + table profiles) sans utiliser de paramètre local indépendant.
 */
export async function saveUserAmbianceColor(color: AmbianceColorId): Promise<AmbianceColorId> {
  const normalized = normalizeAmbianceColor(color);
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Vous devez être connecté à votre compte Supabase pour enregistrer votre couleur d’ambiance.');
  }

  applyAmbianceToDOM(normalized);

  const sb = getSupabase();
  const currentMeta = user.user_metadata || {};
  const { error: authErr } = await sb.auth.updateUser({
    data: {
      ...currentMeta,
      ambiance_color: normalized,
      ambiance_updated_at: new Date().toISOString(),
    },
  });

  // Synchronisation complémentaire sur la table profiles
  const { error: profileErr } = await sb
    .from('profiles')
    .upsert({ id: user.id, ambiance_color: normalized }, { onConflict: 'id' });

  if (authErr) {
    throw authErr;
  }
  if (profileErr) {
    throw profileErr;
  }

  return normalized;
}
