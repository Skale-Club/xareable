-- New access keys no longer expire. SimulaGol's publishing keys, the ones in use, get the same rule, so nobody has to replace them.
-- Its older keys without publishing were replaced and keep their date, so a forgotten one still dies by itself.
-- Keys of other companies keep the date they were created with. OAuth connections are not touched.
update public.mcp_connections c set access_expires_at = 'infinity', expires_at = 'infinity'
from public.workspaces w
where w.id = c.workspace_id and w.slug = 'simulagol' and w.kind = 'company' and c.client_id is null and c.can_publish and c.expires_at > now();
