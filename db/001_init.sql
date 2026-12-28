-- CapyGov: початкова схема. Виконує capygov_owner.
-- Користувачі (створює адміністратор Postgres один раз):
--   CREATE ROLE capygov_owner LOGIN PASSWORD '...';
--   CREATE ROLE capygov_app   LOGIN PASSWORD '...';
--   CREATE DATABASE capy_gov OWNER capygov_owner;
--   REVOKE ALL ON DATABASE capy_gov FROM PUBLIC;
--   GRANT CONNECT ON DATABASE capy_gov TO capygov_app;

BEGIN;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO capygov_app;

-- ---------- ЦВК ----------
CREATE TABLE cvk_members (
  uuid        uuid PRIMARY KEY,
  nickname    text NOT NULL,
  basis       text,
  since       timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz
);

-- Ключі плагіна. Активний рівно один (until IS NULL).
CREATE TABLE plugin_keys (
  key_id      text PRIMARY KEY CHECK (key_id ~ '^[0-9a-f]{16}$'),
  public_key  text NOT NULL,          -- base64url, 32 байти
  since       timestamptz NOT NULL DEFAULT now(),
  until       timestamptz
);
CREATE UNIQUE INDEX plugin_keys_one_active ON plugin_keys ((true)) WHERE until IS NULL;

-- ---------- Вибори ----------
-- Зберігаємо лише «керовані» статуси. REGISTRATION/VOTING/CLOSED визначаються за часом із config.
CREATE TABLE elections (
  id                   text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
  status               text NOT NULL DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT','SCHEDULED','CANCELLED','PUBLISHED','DISPUTED')),
  config               jsonb NOT NULL,
  config_hash          char(64) NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  scheduled_at         timestamptz,
  cancel_reason        text,
  dispute_reason       text,
  -- те, що повідомляє плагін
  plugin_config_hash   char(64),
  server_accepted_at   timestamptz,
  plugin_state         text,
  voted                integer,
  eligible             integer,
  results_pending      boolean NOT NULL DEFAULT false,
  -- остаточний список кандидатів
  candidates_hash      char(64),
  candidates_final_at  timestamptz,          -- коли список фактично зафіксовано
  plugin_candidates_hash char(64),           -- що підтвердив плагін
  last_sync_at         timestamptz
);

-- Захист правила 5 на рівні БД: після DRAFT налаштування не змінюються.
CREATE FUNCTION elections_lock_config() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' AND (NEW.config IS DISTINCT FROM OLD.config
                               OR NEW.config_hash IS DISTINCT FROM OLD.config_hash) THEN
    RAISE EXCEPTION 'config is locked after DRAFT (election %)', OLD.id;
  END IF;
  IF OLD.candidates_hash IS NOT NULL AND (NEW.candidates_hash IS DISTINCT FROM OLD.candidates_hash
                                         OR NEW.candidates_final_at IS DISTINCT FROM OLD.candidates_final_at) THEN
    RAISE EXCEPTION 'candidate list is final (election %)', OLD.id;
  END IF;
  IF OLD.status IN ('PUBLISHED','CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'final status cannot change (election %)', OLD.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER elections_lock_config BEFORE UPDATE ON elections
  FOR EACH ROW EXECUTE FUNCTION elections_lock_config();

-- Дати визначає ЦВК, але мінімальні паузи гарантує база. IS NOT TRUE ловить і відсутні дати.
CREATE FUNCTION elections_check_dates() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  reg_start timestamptz := (NEW.config->>'registrationStartsAt')::timestamptz;
  reg_end   timestamptz := (NEW.config->>'registrationEndsAt')::timestamptz;
  final_at  timestamptz := (NEW.config->>'candidatesFinalAt')::timestamptz;
  v_start   timestamptz := (NEW.config->>'votingStartsAt')::timestamptz;
  v_end     timestamptz := (NEW.config->>'votingEndsAt')::timestamptz;
BEGIN
  IF (reg_start < reg_end AND reg_end < final_at AND v_start < v_end) IS NOT TRUE THEN
    RAISE EXCEPTION 'invalid election dates (election %)', NEW.id;
  END IF;
  IF v_start < reg_end + interval '168 hours' THEN
    RAISE EXCEPTION 'voting must start at least 7 days after registration ends (election %)', NEW.id;
  END IF;
  IF v_start < final_at + interval '24 hours' THEN
    RAISE EXCEPTION 'candidates must be final at least 24 hours before voting (election %)', NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER elections_check_dates BEFORE INSERT OR UPDATE OF status, config ON elections
  FOR EACH ROW WHEN (NEW.status = 'SCHEDULED') EXECUTE FUNCTION elections_check_dates();

-- ---------- Заявки кандидатів ----------
CREATE TABLE applications (
  id             bigserial PRIMARY KEY,
  election_id    text NOT NULL REFERENCES elections(id),
  uuid           uuid NOT NULL,
  nickname       text NOT NULL,
  status         text NOT NULL DEFAULT 'SUBMITTED'
                 CHECK (status IN ('SUBMITTED','REJECTED','WITHDRAWN','REGISTERED','NOT_REGISTERED')),
  status_reason  text,
  check_result   text NOT NULL DEFAULT 'PENDING' CHECK (check_result IN ('PENDING','PASSED','FAILED')),
  UNIQUE (election_id, uuid),
  CHECK (status <> 'REJECTED' OR status_reason IS NOT NULL)
);
-- Історія правок: лише вставка.
CREATE TABLE application_versions (
  application_id bigint NOT NULL REFERENCES applications(id),
  version        integer NOT NULL CHECK (version >= 1),
  party_name     text,                       -- лише на виборах партій
  answers        jsonb NOT NULL,
  answers_hash   char(64) NOT NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (application_id, version)
);

-- Остаточний список. Записується один раз, в одній транзакції з elections.candidates_hash.
CREATE TABLE candidates (
  election_id   text NOT NULL REFERENCES elections(id),
  uuid          uuid NOT NULL,
  nickname      text NOT NULL,
  party_name    text,
  PRIMARY KEY (election_id, uuid)
);
CREATE FUNCTION candidates_only_before_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM elections WHERE id = NEW.election_id AND candidates_hash IS NOT NULL) THEN
    RAISE EXCEPTION 'candidate list is final (election %)', NEW.election_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER candidates_only_before_final BEFORE INSERT ON candidates
  FOR EACH ROW EXECUTE FUNCTION candidates_only_before_final();

-- Результати: зберігаємо підписаний об'єкт як є. Один запис на вибори, не змінюється.
CREATE TABLE results (
  election_id    text PRIMARY KEY REFERENCES elections(id),
  results        jsonb NOT NULL,
  results_jcs_hash char(64) NOT NULL,   -- для ідемпотентного повтору
  signature      text NOT NULL,
  key_id         text NOT NULL REFERENCES plugin_keys(key_id),
  status         text NOT NULL CHECK (status IN ('PUBLISHED','DISPUTED')),
  dispute_reason text,
  outcome        jsonb NOT NULL,
  received_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Подвійне підтвердження ----------
CREATE TABLE proposals (
  id           bigserial PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('SCHEDULE','CANCEL','CVK_ADD','CVK_REMOVE',
                 'REJECT_APPLICATION')),
  election_id  text REFERENCES elections(id),
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'OPEN'
               CHECK (status IN ('OPEN','EXECUTED','WITHDRAWN','EXPIRED','STALE')),
  created_by   uuid NOT NULL REFERENCES cvk_members(uuid),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '72 hours'
);

CREATE TABLE approvals (
  proposal_id  bigint NOT NULL REFERENCES proposals(id),
  member_uuid  uuid NOT NULL REFERENCES cvk_members(uuid),
  at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (proposal_id, member_uuid)   -- одна людина не підтверджує двічі
);

-- ---------- Плагін: seq і захист від повторів ----------
CREATE TABLE plugin_state (
  singleton  boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_seq   bigint NOT NULL DEFAULT 0
);
INSERT INTO plugin_state DEFAULT VALUES;

CREATE TABLE seen_signatures (
  sig_hash   char(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

-- ---------- Сесії (будь-який гравець; членство в ЦВК перевіряється окремо на кожен запит) ----------
CREATE TABLE sessions (
  token_hash   char(64) PRIMARY KEY,       -- SHA-256 токена, сам токен лише в cookie
  user_uuid    uuid NOT NULL,
  nickname     text NOT NULL,
  csrf_token   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);

-- ---------- Журнал ----------
CREATE TABLE audit_log (
  id           bigint PRIMARY KEY,         -- без пропусків, видає застосунок: max(id)+1 під блокуванням
  at           timestamptz NOT NULL,
  actor        jsonb NOT NULL,
  action       text NOT NULL,
  election_id  text,
  changes      jsonb NOT NULL,
  prev_hash    char(64) NOT NULL,
  hash         char(64) NOT NULL UNIQUE,
  published_to_discord boolean NOT NULL DEFAULT false
);

-- Лише вставка. Навіть власник таблиці не змінить запис без DROP TRIGGER, а це видно в міграціях.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.published_to_discord AND NOT OLD.published_to_discord
     AND (to_jsonb(NEW) - 'published_to_discord') = (to_jsonb(OLD) - 'published_to_discord') THEN
    RETURN NEW;  -- єдиний дозволений UPDATE: позначка про відправку хешу в Discord
  END IF;
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();

-- ---------- Права застосунку ----------
GRANT SELECT, INSERT, UPDATE           ON cvk_members, elections, plugin_keys, proposals, plugin_state,
                                          applications TO capygov_app;
GRANT SELECT, INSERT, UPDATE, DELETE   ON seen_signatures, sessions TO capygov_app;
GRANT SELECT, INSERT                   ON approvals, results, candidates, application_versions TO capygov_app;
GRANT SELECT, INSERT                   ON audit_log TO capygov_app;
GRANT UPDATE (published_to_discord)    ON audit_log TO capygov_app;
GRANT USAGE ON SEQUENCE proposals_id_seq, applications_id_seq TO capygov_app;

COMMIT;
