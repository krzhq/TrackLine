import { NextRequest, NextResponse } from 'next/server';
import { AppError } from '@/lib/local/credentials';
import { getApplicationStore } from '@/lib/local/provider';
import type { LocalUser } from '@/lib/local/types';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const cookie = 'trackline_session';
type Context = {
    params: Promise<{
        path: string[];
    }>;
};
const output = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'no-store' } });
function requireUser(user: LocalUser | null): LocalUser {
    if (!user)
        throw new AppError('Войдите, чтобы продолжить.', 401);
    return user;
}
function failure(error: unknown) {
    if (error instanceof AppError || (error instanceof Error && error.name === 'AppError' && 'status' in error && typeof error.status === 'number'))
        return NextResponse.json({ error: error.message }, { status: Number(error.status) });
    console.error('Trackline request failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Не удалось выполнить действие. Попробуйте ещё раз.' }, { status: 500 });
}
export async function GET(request: NextRequest, context: Context) {
    try {
        const path = (await context.params).path;
        const store = await getApplicationStore();
        const user = (await store.authenticate(request.cookies.get(cookie)?.value));
        if (path[0] === 'session')
            return output({ user });
        if (path[0] === 'searches')
            return path[1] ? output((await store.detail(path[1], requireUser(user)))) : output({ searches: (await store.list(user)) });
        if (path[0] === 'notifications')
            return output({ notifications: (await store.notifications(requireUser(user))) });
        if (path[0] === 'media' && path[1]) {
            const media = (await store.media(path[1], requireUser(user)));
            return new NextResponse(new Uint8Array(media.content), { headers: { 'Content-Type': media.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
        }
        return new NextResponse(null, { status: 404 });
    }
    catch (error) {
        return failure(error);
    }
}
export async function POST(request: NextRequest, context: Context) {
    try {
        const origin = request.headers.get('origin');
        if (origin && new URL(origin).host !== request.headers.get('host') && origin !== process.env.FRONTEND_ORIGIN)
            throw new AppError('Запрос отклонён.', 403);
        const path = (await context.params).path;
        const store = await getApplicationStore();
        const user = (await store.authenticate(request.cookies.get(cookie)?.value));
        if (path[0] === 'upload') {
            const actor = requireUser(user);
            if (Number(request.headers.get('content-length')) > 9 * 1024 * 1024)
                throw new AppError('Фото должно быть меньше 8 МБ.');
            const form = await request.formData();
            const file = form.get('photo');
            if (!(file instanceof File) || file.size > 8 * 1024 * 1024 || file.size < 12)
                throw new AppError('Выберите фото до 8 МБ.');
            const content = new Uint8Array(await file.arrayBuffer());
            const buffer = Buffer.from(content);
            const mime = buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? 'image/jpeg' : buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
            if (!mime)
                throw new AppError('Поддерживаются фотографии JPG, PNG и WebP.');
            const mediaId = (await store.upload(String(form.get('searchId') || ''), actor, form.get('channel') === 'private' ? 'private' : 'group', mime, content));
            return output({ mediaId });
        }
        if (Number(request.headers.get('content-length')) > 50000)
            throw new AppError('Слишком большой запрос.');
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object' || Array.isArray(body))
            throw new AppError('Некорректный запрос.');
        if (path[0] === 'auth') {
            if (!['login', 'signup'].includes(path[1]))
                throw new AppError('Действие не найдено.', 404);
            const account = path[1] === 'signup' ? (await store.register(body)) : (await store.login(body));
            const response = output({ user: account });
            response.cookies.set(cookie, (await store.session(account)), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' || request.nextUrl.protocol === 'https:', maxAge: 30 * 86400, path: '/' });
            return response;
        }
        const actor = requireUser(user);
        if (path[0] === 'logout') {
            (await store.logout(request.cookies.get(cookie)?.value || ''));
            const response = output({ ok: true });
            response.cookies.delete(cookie);
            return response;
        }
        if (path[0] === 'profile')
            return output({ user: (await store.profile(actor, body)) });
        if (path[0] === 'notifications') {
            (await store.readNotifications(actor));
            return output({ ok: true });
        }
        if (path[0] === 'searches') {
            const id = path[1];
            if (!id)
                return output({ id: (await store.create(actor, body)) });
            switch (path[2]) {
                case 'review':
                    if (typeof body.approved !== 'boolean')
                        throw new AppError('Выберите решение.');
                    (await store.review(id, actor, body.approved, body.note));
                    break;
                case 'join':
                    (await store.join(id, actor));
                    break;
                case 'leave':
                    (await store.leave(id, actor));
                    break;
                case 'finish':
                    (await store.finish(id, actor));
                    break;
                case 'messages':
                    (await store.message(id, actor, body));
                    break;
                case 'annotations': return output({ id: (await store.annotate(id, actor, body)) });
                default: throw new AppError('Действие не найдено.', 404);
            }
            return output({ ok: true });
        }
        return new NextResponse(null, { status: 404 });
    }
    catch (error) {
        return failure(error);
    }
}
