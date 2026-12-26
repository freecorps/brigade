-- The high-water mark bounds a cycle even while new workspaces keep arriving.
create index workspace_engine_sweep on workspace_engine(engine, "workspaceId");
alter table workspace_engine add column "tickAttemptAt" integer;
create table tick_sweep (
  id integer primary key check (id = 1),
  revision integer not null,
  cursor text not null,
  ceiling text
);
insert into tick_sweep values (1, 0, '', null);
