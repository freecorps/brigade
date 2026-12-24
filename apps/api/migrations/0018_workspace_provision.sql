-- A durable intent before the shard RPC. Only completed operations have a directory entry.
create table workspace_provision (
  id text primary key not null,
  ownerId text not null references "user"(id) on delete cascade,
  name text not null,
  locale text not null,
  engine text not null check (engine in ('ember', 'brigade')),
  requestKey text not null,
  created integer not null,
  attempted integer not null,
  ready integer not null default 0,
  unique (ownerId, requestKey)
);
create index workspace_provision_retry on workspace_provision(attempted) where ready = 0;
create index workspace_provision_owner on workspace_provision(ownerId) where ready = 0;
