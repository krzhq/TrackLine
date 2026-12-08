// PostgreSQL store: same access rules as the local SQLite implementation.
import { randomBytes, randomUUID } from 'node:crypto';
import { AppError, passwordHash, verifyPassword, text, coordinates, passwordValue, now, hashToken, type Row } from './credentials.ts';
import type { Annotation, LocalUser, SearchDraft, SearchSummary, SearchDetail, SearchMessage, Notification } from './types';
import type { AsyncDatabase } from './postgres-db.ts';
export async function createAsyncStore(db: AsyncDatabase, coordinator?: {
    email: string;
    name: string;
    hash: string;
}) {
    await db.initialize();
    await db.transaction(async () => {
        if (coordinator && !(await db.get("SELECT id FROM users WHERE role='coordinator'"))) {
            const existing = (await db.get('SELECT id FROM users WHERE email=?', coordinator.email.toLowerCase()));
            if (existing)
                (await db.run("UPDATE users SET role='coordinator',name=? WHERE id=?", coordinator.name, String(existing.id)));
            else
                (await db.run('INSERT INTO users VALUES(?,?,?,?,?)', randomUUID(), coordinator.email.toLowerCase(), coordinator.name, coordinator.hash, 'coordinator'));
        }
    });
    const userFrom = (row: Row): LocalUser => ({ id: String(row.id), email: String(row.email), name: String(row.name), role: row.role as LocalUser['role'] });
    async function transaction<T>(action: () => Promise<T>): Promise<T> { return db.transaction(action); }
    async function getSearch(id: string) {
        const row = (await db.get('SELECT s.*,u.name AS creator_name FROM searches s JOIN users u ON u.id=s.creator_id WHERE s.id=?', id));
        if (!row)
            throw new AppError('Поиск не найден.', 404);
        return row;
    }
    async function isMember(id: string, userId: string) { return Boolean((await db.get('SELECT 1 FROM members WHERE search_id=? AND user_id=?', id, userId))); }
    async function canPrivate(row: Row, user: LocalUser) { return user.role === 'coordinator' || row.creator_id === user.id; }
    async function requireAccess(id: string, user: LocalUser, channel = 'group') {
        const row = (await getSearch(id));
        if (!(await isMember(id, user.id)) && user.role !== 'coordinator')
            throw new AppError('Сначала присоединитесь к поиску.', 403);
        if (channel === 'private' && !(await canPrivate(row, user)))
            throw new AppError('Этот чат доступен автору заявки и координатору.', 403);
        return row;
    }
    async function limit(userId: string) {
        const count = (await db.get("SELECT count(*) AS n FROM members m JOIN searches s ON s.id=m.search_id WHERE m.user_id=? AND s.status IN ('pending','active')", userId))!;
        if (Number(count.n) >= 3)
            throw new AppError('У вас уже три поиска. Завершите один из них или выйдите из команды.', 409);
    }
    async function summary(row: Row, user: LocalUser | null): Promise<SearchSummary> {
        const id = String(row.id);
        const draft = JSON.parse(String(row.draft)) as SearchDraft;
        const joined = Boolean(user && (await isMember(id, user.id)));
        return { ...draft, point: joined || user?.role === 'coordinator' ? draft.point : null, id, creatorId: String(row.creator_id), creatorName: String(row.creator_name), status: row.status as SearchSummary['status'], decisionNote: String(row.decision_note), createdAt: String(row.created_at), memberCount: Number((await db.get('SELECT count(*) AS n FROM members WHERE search_id=?', id))!.n), isMember: joined };
    }
    async function log(id: string, user: LocalUser, body: string, annotationId: string | null = null) {
        (await db.run('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)', randomUUID(), id, user.id, body, 'group', 'log', null, annotationId, now()));
    }
    async function notify(userId: string, searchId: string, body: string) {
        (await db.run('INSERT INTO notifications VALUES(?,?,?,?,?,0)', randomUUID(), userId, searchId, body, now()));
    }
    async function ownMedia(mediaId: unknown, id: string, user: LocalUser, channel: string) {
        if (!mediaId)
            return null;
        const media = (await db.get('SELECT id FROM media WHERE id=? AND search_id=? AND author_id=? AND channel=?', String(mediaId), id, user.id, channel));
        if (!media)
            throw new AppError('Не удалось прикрепить фото. Загрузите его ещё раз.');
        return String(mediaId);
    }
    return {
        async close() { (await db.close()); },
        async health() { return (await db.get('SELECT 1 AS connected'))?.connected === 1; },
        async register(input: Row) {
            const email = text(input.email, 'Email', 254, true).toLowerCase();
            const name = text(input.name, 'Имя', 100, true);
            const password = passwordValue(input.password);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2 || password.length < 8)
                throw new AppError('Укажите имя, корректный email и пароль от 8 символов.');
            if ((await db.get('SELECT id FROM users WHERE email=?', email)))
                throw new AppError('Этот email уже зарегистрирован.', 409);
            const id = randomUUID();
            (await db.run('INSERT INTO users VALUES(?,?,?,?,?)', id, email, name, passwordHash(password), 'user'));
            return { id, email, name, role: 'user' } as LocalUser;
        },
        async login(input: Row) {
            const email = text(input.email, 'Email', 254, true).toLowerCase();
            const password = passwordValue(input.password);
            const row = (await db.get('SELECT * FROM users WHERE email=?', email));
            const encoded = row ? String(row.password_hash) : '00000000000000000000000000000000:' + '0'.repeat(128);
            if (!verifyPassword(password, encoded) || !row)
                throw new AppError('Неверный email или пароль.', 401);
            return userFrom(row);
        },
        async session(user: LocalUser) {
            (await db.run('DELETE FROM sessions WHERE expires<?', Date.now()));
            const token = randomBytes(32).toString('hex');
            (await db.run('INSERT INTO sessions VALUES(?,?,?)', hashToken(token), user.id, Date.now() + 30 * 86400000));
            return token;
        },
        async authenticate(token: string | undefined) {
            if (!token)
                return null;
            const row = (await db.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', hashToken(token), Date.now()));
            return row ? userFrom(row) : null;
        },
        async logout(token: string) { (await db.run('DELETE FROM sessions WHERE token=?', hashToken(token))); },
        async profile(user: LocalUser, input: Row) {
            const name = text(input.name, 'Имя', 100, true);
            if (name.length < 2)
                throw new AppError('Имя должно содержать хотя бы 2 символа.');
            (await db.run('UPDATE users SET name=? WHERE id=?', name, user.id));
            return { ...user, name };
        },
        async list(user: LocalUser | null) {
            const rows = (await db.all("SELECT s.*,u.name AS creator_name FROM searches s JOIN users u ON u.id=s.creator_id WHERE s.status='active' OR s.creator_id=? OR ?='coordinator' OR EXISTS(SELECT 1 FROM members m WHERE m.search_id=s.id AND m.user_id=?) ORDER BY s.created_at DESC", user?.id || '', user?.role || '', user?.id || ''));
            return (await Promise.all(rows.map(async (row) => (await summary(row, user)))));
        },
        async create(user: LocalUser, input: Row) {
            const draft: SearchDraft = {
                name: text(input.name, 'Имя пропавшего', 160, true), age: input.age === null ? null : Number(input.age),
                lastSeen: text(input.lastSeen, 'Время', 50, true), clothing: text(input.clothing, 'Одежда', 1000),
                description: text(input.description, 'Описание', 3000), area: text(input.area, 'Район', 200),
                features: Array.isArray(input.features) ? input.features.filter(v => ['child', 'dementia', 'unfamiliar', 'medical'].includes(String(v))).map(String) : [],
                point: input.point === null ? null : coordinates(input.point) ? input.point : null,
            };
            if (draft.age !== null && (!Number.isInteger(draft.age) || draft.age < 0 || draft.age > 120))
                throw new AppError('Возраст: от 0 до 120 лет.');
            if (!Number.isFinite(Date.parse(draft.lastSeen)) || Date.parse(draft.lastSeen) > Date.now() + 60000)
                throw new AppError('Укажите время последнего появления в прошлом.');
            if (!draft.area && !draft.point)
                throw new AppError('Укажите город и район или отметьте точку на карте.');
            return (await transaction(async () => {
                (await limit(user.id));
                const id = randomUUID();
                (await db.run('INSERT INTO searches VALUES(?,?,?,?,?,?)', id, user.id, JSON.stringify(draft), 'pending', '', now()));
                (await db.run('INSERT INTO members VALUES(?,?)', id, user.id));
                (await log(id, user, 'Заявка отправлена на проверку.'));
                const admin = (await db.get("SELECT id FROM users WHERE role='coordinator'"));
                if (admin)
                    (await notify(String(admin.id), id, `Новая заявка: ${draft.name}.`));
                return id;
            }));
        },
        async detail(id: string, user: LocalUser): Promise<SearchDetail> {
            const row = (await getSearch(id));
            if (row.status !== 'active' && row.creator_id !== user.id && user.role !== 'coordinator' && !(await isMember(id, user.id)))
                throw new AppError('Поиск недоступен.', 403);
            const canAccess = (await isMember(id, user.id)) || user.role === 'coordinator';
            const privateAccess = (await canPrivate(row, user));
            const messages = canAccess ? (await db.all("SELECT m.*,u.name AS author_name FROM messages m JOIN users u ON u.id=m.author_id WHERE m.search_id=? AND (m.channel='group' OR ?=1) ORDER BY m.created_at DESC LIMIT 500", id, privateAccess ? 1 : 0)).reverse().map(r => ({ id: r.id, authorId: r.author_id, authorName: r.author_name, body: r.body, createdAt: r.created_at, channel: r.channel, kind: r.kind, mediaId: r.media_id, annotationId: r.annotation_id })) as SearchMessage[] : [];
            const annotations = canAccess ? (await db.all('SELECT a.*,u.name AS author_name FROM annotations a JOIN users u ON u.id=a.author_id WHERE a.search_id=? ORDER BY a.created_at', id)).map(r => ({ id: r.id, authorId: r.author_id, authorName: r.author_name, createdAt: r.created_at, geometry: JSON.parse(String(r.geometry)), kind: r.kind, note: r.note, mediaId: r.media_id })) as Annotation[] : [];
            const members = canAccess ? (await db.all('SELECT u.id,u.name,u.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.search_id=?', id)) as SearchDetail['members'] : [];
            return { search: (await summary(row, user)), messages, annotations, members, canAccess, canReview: user.role === 'coordinator', canPrivate: privateAccess };
        },
        async review(id: string, user: LocalUser, approved: boolean, note: unknown) {
            if (user.role !== 'coordinator')
                throw new AppError('Только главный координатор может проверить заявку.', 403);
            const reason = text(note || '', 'Комментарий', 1000);
            return (await transaction(async () => {
                const row = (await getSearch(id));
                if (row.status !== 'pending')
                    throw new AppError('Эта заявка уже рассмотрена.', 409);
                const draft = JSON.parse(String(row.draft)) as SearchDraft;
                (await db.run('UPDATE searches SET status=?,decision_note=? WHERE id=?', approved ? 'active' : 'rejected', reason, id));
                (await log(id, user, approved ? 'Координатор одобрил поиск. Можно присоединяться.' : `Заявка отклонена.${reason ? ` ${reason}` : ''}`));
                if (approved) {
                    const recipients = (await db.all('SELECT id FROM users'));
                    for (const recipient of recipients)
                        (await notify(String(recipient.id), id, `Новый поиск: ${draft.name}${draft.area ? ` · ${draft.area}` : ''}. Можно присоединиться.`));
                }
                else
                    (await notify(String(row.creator_id), id, `Заявка «${draft.name}» отклонена.${reason ? ` ${reason}` : ''}`));
            }));
        },
        async join(id: string, user: LocalUser) {
            return (await transaction(async () => {
                const row = (await getSearch(id));
                if (row.status !== 'active')
                    throw new AppError('Присоединиться можно после одобрения поиска.');
                if ((await isMember(id, user.id)))
                    return;
                (await limit(user.id));
                (await db.run('INSERT INTO members VALUES(?,?)', id, user.id));
                (await log(id, user, 'Присоединился к поиску.'));
            }));
        },
        async leave(id: string, user: LocalUser) {
            const row = (await requireAccess(id, user));
            if (row.creator_id === user.id)
                throw new AppError('Автор заявки может завершить поиск, но не покинуть его.');
            (await db.run('DELETE FROM members WHERE search_id=? AND user_id=?', id, user.id));
            (await log(id, user, 'Покинул поиск.'));
        },
        async finish(id: string, user: LocalUser) {
            return (await transaction(async () => {
                const row = (await requireAccess(id, user));
                if (!(await canPrivate(row, user)))
                    throw new AppError('Завершить поиск может автор или координатор.', 403);
                if (!['active', 'pending'].includes(String(row.status)))
                    throw new AppError('Этот поиск уже завершён.', 409);
                (await db.run("UPDATE searches SET status='closed' WHERE id=?", id));
                (await log(id, user, 'Завершил поиск.'));
            }));
        },
        async message(id: string, user: LocalUser, input: Row) {
            const channel = input.channel === 'private' ? 'private' : 'group';
            const search = (await requireAccess(id, user, channel));
            if (['closed', 'rejected'].includes(String(search.status)))
                throw new AppError('Поиск завершён. Чат доступен для чтения.');
            const body = text(input.body || '', 'Сообщение', 4000);
            const mediaId = (await ownMedia(input.mediaId, id, user, channel));
            const annotationId = input.annotationId ? String(input.annotationId) : null;
            if (annotationId && (channel !== 'group' || !(await db.get('SELECT id FROM annotations WHERE id=? AND search_id=?', annotationId, id))))
                throw new AppError('Отметка не найдена.', 404);
            if (!body && !mediaId)
                throw new AppError('Напишите сообщение или прикрепите фото.');
            (await db.run('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)', randomUUID(), id, user.id, body, channel, 'message', mediaId, annotationId, now()));
        },
        async annotate(id: string, user: LocalUser, input: Row) {
            const search = (await requireAccess(id, user));
            if (search.status !== 'active')
                throw new AppError('Отметки доступны после одобрения поиска.');
            const geometry = input.geometry as Annotation['geometry'];
            const validPoint = geometry?.type === 'Point' && coordinates(geometry.coordinates);
            const validPolygon = geometry?.type === 'Polygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length === 1 && geometry.coordinates[0].length >= 4 && geometry.coordinates[0].length <= 101 && geometry.coordinates[0].every(coordinates) && JSON.stringify(geometry.coordinates[0][0]) === JSON.stringify(geometry.coordinates[0].at(-1));
            if (!validPoint && !validPolygon)
                throw new AppError('Поставьте точку или нарисуйте область на карте.');
            const kind = validPoint ? 'point' : input.kind === 'covered' ? 'covered' : 'area';
            const note = text(input.note || '', 'Комментарий', 2000);
            const mediaId = (await ownMedia(input.mediaId, id, user, 'group'));
            return (await transaction(async () => {
                const annotationId = randomUUID();
                (await db.run('INSERT INTO annotations VALUES(?,?,?,?,?,?,?,?)', annotationId, id, user.id, JSON.stringify(geometry), kind, note, mediaId, now()));
                (await log(id, user, kind === 'covered' ? 'Отметил обследованную область.' : kind === 'area' ? 'Добавил область на карту.' : 'Добавил точку на карту.', annotationId));
                return annotationId;
            }));
        },
        async upload(id: string, user: LocalUser, channel: string, mime: string, content: Uint8Array) {
            const row = (await requireAccess(id, user, channel));
            if (['closed', 'rejected'].includes(String(row.status)))
                throw new AppError('Поиск завершён.');
            const mediaId = randomUUID();
            (await db.run('INSERT INTO media VALUES(?,?,?,?,?,?)', mediaId, id, user.id, channel, mime, content));
            return mediaId;
        },
        async media(mediaId: string, user: LocalUser) {
            const row = (await db.get('SELECT * FROM media WHERE id=?', mediaId));
            if (!row)
                throw new AppError('Фото не найдено.', 404);
            (await requireAccess(String(row.search_id), user, String(row.channel)));
            return { mime: String(row.mime), content: row.content as Uint8Array };
        },
        async notifications(user: LocalUser): Promise<Notification[]> { return (await db.all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100', user.id)).map(r => ({ id: String(r.id), searchId: String(r.search_id), body: String(r.body), createdAt: String(r.created_at), read: Boolean(r.read) })); },
        async readNotifications(user: LocalUser) { (await db.run('UPDATE notifications SET read=1 WHERE user_id=?', user.id)); },
    };
}
