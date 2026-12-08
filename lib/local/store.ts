import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { AppError, passwordHash, verifyPassword, text, coordinates, passwordValue, now, hashToken, type Row } from './credentials.ts';
export { AppError, passwordHash } from './credentials.ts';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Annotation, LocalUser, SearchDraft, SearchSummary, SearchDetail, SearchMessage, Notification } from './types';

export function createStore(path: string, coordinator?: { email: string; name: string; hash: string }) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('user','coordinator')));
    CREATE UNIQUE INDEX IF NOT EXISTS one_coordinator ON users(role) WHERE role='coordinator';
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS searches(id TEXT PRIMARY KEY,creator_id TEXT NOT NULL REFERENCES users(id),draft TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members(search_id TEXT NOT NULL REFERENCES searches(id),user_id TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(search_id,user_id));
    CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES searches(id),author_id TEXT NOT NULL REFERENCES users(id),channel TEXT NOT NULL,mime TEXT NOT NULL,content BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS annotations(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES searches(id),author_id TEXT NOT NULL REFERENCES users(id),geometry TEXT NOT NULL,kind TEXT NOT NULL,note TEXT NOT NULL,media_id TEXT REFERENCES media(id),created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES searches(id),author_id TEXT NOT NULL REFERENCES users(id),body TEXT NOT NULL,channel TEXT NOT NULL,kind TEXT NOT NULL,media_id TEXT REFERENCES media(id),annotation_id TEXT REFERENCES annotations(id),created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),search_id TEXT NOT NULL REFERENCES searches(id),body TEXT NOT NULL,created_at TEXT NOT NULL,read INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS messages_search ON messages(search_id,created_at);
    CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id,created_at);
    CREATE INDEX IF NOT EXISTS annotations_search ON annotations(search_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
  `);
  if (coordinator && !db.prepare("SELECT id FROM users WHERE role='coordinator'").get()) {
    const existing = db.prepare('SELECT id FROM users WHERE email=?').get(coordinator.email.toLowerCase());
    if (existing) db.prepare("UPDATE users SET role='coordinator',name=? WHERE id=?").run(coordinator.name, String(existing.id));
    else db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(randomUUID(), coordinator.email.toLowerCase(), coordinator.name, coordinator.hash, 'coordinator');
  }
  const userFrom = (row: Row): LocalUser => ({ id: String(row.id), email: String(row.email), name: String(row.name), role: row.role as LocalUser['role'] });
  function transaction<T>(action: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = action(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function getSearch(id: string) {
    const row = db.prepare('SELECT s.*,u.name AS creator_name FROM searches s JOIN users u ON u.id=s.creator_id WHERE s.id=?').get(id);
    if (!row) throw new AppError('Поиск не найден.', 404);
    return row;
  }
  function isMember(id: string, userId: string) { return Boolean(db.prepare('SELECT 1 FROM members WHERE search_id=? AND user_id=?').get(id, userId)); }
  function canPrivate(row: Row, user: LocalUser) { return user.role === 'coordinator' || row.creator_id === user.id; }
  function requireAccess(id: string, user: LocalUser, channel = 'group') {
    const row = getSearch(id);
    if (!isMember(id, user.id) && user.role !== 'coordinator') throw new AppError('Сначала присоединитесь к поиску.', 403);
    if (channel === 'private' && !canPrivate(row, user)) throw new AppError('Этот чат доступен автору заявки и координатору.', 403);
    return row;
  }
  function limit(userId: string) {
    const count = db.prepare("SELECT count(*) AS n FROM members m JOIN searches s ON s.id=m.search_id WHERE m.user_id=? AND s.status IN ('pending','active')").get(userId)!;
    if (Number(count.n) >= 3) throw new AppError('У вас уже три поиска. Завершите один из них или выйдите из команды.', 409);
  }
  function summary(row: Row, user: LocalUser | null): SearchSummary {
    const id = String(row.id);
    const draft = JSON.parse(String(row.draft)) as SearchDraft;
    const joined = Boolean(user && isMember(id,user.id));
    return { ...draft, point: joined || user?.role === 'coordinator' ? draft.point : null, id, creatorId: String(row.creator_id), creatorName: String(row.creator_name), status: row.status as SearchSummary['status'], decisionNote: String(row.decision_note), createdAt: String(row.created_at), memberCount: Number(db.prepare('SELECT count(*) AS n FROM members WHERE search_id=?').get(id)!.n), isMember: joined };
  }
  function log(id: string, user: LocalUser, body: string, annotationId: string | null = null) {
    db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(), id, user.id, body, 'group', 'log', null, annotationId, now());
  }
  function notify(userId: string, searchId: string, body: string) {
    db.prepare('INSERT INTO notifications VALUES(?,?,?,?,?,0)').run(randomUUID(), userId, searchId, body, now());
  }
  function ownMedia(mediaId: unknown, id: string, user: LocalUser, channel: string) {
    if (!mediaId) return null;
    const media = db.prepare('SELECT id FROM media WHERE id=? AND search_id=? AND author_id=? AND channel=?').get(String(mediaId), id, user.id, channel);
    if (!media) throw new AppError('Не удалось прикрепить фото. Загрузите его ещё раз.');
    return String(mediaId);
  }
  return {
    close() { db.close(); },
    health() { return db.prepare('SELECT 1 AS connected').get()?.connected === 1; },
    register(input: Row) {
      const email = text(input.email, 'Email', 254, true).toLowerCase();
      const name = text(input.name, 'Имя', 100, true);
      const password = passwordValue(input.password);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2 || password.length < 8) throw new AppError('Укажите имя, корректный email и пароль от 8 символов.');
      if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) throw new AppError('Этот email уже зарегистрирован.', 409);
      const id = randomUUID(); db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(id, email, name, passwordHash(password), 'user');
      return { id, email, name, role: 'user' } as LocalUser;
    },
    login(input: Row) {
      const email = text(input.email, 'Email', 254, true).toLowerCase();
      const password = passwordValue(input.password);
      const row = db.prepare('SELECT * FROM users WHERE email=?').get(email);
      const encoded = row ? String(row.password_hash) : '00000000000000000000000000000000:' + '0'.repeat(128);
      if (!verifyPassword(password, encoded) || !row) throw new AppError('Неверный email или пароль.', 401);
      return userFrom(row);
    },
    session(user: LocalUser) {
      db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
      const token = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(token), user.id, Date.now() + 30 * 86400000);
      return token;
    },
    authenticate(token: string | undefined) {
      if (!token) return null;
      const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(hashToken(token), Date.now());
      return row ? userFrom(row) : null;
    },
    logout(token: string) { db.prepare('DELETE FROM sessions WHERE token=?').run(hashToken(token)); },
    profile(user: LocalUser, input: Row) {
      const name = text(input.name, 'Имя', 100, true);
      if (name.length < 2) throw new AppError('Имя должно содержать хотя бы 2 символа.');
      db.prepare('UPDATE users SET name=? WHERE id=?').run(name, user.id);
      return { ...user, name };
    },
    list(user: LocalUser | null) {
      const rows = db.prepare("SELECT s.*,u.name AS creator_name FROM searches s JOIN users u ON u.id=s.creator_id WHERE s.status='active' OR s.creator_id=? OR ?='coordinator' OR EXISTS(SELECT 1 FROM members m WHERE m.search_id=s.id AND m.user_id=?) ORDER BY s.created_at DESC").all(user?.id || '', user?.role || '', user?.id || '');
      return rows.map(row => summary(row, user));
    },
    create(user: LocalUser, input: Row) {
      const draft: SearchDraft = {
        name: text(input.name, 'Имя пропавшего', 160, true), age: input.age === null ? null : Number(input.age),
        lastSeen: text(input.lastSeen, 'Время', 50, true), clothing: text(input.clothing, 'Одежда', 1000),
        description: text(input.description, 'Описание', 3000), area: text(input.area, 'Район', 200),
        features: Array.isArray(input.features) ? input.features.filter(v => ['child','dementia','unfamiliar','medical'].includes(String(v))).map(String) : [],
        point: input.point === null ? null : coordinates(input.point) ? input.point : null,
      };
      if (draft.age !== null && (!Number.isInteger(draft.age) || draft.age < 0 || draft.age > 120)) throw new AppError('Возраст: от 0 до 120 лет.');
      if (!Number.isFinite(Date.parse(draft.lastSeen)) || Date.parse(draft.lastSeen) > Date.now() + 60000) throw new AppError('Укажите время последнего появления в прошлом.');
      if (!draft.area && !draft.point) throw new AppError('Укажите город и район или отметьте точку на карте.');
      return transaction(() => {
        limit(user.id); const id = randomUUID();
        db.prepare('INSERT INTO searches VALUES(?,?,?,?,?,?)').run(id, user.id, JSON.stringify(draft), 'pending', '', now());
        db.prepare('INSERT INTO members VALUES(?,?)').run(id, user.id);
        log(id, user, 'Заявка отправлена на проверку.');
        const admin = db.prepare("SELECT id FROM users WHERE role='coordinator'").get();
        if (admin) notify(String(admin.id), id, `Новая заявка: ${draft.name}.`);
        return id;
      });
    },
    detail(id: string, user: LocalUser): SearchDetail {
      const row = getSearch(id);
      if (row.status !== 'active' && row.creator_id !== user.id && user.role !== 'coordinator' && !isMember(id,user.id)) throw new AppError('Поиск недоступен.', 403);
      const canAccess = isMember(id, user.id) || user.role === 'coordinator';
      const privateAccess = canPrivate(row, user);
      const messages = canAccess ? db.prepare("SELECT m.*,u.name AS author_name FROM messages m JOIN users u ON u.id=m.author_id WHERE m.search_id=? AND (m.channel='group' OR ?=1) ORDER BY m.created_at DESC LIMIT 500").all(id, privateAccess ? 1 : 0).reverse().map(r => ({ id:r.id, authorId:r.author_id, authorName:r.author_name, body:r.body, createdAt:r.created_at, channel:r.channel, kind:r.kind, mediaId:r.media_id, annotationId:r.annotation_id })) as SearchMessage[] : [];
      const annotations = canAccess ? db.prepare('SELECT a.*,u.name AS author_name FROM annotations a JOIN users u ON u.id=a.author_id WHERE a.search_id=? ORDER BY a.created_at').all(id).map(r=>({ id:r.id, authorId:r.author_id, authorName:r.author_name, createdAt:r.created_at, geometry:JSON.parse(String(r.geometry)), kind:r.kind, note:r.note, mediaId:r.media_id })) as Annotation[] : [];
      const members = canAccess ? db.prepare('SELECT u.id,u.name,u.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.search_id=?').all(id) as SearchDetail['members'] : [];
      return { search: summary(row, user), messages, annotations, members, canAccess, canReview:user.role==='coordinator', canPrivate:privateAccess };
    },
    review(id: string, user: LocalUser, approved: boolean, note: unknown) {
      if (user.role !== 'coordinator') throw new AppError('Только главный координатор может проверить заявку.', 403);
      const reason = text(note || '', 'Комментарий', 1000);
      return transaction(() => {
        const row = getSearch(id);
        if (row.status !== 'pending') throw new AppError('Эта заявка уже рассмотрена.', 409);
        const draft = JSON.parse(String(row.draft)) as SearchDraft;
        db.prepare('UPDATE searches SET status=?,decision_note=? WHERE id=?').run(approved?'active':'rejected', reason, id);
        log(id, user, approved ? 'Координатор одобрил поиск. Можно присоединяться.' : `Заявка отклонена.${reason ? ` ${reason}` : ''}`);
        if (approved) {
          const recipients = db.prepare('SELECT id FROM users').all();
          for (const recipient of recipients) notify(String(recipient.id), id, `Новый поиск: ${draft.name}${draft.area ? ` · ${draft.area}` : ''}. Можно присоединиться.`);
        } else notify(String(row.creator_id), id, `Заявка «${draft.name}» отклонена.${reason ? ` ${reason}` : ''}`);
      });
    },
    join(id: string, user: LocalUser) {
      return transaction(() => {
        const row = getSearch(id);
        if (row.status !== 'active') throw new AppError('Присоединиться можно после одобрения поиска.');
        if (isMember(id,user.id)) return;
        limit(user.id); db.prepare('INSERT INTO members VALUES(?,?)').run(id,user.id); log(id,user,'Присоединился к поиску.');
      });
    },
    leave(id: string, user: LocalUser) {
      const row = requireAccess(id,user);
      if (row.creator_id===user.id) throw new AppError('Автор заявки может завершить поиск, но не покинуть его.');
      db.prepare('DELETE FROM members WHERE search_id=? AND user_id=?').run(id,user.id); log(id,user,'Покинул поиск.');
    },
    finish(id: string, user: LocalUser) {
      return transaction(()=>{
        const row=requireAccess(id,user);
        if (!canPrivate(row,user)) throw new AppError('Завершить поиск может автор или координатор.',403);
        if (!['active','pending'].includes(String(row.status))) throw new AppError('Этот поиск уже завершён.',409);
        db.prepare("UPDATE searches SET status='closed' WHERE id=?").run(id); log(id,user,'Завершил поиск.');
      });
    },
    message(id: string, user: LocalUser, input: Row) {
      const channel=input.channel==='private'?'private':'group';
      const search=requireAccess(id,user,channel);
      if (['closed','rejected'].includes(String(search.status))) throw new AppError('Поиск завершён. Чат доступен для чтения.');
      const body=text(input.body || '', 'Сообщение', 4000);
      const mediaId=ownMedia(input.mediaId,id,user,channel);
      const annotationId=input.annotationId ? String(input.annotationId) : null;
      if (annotationId && (channel!=='group' || !db.prepare('SELECT id FROM annotations WHERE id=? AND search_id=?').get(annotationId,id))) throw new AppError('Отметка не найдена.',404);
      if (!body && !mediaId) throw new AppError('Напишите сообщение или прикрепите фото.');
      db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,user.id,body,channel,'message',mediaId,annotationId,now());
    },
    annotate(id: string, user: LocalUser, input: Row) {
      const search=requireAccess(id,user);
      if (search.status!=='active') throw new AppError('Отметки доступны после одобрения поиска.');
      const geometry=input.geometry as Annotation['geometry'];
      const validPoint=geometry?.type==='Point' && coordinates(geometry.coordinates);
      const validPolygon=geometry?.type==='Polygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length===1 && geometry.coordinates[0].length>=4 && geometry.coordinates[0].length<=101 && geometry.coordinates[0].every(coordinates) && JSON.stringify(geometry.coordinates[0][0])===JSON.stringify(geometry.coordinates[0].at(-1));
      if (!validPoint && !validPolygon) throw new AppError('Поставьте точку или нарисуйте область на карте.');
      const kind=validPoint?'point':input.kind==='covered'?'covered':'area';
      const note=text(input.note || '', 'Комментарий', 2000);
      const mediaId=ownMedia(input.mediaId,id,user,'group');
      return transaction(()=>{
        const annotationId=randomUUID();
        db.prepare('INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)').run(annotationId,id,user.id,JSON.stringify(geometry),kind,note,mediaId,now());
        log(id,user,kind==='covered'?'Отметил обследованную область.':kind==='area'?'Добавил область на карту.':'Добавил точку на карту.',annotationId);
        return annotationId;
      });
    },
    upload(id: string,user:LocalUser,channel:string,mime:string,content:Uint8Array) {
      const row=requireAccess(id,user,channel);
      if (['closed','rejected'].includes(String(row.status))) throw new AppError('Поиск завершён.');
      const mediaId=randomUUID(); db.prepare('INSERT INTO media VALUES(?,?,?,?,?,?)').run(mediaId,id,user.id,channel,mime,content); return mediaId;
    },
    media(mediaId:string,user:LocalUser) {
      const row=db.prepare('SELECT * FROM media WHERE id=?').get(mediaId);
      if (!row) throw new AppError('Фото не найдено.',404);
      requireAccess(String(row.search_id),user,String(row.channel));
      return {mime:String(row.mime),content:row.content as Uint8Array};
    },
    notifications(user:LocalUser):Notification[] { return db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(user.id).map(r=>({id:String(r.id),searchId:String(r.search_id),body:String(r.body),createdAt:String(r.created_at),read:Boolean(r.read)})); },
    readNotifications(user:LocalUser) { db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(user.id); },
  };
}

type Store = ReturnType<typeof createStore>;
const globalStore = globalThis as typeof globalThis & { tracklineStore?: Store; tracklineStoreRevision?: string };
const storeRevision = 'local-store-20261208-3';
export function getStore(): Store {
  if (!globalStore.tracklineStore || globalStore.tracklineStoreRevision !== storeRevision) {
    globalStore.tracklineStore?.close();
    const hash = process.env.TRACKLINE_COORDINATOR_PASSWORD_HASH;
    globalStore.tracklineStore = createStore(join(process.env.TRACKLINE_DATA_DIR || join(process.cwd(),'.data'),'trackline.sqlite'),hash?{email:'poisk@gmail.com',name:'Артём Иванов Иванович',hash}:undefined);
    globalStore.tracklineStoreRevision = storeRevision;
  }
  return globalStore.tracklineStore;
}
