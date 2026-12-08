-- Trackline tables in public, visible in the default Supabase Table Editor.
-- Move existing application tables into public without deleting or copying their data.
DO $trackline_migration$
DECLARE
    item TEXT;
BEGIN
    FOREACH item IN ARRAY ARRAY['users','searches','members','media','annotations','messages','notifications','sessions']
    LOOP
        IF to_regclass(format('public.%I', item)) IS NULL
           AND to_regclass(format('trackline_app.%I', item)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE trackline_app.%I SET SCHEMA public', item);
        END IF;
    END LOOP;
END;
$trackline_migration$;

CREATE TABLE IF NOT EXISTS public.users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('user','coordinator')));
CREATE UNIQUE INDEX IF NOT EXISTS one_coordinator ON public.users(role) WHERE role='coordinator';
CREATE TABLE IF NOT EXISTS public.sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES public.users(id),expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS public.searches(id TEXT PRIMARY KEY,creator_id TEXT NOT NULL REFERENCES public.users(id),draft TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',decision_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS public.members(search_id TEXT NOT NULL REFERENCES public.searches(id),user_id TEXT NOT NULL REFERENCES public.users(id),PRIMARY KEY(search_id,user_id));
CREATE TABLE IF NOT EXISTS public.media(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES public.searches(id),author_id TEXT NOT NULL REFERENCES public.users(id),channel TEXT NOT NULL,mime TEXT NOT NULL,content BYTEA NOT NULL);
CREATE TABLE IF NOT EXISTS public.annotations(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES public.searches(id),author_id TEXT NOT NULL REFERENCES public.users(id),geometry TEXT NOT NULL,kind TEXT NOT NULL,note TEXT NOT NULL,media_id TEXT REFERENCES public.media(id),created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS public.messages(id TEXT PRIMARY KEY,search_id TEXT NOT NULL REFERENCES public.searches(id),author_id TEXT NOT NULL REFERENCES public.users(id),body TEXT NOT NULL,channel TEXT NOT NULL,kind TEXT NOT NULL,media_id TEXT REFERENCES public.media(id),annotation_id TEXT REFERENCES public.annotations(id),created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS public.notifications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES public.users(id),search_id TEXT NOT NULL REFERENCES public.searches(id),body TEXT NOT NULL,created_at TEXT NOT NULL,read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS messages_search ON public.messages(search_id,created_at);
CREATE INDEX IF NOT EXISTS notifications_user ON public.notifications(user_id,created_at);
CREATE INDEX IF NOT EXISTS annotations_search ON public.annotations(search_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON public.sessions(expires);
REVOKE ALL ON TABLE public.users, public.sessions, public.searches, public.members, public.media, public.annotations, public.messages, public.notifications FROM PUBLIC;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
