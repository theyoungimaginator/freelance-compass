-- ClientRank schema: workspaces, membership, 22 workspace-scoped tables, row-level security.
-- Rule: every row has workspace_id; a user can read or write only rows of workspaces they belong to.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Workspaces and members
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  owner_id uuid not null references auth.users (id) on delete cascade,
  currency text not null default 'USD',
  target_hourly_rate numeric(10,2) not null default 95 check (target_hourly_rate >= 0),
  payment_link text check (payment_link is null or char_length(payment_link) <= 500),
  plan text not null default 'free' check (plan in ('free', 'solo', 'agency')),
  created_at timestamptz not null default now()
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  display_name text,
  email text,
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
create index members_user_id_idx on public.members (user_id);

-- Membership checks run as the function owner so policies on members do not recurse.
create or replace function public.is_workspace_member(ws uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_workspace_owner(ws uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon;
revoke all on function public.is_workspace_owner(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.is_workspace_owner(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Workspace-scoped tables. Child rows use composite foreign keys (id, workspace_id)
-- so a row can never point at a parent in another workspace.
-- ---------------------------------------------------------------------------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  contact_name text,
  email text,
  status text not null default 'active' check (status in ('active', 'paused', 'archived')),
  notes text,
  first_worked_on date,
  created_at timestamptz not null default now(),
  unique (id, workspace_id)
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  name text not null check (char_length(name) between 1 and 160),
  status text not null default 'active' check (status in ('active', 'waiting', 'done')),
  billing_type text not null default 'fixed' check (billing_type in ('fixed', 'hourly')),
  budget numeric(12,2),
  hourly_rate numeric(10,2),
  included_revisions int not null default 2 check (included_revisions >= 0),
  used_revisions int not null default 0 check (used_revisions >= 0),
  start_date date,
  deadline date,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete cascade
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  title text not null check (char_length(title) between 1 and 240),
  done boolean not null default false,
  estimate_hours numeric(8,2) not null default 0 check (estimate_hours >= 0),
  due_date date,
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  task_id uuid,
  user_id uuid references auth.users (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  minutes int not null default 0 check (minutes >= 0),
  note text,
  billable boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade,
  foreign key (task_id, workspace_id) references public.tasks (id, workspace_id) on delete set null (task_id)
);

create table public.interactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  kind text not null default 'note' check (kind in ('headache', 'note', 'email', 'call', 'meeting')),
  label text not null check (char_length(label) between 1 and 160),
  severity int check (severity between 1 and 3),
  occurred_at timestamptz not null default now(),
  note text,
  created_at timestamptz not null default now(),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete cascade
);

create table public.change_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  title text not null check (char_length(title) between 1 and 240),
  status text not null default 'requested' check (status in ('requested', 'quoted', 'approved', 'declined', 'absorbed')),
  amount numeric(12,2),
  requested_at date not null default current_date,
  created_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  project_id uuid,
  number text not null check (char_length(number) between 1 and 40),
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'void')),
  issue_date date not null default current_date,
  due_date date not null,
  paid_at date,
  notes text,
  tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  public_token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, number),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete cascade,
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete set null (project_id)
);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  invoice_id uuid not null,
  description text not null default '',
  quantity numeric(10,2) not null default 1,
  unit_price numeric(12,2) not null default 0,
  position int not null default 0,
  foreign key (invoice_id, workspace_id) references public.invoices (id, workspace_id) on delete cascade
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  invoice_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  paid_at date not null default current_date,
  method text,
  created_at timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (invoice_id, workspace_id) references public.invoices (id, workspace_id) on delete cascade
);

create table public.score_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  w_profit numeric(4,1) not null default 8 check (w_profit between 0 and 10),
  w_payment numeric(4,1) not null default 7 check (w_payment between 0 and 10),
  w_scope numeric(4,1) not null default 5 check (w_scope between 0 and 10),
  w_calm numeric(4,1) not null default 6 check (w_calm between 0 and 10),
  w_volume numeric(4,1) not null default 3 check (w_volume between 0 and 10),
  w_loyalty numeric(4,1) not null default 2 check (w_loyalty between 0 and 10)
);

create table public.score_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  score numeric(5,1) not null check (score between 0 and 100),
  tier text not null,
  taken_on date not null default current_date,
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete cascade
);

create table public.deliverables (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  title text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'approved')),
  due_date date,
  delivered_at date,
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  company text,
  stage text not null default 'new' check (stage in ('new', 'quote_due', 'quoted', 'won', 'lost')),
  est_value numeric(12,2),
  probability int not null default 50 check (probability between 0 and 100),
  expected_start date,
  est_weeks int,
  weekly_hours numeric(6,2),
  note text,
  created_at timestamptz not null default now()
);

create table public.waiting_periods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  reason text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);
-- At most one open waiting period per project.
create unique index waiting_periods_one_open_idx on public.waiting_periods (project_id) where ended_at is null;

create table public.forecast_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  weekly_capacity_hours numeric(6,2) not null default 32,
  low_week_threshold_hours numeric(6,2) not null default 16
);

create table public.salary_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces (id) on delete cascade,
  monthly_salary numeric(12,2) not null default 0,
  tax_rate_pct numeric(5,2) not null default 25 check (tax_rate_pct between 0 and 100),
  monthly_expenses numeric(12,2) not null default 0,
  buffer_balance numeric(12,2) not null default 0,
  buffer_target_months numeric(4,1) not null default 3
);

create table public.contract_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  title text not null,
  status text not null default 'pending',
  summary text,
  created_at timestamptz not null default now(),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete set null (client_id)
);

create table public.payment_fees (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  payment_id uuid,
  provider text not null,
  amount numeric(12,2) not null check (amount >= 0),
  incurred_on date not null default current_date,
  foreign key (payment_id, workspace_id) references public.payments (id, workspace_id) on delete set null (payment_id)
);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null default 'annual_income',
  target_amount numeric(12,2) not null check (target_amount >= 0),
  period_start date not null,
  period_end date not null
);

create table public.leave_periods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  label text,
  starts_on date not null,
  ends_on date not null,
  check (ends_on >= starts_on)
);

create table public.case_studies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  project_id uuid,
  title text not null,
  status text not null default 'draft',
  body text,
  created_at timestamptz not null default now(),
  foreign key (client_id, workspace_id) references public.clients (id, workspace_id) on delete set null (client_id),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete set null (project_id)
);

create table public.review_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  week_start date not null,
  kind text not null check (kind in ('chase', 'waiting', 'quote', 'low_week', 'reprice')),
  ref_id text not null,
  title text not null,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, week_start, kind, ref_id)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.workspaces enable row level security;
alter table public.members enable row level security;

create policy "Members read their workspaces" on public.workspaces
  for select to authenticated using ((select public.is_workspace_member(id)));
create policy "Owners update their workspace" on public.workspaces
  for update to authenticated
  using ((select public.is_workspace_owner(id))) with check ((select public.is_workspace_owner(id)));
create policy "Owners delete their workspace" on public.workspaces
  for delete to authenticated using ((select public.is_workspace_owner(id)));
-- Workspaces are created through create_workspace(), so there is no insert policy.

create policy "Members read the member list" on public.members
  for select to authenticated using ((select public.is_workspace_member(workspace_id)));
create policy "Owners add members" on public.members
  for insert to authenticated with check ((select public.is_workspace_owner(workspace_id)));
create policy "Owners update members" on public.members
  for update to authenticated
  using ((select public.is_workspace_owner(workspace_id))) with check ((select public.is_workspace_owner(workspace_id)));
create policy "Members edit their own row" on public.members
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Owners remove members" on public.members
  for delete to authenticated using ((select public.is_workspace_owner(workspace_id)));

-- Members may rename themselves but not change their role or workspace.
create or replace function public.members_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.role is distinct from old.role or new.workspace_id is distinct from old.workspace_id
      or new.user_id is distinct from old.user_id)
     and not public.is_workspace_owner(old.workspace_id) then
    raise exception 'Only a workspace owner can change roles or membership';
  end if;
  return new;
end;
$$;
create trigger members_guard before update on public.members
  for each row execute function public.members_guard();

grant select, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.members to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'projects', 'tasks', 'time_entries', 'interactions', 'change_requests',
    'invoices', 'invoice_items', 'payments', 'score_settings', 'score_snapshots',
    'deliverables', 'leads', 'waiting_periods', 'forecast_settings', 'salary_settings',
    'contract_reviews', 'payment_fees', 'goals', 'leave_periods', 'case_studies', 'review_items'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "Workspace members read" on public.%I for select to authenticated using ((select public.is_workspace_member(workspace_id)))', t);
    execute format(
      'create policy "Workspace members insert" on public.%I for insert to authenticated with check ((select public.is_workspace_member(workspace_id)))', t);
    execute format(
      'create policy "Workspace members update" on public.%I for update to authenticated using ((select public.is_workspace_member(workspace_id))) with check ((select public.is_workspace_member(workspace_id)))', t);
    execute format(
      'create policy "Workspace members delete" on public.%I for delete to authenticated using ((select public.is_workspace_member(workspace_id)))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('create index if not exists %I on public.%I (workspace_id)', t || '_workspace_id_idx', t);
  end loop;
end;
$$;
revoke all on public.workspaces, public.members from anon;

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- Creates the caller's first workspace with its owner row and default settings.
create or replace function public.create_workspace(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  ws uuid;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  select m.workspace_id into ws from public.members m where m.user_id = uid limit 1;
  if ws is not null then
    return ws;
  end if;
  insert into public.workspaces (name, owner_id)
    values (coalesce(nullif(left(trim(p_name), 120), ''), 'My workspace'), uid)
    returning id into ws;
  insert into public.members (workspace_id, user_id, role, email, display_name)
    select ws, uid, 'owner', u.email, split_part(u.email, '@', 1) from auth.users u where u.id = uid;
  insert into public.score_settings (workspace_id) values (ws);
  insert into public.forecast_settings (workspace_id) values (ws);
  insert into public.salary_settings (workspace_id) values (ws);
  return ws;
end;
$$;
revoke all on function public.create_workspace(text) from public, anon;
grant execute on function public.create_workspace(text) to authenticated;

-- Public invoice page: anyone holding the unguessable token can read that one invoice.
-- Drafts and void invoices are never exposed.
create or replace function public.get_public_invoice(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'number', i.number,
    'status', i.status,
    'issue_date', i.issue_date,
    'due_date', i.due_date,
    'notes', i.notes,
    'tax_rate', i.tax_rate,
    'from_name', w.name,
    'payment_link', w.payment_link,
    'client_name', c.name,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'description', it.description, 'quantity', it.quantity, 'unit_price', it.unit_price
      ) order by it.position)
      from public.invoice_items it where it.invoice_id = i.id), '[]'::jsonb),
    'paid', coalesce((select sum(p.amount) from public.payments p where p.invoice_id = i.id), 0)
  )
  from public.invoices i
  join public.workspaces w on w.id = i.workspace_id
  join public.clients c on c.id = i.client_id
  where i.public_token = p_token and i.status in ('sent', 'paid');
$$;
revoke all on function public.get_public_invoice(uuid) from public;
grant execute on function public.get_public_invoice(uuid) to anon, authenticated;

-- Deletes the caller's account. Workspaces they own go with it (cascade).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  delete from auth.users where id = uid;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
