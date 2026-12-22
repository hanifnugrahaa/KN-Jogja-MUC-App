-- Run only during approved production cutover, after Vercel worker and Vault secrets are configured.
-- Keep the URL and matching CRON_SECRET in Vault; never commit actual secret values.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $$
begin
 if not exists(select from vault.decrypted_secrets where name='muc_management_worker_url' and decrypted_secret='https://knyogyakarta.com/api/management-worker') then raise exception 'Configure the production worker URL in Vault first.';end if;
 if not exists(select from vault.decrypted_secrets where name='muc_management_worker_token' and length(decrypted_secret)>=32) then raise exception 'Configure the production worker token in Vault first.';end if;
end $$;
select cron.schedule('muc-management-delivery','* * * * *',$job$
 select net.http_post(
  url:=(select decrypted_secret from vault.decrypted_secrets where name='muc_management_worker_url'),
  headers:=jsonb_build_object('Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='muc_management_worker_token'),'Content-Type','application/json'),
  body:='{}'::jsonb,timeout_milliseconds:=55000
 );
$job$);
commit;
